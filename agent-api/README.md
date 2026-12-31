# Usage-leesservice voor agents

Agents vragen hier het actuele verbruik per abonnement op: dezelfde cijfers als het dashboard. Welk account een agent neemt, bepalen de agents zelf (agents-infra); dat hoort niet in deze repo. De service draait op de agents-pc, leest dezelfde gegevens als het dashboard en bewaart daarnaast centrale verbruikshistorie. Lezen gebruikt het lees-token; inname gebruikt een apart token per pc.

## Aanroepen

Het token staat in `~/.config/usage-api/token` en hoort in de header. Zet het nooit in een URL of een log.

Op de agents-pc is het adres `http://127.0.0.1:8787`. Via het tailnet is het `http://100.70.217.45:8787`; de omgevingsvariabele `USAGE_API_URL` op Robs pc wijst daarheen. Andere adressen krijgen 403.

Voor de tegel *Usage by model* kun je op de agents-pc elk meet-Chrome-profiel aan zijn Codex-account koppelen. Open in dat profiel via `chrome://extensions` de serviceworkerconsole van Usage Dashboard. Voer daar `await chrome.storage.local.set({ ud_codexlog: { token: "<lees-token>", account: "<account-id>" } })` uit met het lokale lees-token en de account-id voor dat profiel. De volgende ChatGPT-meting haalt de dagtotalen op. Met `await chrome.storage.local.remove("ud_codexlog")` schakel je het ophalen uit.

**curl**
```bash
curl -s -H "Authorization: Bearer $(cat ~/.config/usage-api/token)" http://127.0.0.1:8787/v1/usage
```

**PowerShell**
```powershell
$h = @{ Authorization = "Bearer $((Get-Content -Raw ~/.config/usage-api/token).Trim())" }
Invoke-RestMethod http://127.0.0.1:8787/v1/usage -Headers $h
# of met de helper:
(Get-Usage).accounts | Format-Table id, @{n='5u';e={$_.vijf_uur.gebruikt_pct}}, @{n='week';e={$_.week.gebruikt_pct}}
```

**Python**
```python
import json, pathlib, urllib.request
token = (pathlib.Path.home() / ".config/usage-api/token").read_text().strip()
req = urllib.request.Request("http://127.0.0.1:8787/v1/usage", headers={"Authorization": f"Bearer {token}"})
print(json.load(urllib.request.urlopen(req, timeout=5)))
```

## Endpoints

- **`GET /v1/usage`** geeft `gemeten_op` en `accounts[]` terug. Elk account heeft:
  - `id`, `naam`, `eigenaar`, `dienst` en `abonnement`;
  - `vijf_uur`: is `null` als het account geen 5-uurslimiet heeft;
  - `week`;
  - `bron`, `laatst_gezien` en `betrouwbaar`. `betrouwbaar` is `false` als de meting ouder is dan 15 minuten of als de database niet bereikbaar was. Je krijgt dan de laatst bekende waarden met een `fout`-tekst erbij.

## Werking

Elke aanvraag krijgt binnen 2 seconden antwoord uit de cache. De database wordt hooguit eens per 20 seconden gelezen.

Is de nieuwste meting ouder dan 5 minuten, dan vraagt de service de meet-Chromes om te verversen. Dat is hetzelfde als de verversknop op het dashboard en gebeurt hooguit eens per 2 minuten. De service heeft geen timer: alleen een aanvraag zet iets in gang.

`/v1/usage?ververs=1` is de verversknop (zoals Ververs in de werklijst): de service vraagt meteen een meting (hooguit eens per 10 s) en wacht tot 15 s op de nieuwe meting. Het antwoord heeft dan `ververst: true` of `false` (geen nieuwe meting binnen 15 s; je krijgt de laatste).

## Historie

Elke bestaande Firebase-lezing bewaart de metingen ook in SQLite (`node:sqlite`, zonder extra pakketten), standaard in `historie.sqlite` naast de config. Met `historie_bestand` kies je een ander pad, op dezelfde manier als `cache_bestand`. Een Firebase-meting wordt toegevoegd als `laatst_gezien` nieuwer is dan de vorige niet-Codex-meting van dat account; een later opgenomen Codex-meting blokkeert die niet. Bestaande regels worden nooit aangepast of gewist. Ook de resets en ChatGPT-reset-tegoeden met vervaldata blijven bewaard.

`GET /v1/verloop?account=account1&sinds=2026-11-01T00:00:00Z&max=500` geeft `{ metingen: [...] }`, nieuwste `laatst_gezien` eerst. Alle filters zijn optioneel; `sinds` is inclusief en `max` is standaard 500. Het endpoint gebruikt dezelfde token- en adrescontrole als `/v1/usage`. Zonder beschikbare historie is het antwoord `{ metingen: [], fout: "geen historie" }`. SQLite draait in een worker; fouten daarin laten `/v1/usage` gewoon antwoorden. Er komt geen timer, poll of extra Firebase-lezing bij.

## Centrale database

SQLite draait uitsluitend in één worker-thread. De tabellen zijn:

| Tabel | Inhoud |
| --- | --- |
| `metingen` | Limietpercentages, resets en reset-tegoeden per account; ook Codex-metingen |
| `berichten` | Claude-berichten met model, sessie, titel/project, tokens en prijs; uniek op `id` |
| `codex` | Codex-tokenregels met account, werkmap, tokens, USD en limietpercentages; uniek op `id` |
| `codex_verwijderd` | Bevestigde verwijderingen van bewezen Codex-dubbelen, uniek op `pc, id` |
| `klussen` | Opeenvolgende klusstanden; ontdubbeld via een vingerafdruk van de inhoud |
| `klus_rondes` | Limietstanden, sessie, model, denkdiepte, weekresettijdstip en exitcode per `(pc, klus_id, ronde)` |
| `inname_log` | Audit per blok: pc, tabel, tijd, ontvangen/nieuwe regels en positie |
| `accounts` | Naam, persoon, dienst en abonnement uit de config; `actief` = staat in de config, `beeindigd_op` = abonnement gestopt |
| `limieten` | Eén regel per account, venster (`5u`, `week`, `week:fable`, …), meettijd en bron |
| `tegoeden` | Aantal reset-tegoeden met vervaldata (`items_json`) per meting |
| `meterstand` | Per pc en account: laatst geprobeerd, laatst gelukt, laatst mislukt en foutcode |

### Limieten (schema 6)

`limieten`, `tegoeden`, `meterstand` en `accounts` staan naast `metingen`; de bestaande endpoints lezen nog uit `metingen`. Verschillen met `metingen`:

- Een late meting blijft bewaard, ook als er al een nieuwere is. Dezelfde meting (account, venster, meettijd, bron) nog eens leveren doet niets.
- Elke tijd heeft één vorm: `JJJJ-MM-DDTUU:MM:SS.ffffffZ`. Een meting in `metingen` met een tijd die daar niet in past, komt niet in `limieten`. Een onbekende reset blijft `NULL`.
- Bij elke start vult de worker de tabellen aan uit `metingen`. Herhalen voegt niets toe, en regels die een oudere versie na een terugzetting schreef komen er zo ook in.

De database staat in WAL-modus. Kopieer het bestand daarom nooit los terwijl de dienst draait; gebruik de dagelijkse back-up of `sqlite3 … .backup`.

Een meter levert met `POST /v1/inname` en `protocol: 5` (verplicht voor deze drie tabellen; de peiling hieronder bevestigt het ook met 5):

| `tabel` | Velden per rij |
| --- | --- |
| `limieten` | `account`, `dienst`, `venster`, `gebruikt_pct` (0–100), `gemeten_op`, `bron`, optioneel `reset_op` |
| `tegoeden` | `account`, `aantal`, `gemeten_op`, `bron`, optioneel `items` |
| `meterstand` | `account`, `laatst_geprobeerd`, optioneel `laatst_gelukt` en `foutcode` (code, geen vrije tekst) |

`meterstand` bewaart de nieuwste poging met haar foutcode en los daarvan het nieuwste succes en de nieuwste mislukking, ook als die later binnenkomen.

Tijden zijn UTC: `JJJJ-MM-DDTUU:MM:SS`, nul tot zes decimalen en `Z`. Een andere vorm, een tijd die niet bestaat of een meettijd meer dan 5 minuten in de toekomst weigert het hele blok (HTTP 400).

`node agent-api/inname-token.mjs <pc>` maakt een inname-token voor een pc-naam van 1–32 kleine letters, cijfers of streepjes. Het token verschijnt één keer op stdout; bewaar het veilig. Alleen de SHA-256-hash komt in `inname.json` naast de config (modus 0600). Opnieuw uitvoeren vervangt het token voor die pc. `USAGE_API_CONFIG` kiest de config; `inname_bestand` kiest een ander tokenbestand. De dienst leest wijzigingen bij de volgende inname, zonder herstart of timer.

`POST /v1/inname` gebruikt dit pc-token als Bearer-token en dezelfde adrescontrole als de lees-endpoints. Stuur JSON met `tabel` (`berichten`, `codex`, `klussen`, `codex_verwijderd` of `klus_rondes`), `rijen` (1–5000 objecten) en optioneel `positie` (geheel getal ≥ 0). Gebruik voor `klus_rondes` een niet-lege tekst `klus_id` en een positief geheel getal `ronde`. Gebruik bij de andere tabellen een niet-lege tekst `id`. De body mag maximaal 8 MiB zijn. De dienst vult `pc` en `ontvangen_op` zelf in en negeert onbekende kolommen. Een geslaagde inname geeft bijvoorbeeld `{ "ok": true, "protocol": 2, "tabel": "codex", "ontvangen": 2, "nieuw": 2, "positie": null, "backup": "2026-11-14" }`. Herhalen voegt dezelfde regels één keer toe. De inhoud van de klus bepaalt de vingerafdruk. Zonder beschikbare historie volgt HTTP 503. Het lees-token geeft geen toegang tot inname.

`protocol: 2` bevestigt ondersteuning voor `klussen.effort`, `codex_verwijderd` en limietcorrecties. Een pc kan het protocol opvragen met `{"tabel":"klussen","positie":0,"rijen":[],"protocol":2}`. Deze peiling meldt ook de recentste back-updatum en schrijft geen innameblok. Een antwoord zonder protocolveld bevestigt de oude klusvelden tot en met `status`. De pc peilt ook bij een gewone inname zonder nieuw verbruik als er nog klussen met een protocol-1-bevestiging staan. Na de upgrade levert de pc die klussen met `effort` opnieuw.

Een peiling met `{"tabel":"klussen","positie":0,"rijen":[],"protocol":3}` waarvan het antwoord `protocol: 3` bevat, bevestigt `klus_rondes`. Stuur die tabel vervolgens met `protocol: 3`. De pc houdt rondes lokaal tot de API het blok met protocol 3 bevestigt. Een herlevering met gewijzigde velden werkt dezelfde ronde bij. `nieuw` telt ingevoegde en gewijzigde rondes. Bestaande verzoeken zonder protocol of met protocol 2 krijgen normaal een antwoord met `protocol: 2`, zodat oudere pc-clients hun bevestigingen blijven verwerken.

Een ronde bevat `klus_id`, `ronde`, `account`, `model`, `effort`, `sessie_id`, `start`, `eind`, `vijf_uur_voor`, `vijf_uur_na`, `week_voor`, `week_na`, `week_reset` en `exitcode`. De percentages gelden voor het account van die ronde. Een ontbrekende meting is `null` en een gemeten nul blijft `0`. `week_reset` bevat het weekresettijdstip uit de nameting, in Unix-seconden, of `null` als het onbekend is. `sessie_id` kan `null` zijn als er geen eenduidige sessie is.

Stuur `codex_verwijderd` met `protocol: 2` en de ids die lokaal met de oorspronkelijke rollout zijn bewezen. De dienst bewaart die ids per geauthenticeerde pc en weigert herinname van een verwijderde regel door diezelfde pc, ook als de verwijdering vóór de eerste levering aankwam. `nieuw` telt de fysiek verwijderde rijen.

Een nieuwe Codex-prijs vult alleen een leeg `usd` bij dezelfde pc, id en hetzelfde model, met gelijke waarden voor `input`, `cached_input` en `output`. `prijs_tokenverschil` vermeldt de ids die vanwege afwijkende tokenaantallen zijn geweigerd. Peil prijsprotocol 4 met `{"tabel":"klussen","positie":0,"rijen":[],"protocol":4}` en stuur prijsherleveringen daarna naar `codex` met `protocol: 4`. In `prijs_bevestigd` staan de ids waarvan de aangeleverde prijs is opgeslagen of al exact zo aanwezig was. De pc houdt de overige prijzen klaar voor herlevering. Na de serverupgrade zet `verbruik-inname.py --alles --herlever-prijzen` ook eerder bevestigde Codex-rijen met een lokaal bedrag eenmalig opnieuw klaar voor de ingestelde bestemming. Dat herstelt prijzen waarvan een eerdere inname alleen de rij bevestigde.

Een pc kan onder protocol 2 een bewezen limietregel met `limietcorrectie: true`, nul tokens en nul USD herleveren. Als de regel al bestaat, moeten pc, id, model, sessie, werkmap, tijdstip, account en beide limietpercentages overeenkomen. De pc-optie `--herstel-limieten-uit-backup PAD` vereist een overeenkomstige meting in de oorspronkelijke rollout met een ongewijzigde totaalteller. `onbewezen` telt de voorgestelde limietcorrecties die buiten het herstel vielen. Geef zo nodig `--sessies MAP` op voor de mappen met rollouts. Een nieuwe limietmeting zonder tokentellers krijgt lokaal nul tokens en de oorspronkelijke meettijd. Na een late limietcorrectie beoordeelt de server ook de eerstvolgende Codex-rij met limietpercentages voor hetzelfde account opnieuw voor `/v1/verloop`.

Voorbeeldbody (ontbrekende kolommen worden `null`):

```json
{"tabel":"codex","positie":42,"rijen":[{"id":"logregel-42","tijd":"2026-11-14T10:00:00Z","account":"account1","werkmap":"C:\\werk\\app","model":"sol","input":100,"cached_input":40,"output":20,"reasoning":5,"usd":0.0123,"week_pct":30}]}
```

Deze vier leesendpoints gebruiken hetzelfde lees-token en dezelfde adrescontrole als `/v1/usage`. Een pc-token geeft hier geen toegang.

| Endpoint | Parameters en antwoord |
| --- | --- |
| `GET /v1/verbruik` | `van`, `tot`: geldige UTC-dagen (`JJJJ-MM-DD`), beide inclusief, maximaal 400 dagen. Standaard `tot` vandaag UTC en `van` zes dagen eerder. `groep`: komma-lijst uit `dag,uur,account,model,klus,sessie`, standaard `dag,account`. `uur` is het UTC-klokuur, of met `uurstart=<ISO-tijdstip>` het aantal hele uren sinds dat tijdstip (geheel getal). Met `uur` of `sessie` komen `groot_usd` (berichten boven 150k context) en `subagent_usd` mee; `sessie` voegt `titel`, `project`, `eerste`, `laatste` toe. `bron`: optioneel `claude` of `codex`. Antwoord: `van`, `tot`, `groep[]`, `rijen[]`, oplopend gesorteerd op de gekozen velden en bron. |
| `GET /v1/klussen` | `sinds`: optioneel ISO-tijdstip met tijdzone, inclusief filter op `start`. `max`: 1–1000, standaard 100. Antwoord `klussen[]`: per id de nieuwste stand (grootste `rij`), nieuwste start eerst. Velden: `id`, `pc`, `klusmap`, `account`, `model`, `start`, `eind`, `week_voor`, `week_na`, `vijf_uur_voor`, `vijf_uur_na`, `input`, `output`, `usd`, `pr`, `exitcode`, `gelukt`, `status`, `effort`. Als er rondes zijn voor die pc en klus-id, bevat `rondes` die rondes op oplopend rondenummer. |
| `GET /v1/verloop` | `account`, `sinds` (ISO-tijdstip met tijdzone, inclusief), `max` (positief geheel getal, standaard 500), `bron` (bijvoorbeeld `codex` of `api`): alle filters optioneel. Antwoord `metingen[]`, nieuwste `laatst_gezien` eerst. Zonder bronfilter komen ook Codex-metingen mee. |
| `GET /v1/backup` | Geen parameters. Nieuwste `usage-JJJJ-MM-DD.sqlite` als gzip-stroom: `Content-Type: application/gzip`, `X-Backup-Datum: JJJJ-MM-DD`. Geen bestand: HTTP 404 met `{"fout":"geen back-up"}`. |

Elke verbruiksrij bevat de gekozen groepvelden plus `bron`, `regels`, `input`, `output`, `cache_lees`, `cache_schrijf`, `usd`, `usd_bekend` en `regels_zonder_prijs`. De API geeft `usd: null` zodra minstens één regel geen prijs heeft. `usd_bekend` telt de bekende bedragen op en is nul als geen enkele prijs bekend is. Beide bedragen worden afgerond op vier decimalen. Claude krijgt account `claude` en klus `titel`, of `project` als de titel `null` is; cache-schrijven telt de 5m- en 1u-tokens op. Bij Codex is de klus de mapnaam na de laatste `/` of `\`, output is inclusief reasoning en cache-lezen is `cached_input`. Ontbrekende aantallen tellen als nul. De bronnen blijven altijd apart gegroepeerd.

Bij `uur` en `sessie` is `groot_usd` of `subagent_usd` afzonderlijk `null` zodra een rij in die deelgroep geen prijs heeft. `groot_usd_bekend` en `subagent_usd_bekend` geven de som van de bekende bedragen in de bijbehorende deelgroep. Een lege deelgroep heeft als bedrag `0`.

Voorbeeld `/v1/verbruik?van=2026-11-14&tot=2026-11-14`:

```json
{"van":"2026-11-14","tot":"2026-11-14","groep":["dag","account"],"rijen":[{"dag":"2026-11-14","account":"account1","bron":"codex","regels":2,"input":100,"output":25,"cache_lees":40,"cache_schrijf":0,"usd":null,"usd_bekend":0.0123,"regels_zonder_prijs":1}]}
```

Voorbeeld `/v1/verloop?account=account1&bron=codex&max=1`:

```json
{"metingen":[{"id":1,"gelezen_op":"2026-11-14T10:01:00.000Z","account":"account1","dienst":"chatgpt","laatst_gezien":"2026-11-14T10:00:00Z","vijf_uur_pct":null,"vijf_uur_reset":null,"week_pct":30,"week_reset":null,"bron":"codex","reset_tegoeden":null,"reset_tegoeden_json":null}]}
```

Ongeldige parameters geven HTTP 400, een ontbrekend/verkeerd lees-token HTTP 401. Bij onbeschikbare historie geven `/v1/verbruik` en `/v1/klussen` HTTP 503; `/v1/verloop` behoudt zijn bestaande antwoord met `metingen: []` en `fout: "geen historie"`.

De eerste schrijfactie van elke UTC-dag maakt na de transactie een SQLite-back-up, standaard in `~/.local/share/usage-api/backup/usage-JJJJ-MM-DD.sqlite`. `backup_map` kiest een andere map. Relatieve paden voor `backup_map` en `inname_bestand` worden naast de config opgelost; `~` in een ingestelde waarde wordt niet uitgevouwen, dus gebruik een absoluut pad of laat de standaard gelden. `install.sh` maakt de back-upmap (0700) en een leeg `inname.json` (0600) aan als ze ontbreken. Bestaande dagbestanden blijven staan; back-ups met een bestandstijd ouder dan 14 dagen worden opgeruimd. Download via `/v1/backup`; het inname-antwoord noemt de back-updatum (of `null` als er geen is). Een back-upfout wordt één regel op stderr en houdt de inname niet tegen. Nieuwe Codex-regels leveren ook historie met bron `codex` op als hun limietpercentages afwijken van de vorige Codex-meting van dat account, inclusief oudere tijden en een weekreset naar nul.

## Quota, pace, resets en trend

Vier leesadressen op `limieten`, `tegoeden` en `meterstand`, met het lees-token en dezelfde adrescontrole. Ze lezen alleen de database: ze meten niet en vragen geen verversing. Vraag voor verse cijfers eerst `/v1/usage` (of `?ververs=1`).

| Adres | Parameters (alle optioneel, tenzij anders vermeld) | Antwoord |
| --- | --- | --- |
| `GET /v1/quota` | `account`, `dienst`, `venster` | `accounts[]` met `vensters[]`: `gebruikt_pct`, `over_pct`, `reset_op`, `min_tot_reset` |
| `GET /v1/pace` | als quota | quota plus `oordeel`, `tijd_over_pct`, `verschil_punten`, `verwacht_bij_reset_pct`, `op_om` |
| `GET /v1/resets` | `account`, `binnen_uren` (alleen voor `resets`) | `resets[]` op volgorde, `nog_niet_gemeten[]`, `reset_onbekend[]`, `tegoeden[]` met verloopdatum, `zonder_cijfer[]` |
| `GET /v1/trend` | `account` (verplicht), `venster` (`week`), `van` en `tot` (UTC-dagen, laatste 7), `per` (`uur`, `dag`, `week`; standaard `dag`) | `stand`, `perioden[]` en `gaten[]`; hooguit 400 dagen en 750 perioden |

- **Eén stand:** `actueel()` in `stand.mjs` bepaalt per venster de waarde, tijd, bron, betrouwbaarheid en foutcode samen. Quota, pace, resets en `stand` in een trend gebruiken die alle vier.
- **De resettijd bepaalt het venster**, niet de hoogte van het percentage. Resettijden tot 60 seconden uit elkaar zijn hetzelfde venster (gemeten verschil tussen bronnen: hooguit 5 seconden). Het venster met de nieuwste resettijd loopt nu; daarin geldt de laatste meting op meettijd. **Metingen van hetzelfde moment** worden samen beoordeeld; hun volgorde en bronnaam tellen niet. Noemen ze een andere resettijd of een ander percentage, dan is de stand `betrouwbaar_max_min` minuten niet betrouwbaar en geldt het hoogste verbruik (bij gelijk verbruik de laatste reset), ook in de trend. Een reset die toen al voorbij was, telt alleen als er geen andere is. Komt dat cijfer uit het oudere venster, dan blijft het venster met de nieuwste reset het lopende. Een late meting met een oudere resettijd verandert het cijfer niet; lag die reset toen nog in de toekomst, dan zijn de bronnen het oneens en is de stand `betrouwbaar_max_min` minuten niet betrouwbaar.
- **Meting zonder resettijd** (alle Codex-logs, en Claude als er geen vijfuurvenster loopt) of met een reset verder weg dan het venster lang is: niet in te delen. Zo'n meting wordt nooit `gebruikt_pct`. Is ze nieuwer dan de stand, of van hetzelfde moment met een ander percentage, dan staat ze in `nieuwer_zonder_reset` en is de stand niet betrouwbaar. Is er niets anders, dan is `toestand` `reset onbekend` en `gebruikt_pct` `null`.
- **Elk cijfer** heeft `gemeten_op`, `leeftijd_min`, `bron` en `pc`; een actuele stand ook `betrouwbaar` en `foutcode` van de laatste meterpoging. `onbetrouwbaar_omdat` geeft de reden: `reset onbekend`, `reset voorbij`, `nieuwere meting zonder bruikbare resettijd`, `bronnen oneens over de reset`, `bronnen oneens over het percentage`, `meting te oud` (ouder dan `betrouwbaar_max_min`), `niet meer gemeld` of `gedaald binnen het venster` (in de laatste `betrouwbaar_max_min` minuten; Claude gaf twee keer een week terug met dezelfde resettijd).
- **Vijfuurvenster niet meer gemeld:** een account kan zijn vijfuurlimiet kwijtraken. Het venster blijft zichtbaar zonder cijfer, met `gemeten_op` van de laatste keer dat het gemeld werd. Deze reden komt er alleen als de weekstand zeker is, haar bron `api` of `codex-cli` is en voor deze dienst eerder een vijfuurvenster met resettijd meldde, en haar laatste twee metingen (minstens een minuut uit elkaar) het venster niet noemen, waarvan de eerste meer dan vijf uur na de laatste vijfuurmeting. Een meting telt alleen als de weekstand op dat moment zelf zeker was. Elke andere meting van die bron (zonder reset, met een onmogelijke reset, tegengesproken, met een leeg veld) en elke mislukte poging (`laatst_mislukt`) laat de telling opnieuw beginnen. Wordt het venster weer gemeld, dan telt het meteen weer.
- **Reset voorbij:** `toestand` is `gereset, nog niet gemeten`, `gebruikt_pct` is `null` en `voor_reset_pct` is de laatste stand.
- **Ontbreekt iets**, dan zegt `melding` dat: `account onbekend`, `nog nooit gemeten`, `dit venster is nooit gemeten` of `abonnement beëindigd`. `laatste_poging` geeft de laatste `foutcode` uit `meterstand`, of `null` als er nooit een meter liep. Een onleesbare verloopdatum van een tegoed geeft `verloopt_op: null`; bij `/v1/inname` geeft een `expiresAt` meer dan 400 dagen van `gemeten_op` HTTP 400.
- **Pace** volgt `paceStatusHTML` in `app.js` (een test vergelijkt ze): `op schema`, `let op` (tot 15 punten achter) of `te snel`. Zonder oordeel staat de `reden` erbij. De verwachting trekt het verbruik sinds het begin van het venster door en blijft leeg in de eerste 5% van het venster. `op_om` is het moment waarop het op is, als dat vóór de reset valt.
- **Trend:** `hoogste` en `laatste` zijn per periode een meting met eigen tijd en bron. `verbruikt_punten` telt de stijgingen per venster op. Verbruik tussen de laatste meting en een reset is niet te zien. `resets` telt alleen vensters die gebruikt waren. `dalingen` staat er alleen bij een daling binnen een venster; de punten tellen dan verder vanaf de lagere stand. Metingen zonder bruikbare resettijd tellen niet mee en staan apart in `zonder_reset` (aantal en hoogste). `metingen` telt alle regels, ook als er van hetzelfde moment maar een het cijfer geeft; `uit_ouder_venster` telt late metingen van een eerder venster. Een periode zonder meting heeft `null` en staat in `gaten`; `na_gat` betekent dat de punten deels uit dat gat komen. Codex-logs leveren alleen een regel bij een nieuwe stand.
- Een onbekende of ongeldige parameter geeft HTTP 400, geen historie HTTP 503.

## Meters

`meters.mjs` vraagt de limieten op bij de officiële programma's `codex` en `agy`, zonder Chrome. `POST /v1/meting` met het lees-token is de enige ingang; er is geen timer. De cijfers komen in `limieten` en `tegoeden` met bron `codex-cli` of `agy-cli`. `/v1/quota`, `/v1/pace`, `/v1/resets` en `/v1/trend` lezen ze; `/v1/usage` en `/v1/verloop` nog niet.

- Meters lopen na elkaar. Een verzoek tijdens een meting krijgt de uitkomst van die meting. Na een geslaagde meting volgt 5 minuten geen nieuwe; een mislukte poging mag meteen opnieuw.
- Elk programma draait als tijdelijke systemd-eenheid `usage-meter-<account>-<code>` met een kale omgeving, een eigen profielmap, 30 s (`tijdslimiet_s`, hooguit 120) en 1 GB geheugen. systemd ruimt de eenheid op met alles wat erin startte. Zolang er nog een eenheid van dat account bestaat, start er geen nieuwe. De dienst heeft daarom een systemd-gebruikerssessie nodig (versie 254 of nieuwer).
- Antwoord: `{ "meters": [{ "account", "dienst", "bron", "uitkomst", "foutcode", "laatst_gelukt" }] }`. `uitkomst` is `gemeten`, `recent` of `mislukt`. Zonder historie volgt HTTP 503 en geen meting.

| `foutcode` | Betekenis |
| --- | --- |
| `login` | Niet ingelogd |
| `verkeerd-account` | Een ander account dan `account_hash` |
| `account-onbekend` | Het programma noemt geen account |
| `account-niet-ingesteld` | `account_hash` ontbreekt in de config |
| `timeout` | Tijdslimiet bereikt |
| `geheugen` | Geheugengrens bereikt |
| `start` | Programma of systemd-eenheid start niet |
| `niet-gestopt` | De vorige of huidige eenheid bestaat nog; `systemctl --user status 'usage-meter-*'` |
| `onleesbaar` | Uitvoer wijkt af van de verwachte vorm |
| `programma`, `profielmap` | Programma stopt met een fout; map ontbreekt |
| `opslag` | Gemeten, maar niet bewaard |

Bij een foutcode wordt geen cijfer bewaard, behalve bij `opslag`: dan kan een deel al bewaard zijn. Accountgegevens en ruwe uitvoer komen niet in het antwoord, de database of het log.

`meters` in `config.json` is standaard leeg. Een wijziging geldt na een herstart van de dienst:

```json
"meters": [
  { "account": "account2", "soort": "codex", "programma": "/home/agents/usage-meter/bin/codex", "profielmap": "/home/agents/usage-meter/profielen/codex-kbpro", "account_hash": "<hash>", "aan": true },
  { "account": "antigravity-rob", "soort": "antigravity", "programma": "/home/agents/usage-meter/bin/agy", "profielmap": "/home/agents/usage-meter/profielen/antigravity-rob", "account_hash": "<hash>", "aan": true }
]
```

`node agent-api/meters.mjs proef <config.json>` meet één keer zonder database, ook meters die uit staan, en toont de cijfers, de duur en de `hash` van het ingelogde account. Controleer eerst dat het juiste account is ingelogd (bij Codex ook de juiste werkruimte) en zet die hash dan in `account_hash`.

## Herstel van de meet-Chromes

`herstel-meetchromes.sh` start één keer per aanleiding, nooit op een timer:

- **Opstarten van de agents-pc** (`usage-herstel@boot.service`): twee minuten na de start kijkt het of alle vier de Chromes draaien en echt meten. Zo niet, dan herstart het ze en stuurt het één Telegram-bericht.
- **Chrome-update** (`usage-herstel-chrome.path`): zodra apt klaar is, herstart het de vier Chromes. Anders start Chrome zichzelf opnieuw, buiten zijn service en zonder de extensie (4-11-2026).

Lukt het herstel niet, dan komt er een Telegram-bericht via het profiel `github-it`. Het logboek staat in `journalctl --user -u 'usage-herstel@*'`.

## Inloglink vanuit het dashboard

Een tegel van een uitgelogd account heeft een knop "Log in". Die zet een versleuteld verzoek in `meta.loginRequests`; `usage-api` heeft daarvoor één stream op `meta` (push, geen timer), start `usage-inloglink <profiel>` en zet de link versleuteld in `meta.loginLinks`. De link werkt alleen in het tailnet en 30 minuten. Welk profiel bij welke meet-Chrome hoort, staat in de profielenlijst (hieronder). Handmatig: `usage-inloglink <naam> [minuten] [--tailnet]`.

## Profielenlijst en nieuwe meet-gebruiker

`~/.config/usage-api/profielen.json` (niet in git; `profielen.example.json` is het begin) is de enige lijst: `naam`, `pid` (wordt na de start ingevuld), `diensten`, `start` (`unit` = systemd `chrome-usage@<naam>`, `script` = `usage-chrome-script.py <naam>`), `debugpoort`, `webpoort` en `extern`. Inloglink, herstel, autoupdate, Kevin-script en de Chrome-unit lezen die; `node profielen.mjs names|get|set|sync-env`.

**Toevoegen:** knop "Add measuring profile" in het dashboard, of `usage-gebruiker-toevoegen <naam> [--extern] [--min N]` (uitvoer: laatste regel is de link). Het maakt de poorten, start de Chrome (altijd met `--password-store=basic`), zet de koppeling en het pid via DevTools en geeft een inloglink. Standaard is dat een tailnet-link. Maximaal 8 profielen.

**Publieke link (Funnel), alleen als je het bewust aanzet:** een profiel met `extern: true` (niet de standaard; `--extern` bij het toevoegen, of `node profielen.mjs set <naam> extern true|false`) krijgt een https-link via `tailscale funnel` op poort 8443: token van 64 hex, hooguit 60 minuten, daarna gaat Funnel uit (ook na een crash en bij elke start van de agents-pc). Tijdens de link staat er een inlogscherm van die Chrome op internet; wie de link heeft, kan het gebruiken. Eisen: Funnel moet voor deze node aan staan in het tailnet, en poort 8443 moet vrij zijn. Nieuwe gebruikers, Rob, Raimond en Kevin staan op `extern: false`.

## Installeren en testen

Installeren op de agents-pc:

```bash
bash ~/usage-dashboard-proef/agent-api/install.sh
```

Het script maakt de config en het token aan, haalt de sleutel uit de meet-Chrome en zet de user-service `usage-api` en het herstel aan.

## Bijwerken

De dienst draait op de agents-pc uit een eigen kloon, `~/usage-api-centraal` (drop-in `usage-api.service.d/centraal.conf`), niet uit `~/usage-dashboard-proef`. `release.ps1` werkt beide bij. Los uitvoeren:

```bash
bash ~/usage-dashboard-proef/agent-api/usage-api-update.sh
```

Het script maakt een databasekopie, herstart de dienst en controleert het antwoord. Antwoordt de nieuwe versie niet goed, dan komen de vorige code en zo nodig de vorige database terug. Wijzig niets met de hand in `~/usage-api-centraal`: dan weigert het script.

## Codex-verbruik per account

De tegel "Usage by model" krijgt Codex-cijfers langs deze weg: sessielogs op de pc (`~/.codex*/sessions`) → `verbruik-bewaar.py` → lokale `verbruik.db` → `verbruik-inname.py` → `POST /v1/inname` → de extensie in de meet-Chrome. Die twee scripts staan op de pc, niet in deze repo.

- **Het ingelogde account telt, niet de mapnaam** `.codex-accountN`. `~/.claude/verbruik/codex-accounts.json` koppelt een hash van het ingelogde account aan `accountN`. Een onbekend account valt terug op de mapnaam, dus voeg een nieuw account daar toe. Zet dat bestand nooit in deze repo.
- **Ophalen** gebeurt na elke Claude-beurt en na elke delegatieklus. Verbruik uit alleen Codex volgt bij de eerstvolgende Claude-beurt.
- **Kloppen de cijfers niet**, vergelijk dan in deze volgorde: sessielogs, lokale database, `/v1/verbruik?groep=dag,account,model&bron=codex`, tegel.
- Al verstuurde regels veranderen niet door opnieuw versturen; een verkeerd account moet ook in de centrale database hersteld worden (eerst een back-up).

## Tests

```bash
node --test agent-api/test/agent-api.test.mjs
node --test agent-api/test/stand.test.mjs
node --test agent-api/test/meters.test.mjs      # op Windows alleen de lezers
bash agent-api/test/test-usage-api-update.sh   # alleen Linux
```
