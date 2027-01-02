# Changelog — Usage Dashboard

Alle wijzigingen per versie. Meest recente versie bovenaan.

---

## [0.51.0] — nog niet live
- Analyze heeft bovenaan één tabel met stand, tempo en leeftijd per account; oude of onzekere cijfers staan grijs met `~`. Beëindigde accounts zitten in een uitklap. Waar de historie bereikbaar is, staan eronder de trend over 7 of 30 dagen en het verbruik per model.
- Settings heeft vier blokken: Accounts & meters, Phone & sharing, Display en Data & agents. In Display kies je thema, naam, zichtbaarheid en volgorde van de tegels.
- Weg: de webchat-tellers en het webchat-log in Analyze, de limieten, de scraperstatus en het sync-log in Settings. Het Dashboard is niet veranderd.
- Webapp zonder koppeling: het eerste scherm koppelt alleen nog, met de camera, een afbeelding (kiezen of plakken) of de link. Een leeg lokaal profiel komt daar ook; een lokaal profiel met gegevens blijft bereikbaar. De Setup guide staat alleen nog in de extensie.
- "Pair a phone" toont één code in plaats van twee, alleen voor eigen apparaten. Staan op een afbeelding de twee codes van een oudere versie, dan kiest de app zelf de goede.
- Toegang per persoon, zichtbaar zodra de server die aanbiedt. Settings → People & devices: per groep de leden, uitnodigen, intrekken, een nieuwe sleutel en verwijderen; een lid ziet alleen de eigen toestellen. Een link of code werkt één keer en overleeft de installatie op een iPhone: "Copy invite" vooraf, "Paste invite" in de app. Een nieuw lid voegt daarna zelf een Codex- of Antigravity-account toe.
- Een nieuwe gebruiker met een naam die al een tegel heeft: de app zegt dat er een tweede tegel bij komt en laat je de naam wijzigen. Bestaat het account al op de server, dan zegt de app dat meteen.
- In de proef: bij twee of meer groepen staan ze in de profielwisselaar, boven de profielen. De keuze geldt voor tegels, tabel, Best, trend en modellen, en blijft op het toestel. Alleen weergave; de toegang is nog niet beperkt.
- In de proef: een installatiewizard vóór het koppelen, met een eigen app-icoon en de naam "Usage 2". Na het koppelen op een pc volgt het aanbod om je telefoon toe te voegen.
- `v2/`: een kleine proefdienst voor het tailnet, alleen lezen (zie `v2/README.md`). Staat niet op de website.

## [0.50.0] — 2027-01-01
- De app werkt met het nieuwe, sterk versleutelde adres. Een toestel met de inlogsleutel stapt vanzelf over zodra de server het aanbiedt; zonder sleutel plak of scan je eerst de inloglink. Daarna leest het toestel het oude adres nooit meer. Oudere of gewijzigde berichten tellen niet: het laatste goede cijfer blijft staan, met zijn meettijd. Zolang de server het niet aanbiedt, verandert er niets.
- Het eerste scherm dat overstapt, vraagt of zijn instellingen voor alle toestellen gelden.
- De app zet het databaseadres niet meer in de console.
- usage-api: met `nieuw_adres` zet de server alles ook sterk versleuteld op een tweede, geheim adres en leest hij de cijfers zelf uit de meet-Chromes, ook voor historie, API en MCP. Standaard uit (zie `agent-api/README.md`).

## [0.49.0] — 2026-12-31
- Een account met een meter op de server heeft een gewone tegel in de app, direct na het inloggen en met een eerste meting. De verversknop meet ook deze accounts; de app openen niet. De tegel toont alleen een afwijking: `Measured 3h ago`, `Login expired`, `Measuring failed` of `Not measured yet`.
- Per account kiest `bron` in `config.json` wat leidt: `chrome` (standaard) of `meter`. Dat geldt voor de tegel, `/v1/…` en de MCP tegelijk. De andere bron vult nooit aan en blijft op te vragen met `?bron=`. Zolang alles op `chrome` staat, veranderen de antwoorden niet, met één uitzondering: had een meter dezelfde naam als een account, dan telden zijn cijfers daar in quota, pace, resets en trend mee. Dat doen ze nu alleen nog met `bron: meter`.
- Antwoordt de server niet op de verversknop, dan stopt de app na 90 seconden met wachten en zegt dat. Heeft een nieuwe gebruiker de naam van een bestaande tegel, dan vraagt de app eerst of dat klopt.
- De app toont alleen metertegels die de server zelf opgeeft en kiest bij twijfel het Chrome-cijfer. De server haalt onbekende metertegels weg en herstelt gewijzigde.

## [0.48.2] — 2026-12-31
- Codes scannen werkt nu ook in browsers zonder eigen codelezer, zoals Safari op iPhone, met de camera of een foto. De app laadt daarvoor jsQR 1.4.0 (Apache-2.0) uit de eigen map, en alleen als het nodig is.
- Scan je op een gekoppelde telefoon de eerste code van "Add a phone", dan vraagt de app om de andere.
- De camera gaat altijd uit als het scanvenster sluit, ook als de toestemming pas daarna komt of de pagina naar de achtergrond gaat.

## [0.48.1] — 2026-12-31
- De inlogsleutel komt niet meer via een webadres op een apparaat, want een browser bewaart en deelt dat adres. Plak de inloglink in Settings of scan hem daar in de app; de vraag vooraf blijft. Na het plakken maakt de app het klembord leeg.
- "Add a phone" toont een aparte code voor de inlogsleutel, te scannen in de app.
- `inlog-geheim.mjs` toont de sleutel niet meer; `--link` geeft de tekst om te plakken.

## [0.48.0] — 2026-12-31
- Een nieuwe gebruiker logt in via de app op telefoon of pc, zonder terminal: "Add user" in het profielmenu, naam, Codex of Antigravity, officiële inlogpagina. Een verlopen login gaat vanaf de tegel. Claude volgt later. Staat het aan, dan toont het profielmenu alleen "Add user" en staan de Chrome-knoppen onder Settings. Standaard uit; eerst `inlog_app` instellen (zie `agent-api/README.md`).
- Inloggen via een meet-Chrome ("Log in" op een tegel, "Add measuring profile") staat standaard uit en is dan niet zichtbaar. Aanzetten: `chrome_inlog` (zie `agent-api/README.md`). De dienst antwoordt er dan ook echt op; hij wachtte bij de start op zichzelf.
- Een link of QR-code met een inlogsleutel vraagt altijd eerst om bevestiging, ook de eerste keer. Een andere koppeling of uitnodiging wist de oude inlogsleutel.
- De usage-api heeft leesadressen voor agents: `/v1/quota`, `/v1/pace`, `/v1/resets` en `/v1/trend`, met leeftijd en bron bij elk cijfer. Pace volgt de regel van het scherm. Bestaande adressen veranderen niet.

## [0.47.5] — 2026-12-31
- Namen en andere gegevens uit de gedeelde database worden overal als gewone tekst getoond. De pagina voert alleen nog eigen scriptbestanden uit.
- Een koppellink of QR-code vraagt eerst om bevestiging als dit apparaat of dit Chrome-profiel al anders gekoppeld is. Zonder ja blijft de oude koppeling staan.
- "Open login" opent alleen nog adressen van de eigen agents-pc.
- De usage-api kan de limieten van Codex en Antigravity zelf meten met de officiële programma's, alleen op verzoek (`POST /v1/meting`). Standaard uit; scherm en bestaande endpoints veranderen niet.
- De usage-api bewaart limieten ook in lange tabellen (`limieten`, `tegoeden`, `accounts`, `meterstand`; schema 6, WAL). Late metingen gaan niet meer verloren en de bestaande metingen zijn overgenomen. De bestaande endpoints antwoorden hetzelfde.
- `release.ps1` werkt nu ook de usage-api op de agents-pc bij, controleert het antwoord en zet bij een fout de vorige versie terug. De dienst draaide ongemerkt nog v0.37.0.
- `agent-api/README.md` beschrijft het bijwerken en de Codex-accountkoppeling.

## [0.47.4] — 2026-12-24
- Het dashboard belast de grafische kaart niet meer als het alleen openstaat: de drie wazige achtergrondvlekken en de groene stip staan nu stil. Ze bewogen altijd, ook zonder dat iemand keek.

## [0.47.3] — 2026-12-23
- Usage by model vermeldt per ChatGPT-rij de bron en bij Codex dat het aandeel alleen over gelogde outputtokens gaat. Het 7-daagse aandeel telt outputtokens op en houdt OpenAI-rapportwaarden apart.
- Ontbrekende modelnamen blijven zichtbaar als onbekend. Limietstijgingen bij mogelijke datagaten tellen niet mee in de modelverdeling. Dag- en uurweergaven gebruiken dezelfde UTC-dag.

## [0.47.2] — 2026-12-17
- Verversen ruim twee keer zo snel (Rob: 8,5 s → 4 s). Alle diensten worden tegelijk gemeten, een verzoek wordt nog maar één keer uitgevoerd en de resultaten gaan in één upload naar de cloud.
- De meet-Chromes bewaren lokaal nog maar 2.000 logregels, net als de cloud. Rob had er 10.500 (1,6 MB), die bij elke dienst helemaal gelezen en geschreven werden.

## [0.47.1] — 2026-12-11
- **Compactere Antigravity-tegel (gelijke hoogte met Claude & ChatGPT).** Het losse *Claude & GPT*-blok onderaan is vervangen door een schakelaar boven de ring (*Gemini* | *Claude & GPT*) met op beide knoppen direct het resterende percentage; één klik wisselt ring, week-donut en beide pace-balken.

## [0.47.0] — 2026-12-11
- **Antigravity-tegel met eigen gebruikslimieten.** De extensie leest het 5-uurs- en weekverbruik van *Gemini Models* én de aparte *Claude & GPT*-pool plus exacte resettijden rechtstreeks via `antigravity.google.com` (`GetUserQuotaSummary`, in ~0,3 s via de eigen Google-sessie, zonder opgeslagen sleutels en zonder polling).
- Nieuwe tegel met eigen icoon (`assets/antigravity-mark.svg`), 5-uursring, week-donut, pace-balken, Analyze-rij en instellingen-toggle; blijft verborgen zolang er geen data is.
- `antigravity.google.com/robots.txt` toegevoegd aan `agent-api/install.sh` en Antigravity-knop aan `agent-api/usage-inloglink.mjs`.

## [0.46.0] — 2026-12-11
- **Google AI (Gemini)-tegel met echte gebruikslimieten.** De extensie leest het 5-uurs- en weekverbruik plus de exacte resettijden en abonnementsvorm (zoals Google AI Pro) rechtstreeks uit `gemini.google.com/usage` (via de eigen sessie, in ~0,5 s, zonder API-sleutel en zonder polling).
- Oude handmatige Gemini-berichtenteller (met 200 ms-poll) en tekst-limietdetector weggehaald; de tegel blijft verborgen zolang er geen data is en verdwijnt als een abonnement stopt.
- `gemini` meegenomen in verversen op afstand, de profielmenu-links, het Analyze-overzicht, `usage-inloglink` en `agent-api/install.sh` (`gemini.google.com/robots.txt`).

## [0.45.1] — 2026-11-29
- Verversen weer snel: de live-verbinding naar de meet-pc's viel ongemerkt stil, waardoor een verzoek pas na tot 30 s aankwam. Een stille verbinding wordt nu vanzelf vernieuwd.

## [0.45.0] — 2026-11-28
- Licht thema: zon/maan-knop in de kopbalk, keuze per toestel; zonder keuze volgt het de systeeminstelling. Donker blijft ongewijzigd.

## [0.44.0] — 2026-11-28
- Opgezegd ChatGPT-abonnement: de tegel verdwijnt vanzelf (OpenAI geeft 402); een nieuw abonnement brengt hem vanzelf terug.
- Staat de sessie op een opgezegde werkruimte, dan meet de extensie een ander account met een actief abonnement.

## [0.43.8] — 2026-11-19
- Toestelnaam alleen op het toestel zelf: Settings → Sync → Device name, standaard het telefoonmodel of "PC (Windows)".
- Andere toestellen: geen potlood meer; het kruisje alleen bij een verouderd toestel.

## [0.43.7] — 2026-11-19
- Versions & devices: telefoons en browsers een naam geven (potlood) of weghalen (kruisje).
- Een geïnstalleerde app op Windows/Mac heet "PC (Windows)"/"Mac" en krijgt een pc-icoon.

## [0.43.6] — 2026-11-19
- Settings → Sync in de PWA: "Add a phone" toont de koppel-QR, zodat een telefoon ook zonder extensie te koppelen is.

## [0.43.5] — 2026-11-19

- App icon URLs changed so installed phone apps pick up the new icon.

## [0.43.4] — 2026-11-19

- Usage by model: a rise in the week or 5h limit without model data shows as "Not in log" instead of "No usage".
- usage-api: history and cache keep saving after a manual refresh or a busy database.

## [0.43.3] — 2026-11-19

- Logo easier to read: header logo larger, bigger U.

## [0.43.2] — 2026-11-18

- Usage by model: a day uses the Codex log when it has data, so Astra shows as in the hourly view.
- The share list follows the chosen day; closing the day shows the week again.

## [0.43.1] — 2026-11-18

- New app icons: full logo for phone and PWA, round (maskable) for Android, simple ring for tab and extension.
- Reset timer sits inside the rings (5h and week).

## [0.43.0] — 2026-11-18

- Analyze: accounts table across all profiles, sorted by headroom, with Best, Ahead of pace, Stale and Logged out flags.
- Analyze: the old local log is folded under "Local log".
- Settings: Health first (last seen per source, logged-out hint, devices behind), then Tiles, Sync and Data.
- Settings: legacy limits, scraper status and sync log moved under Data → Advanced.

## [0.42.2] — 2026-11-18

- Reset line moves inside the 5h ring and the week donut.
- Week donut larger and clear of the 5h ring.

## [0.42.1] — 2026-11-18

- Week donut larger and further from the 5h ring.
- Reset lines inverted: they grow with time passed.
- Only a week limit: one ring shows the week, no extra donut.

## [0.42.0] — 2026-11-18

- Tile ring now shows % used (5h); remaining stays in the bars below.
- New small week donut bottom right of the ring, with its own reset line.
- Reset line 3 px and sharper ring rendering.

## [0.41.0] — 2026-11-18

- New logo: orange usage ring with a thin reset-timer ring around it.
- Calmer header: a green dot when synced; the version chip only shows when PCs are behind or an update waits; no "Data synced" bar (the toast says it).
- Reports and Help placeholders removed from the tabs.
- Phone: tabs move to a bottom bar.
- Real Claude and OpenAI marks in the header and on the tiles (simple-icons, CC0).
- Flat header without haze or glow. Avatar sits in the profile pill; its menu holds the Claude/ChatGPT usage links and log out.
- Tile rings get a thin gray outer ring: time left until the reset.
- Click the logo for versions and devices.

---

## [0.40.3] — 2026-11-18

- Usage by model: the chosen day has a dashed frame and the picked block a solid ring; the picked block keeps its text and picking another block keeps the day open.
- Hourly view marks the last measured hour; later hours are outlined as not measured yet instead of looking idle.

---

## [0.40.2] — 2026-11-18

- Usage by model: the picked block gets a thin white ring instead of an amber frame.

---

## [0.40.1] — 2026-11-18

- Usage by model: hover or tap a block in a day or hour bar to see its model, amount and share; the tapped block is outlined. Hour axis labelled every 3 hours.

---

## [0.40.0] — 2026-11-18

- Usage by model shows hourly Codex output in local time when you select a day, with green GPT shades and dividers between models.

---

## [0.39.0] — 2026-11-18

- Usage by model fills missing ChatGPT days from the measuring Chrome’s configured Codex log and labels those days with their output tokens.

---

## [0.38.1] — 2026-11-18

- **Usage by model flags a frozen ChatGPT report.** OpenAI's daily model report stopped counting after 16 Nov 2026 (all accounts, all models). A row now says "No model data after <date>" when the report is more than a day behind the measurement.

---

## [0.38.0] — 2026-11-18

- Usage by model shows Planner account names, seven-day model totals and Claude weekly limits. Select a row to see the breakdown.
- Daily model usage adds duplicate entries and recognises GPT families and variants.
- Manual refresh shares the Firebase metadata read and fetches independent ChatGPT reports in parallel.
- **Codex monthly reset times stay the same across time zones.** The dashboard uses the reset timestamp and can still read reset text from older extensions.
- **Job usage is recorded per round.** `GET /v1/klussen` includes each recorded round’s account, session, reasoning effort, limit readings, weekly reset time and exit code. PCs retain rounds locally until the API confirms ingestion protocol 3.
- **Ingestion protocol 2 confirms job reasoning effort.** A regular sync probes for support whenever jobs still have protocol 1 acknowledgements, then resubmits those jobs with effort after the upgrade.
- **Codex limit history preserves resets.** The PC records changed limits from counter-free messages with their original timestamps and zero tokens. A zero-token correction from backup requires rollout evidence of an unchanged cumulative count. After a late correction, the API checks whether the next Codex reading needs a new history entry. Verified deletions remain recorded per PC to prevent reingestion.
- **Codex totals account for standalone turns.** A cumulative reading subtracts the standalone tokens already booked since the previous total. New rows use numbers above both the confirmed position and the highest number issued.
- **`/v1/verbruik` counts Codex output once.** Reasoning tokens are already part of `output`; they were added a second time.
- **Usage totals expose incomplete prices.** `usd`, `groot_usd` and `subagent_usd` are each `null` when a price is missing in their group. The corresponding `_bekend` fields report the known subtotals.
- **Ingestion protocol 4 confirms Codex prices by row.** The API checks the PC, ID, model and pricing token counts before filling a missing price and reports token mismatches. The PC retains unconfirmed prices and can replay previously sent prices once with `--herlever-prijzen`.
- **Day filter uses the index** (`tijd >= van AND tijd < day after tot`, new index `codex_tijd`).
- **SQLite waits 5 s on a lock** instead of failing the inname at once.
- **QR codes are made locally.** "Add profile" and "Mobile sync" no longer send the pairing link (with key) to an external QR service; `lib/qrcode.min.js` (qrcode-generator 1.4.4, MIT) draws an SVG.
- **Webapp test runs without personal data** (fixture in `meetscripts/fixtures/`), plus a QR regression test.

---

## [0.37.0] — 2026-11-14

- **`GET /v1/verbruik` has two more groups: `uur` and `sessie`.** Additive; existing responses are unchanged. `uur` is the UTC clock hour; with `uurstart=<ISO instant>` it is the whole number of hours since that instant (for week charts). `sessie` groups on the session id. With either group the rows also carry `groot_usd` (messages with more than 150k context) and `subagent_usd`; `sessie` adds `titel`, `project`, `eerste` and `laatste`. Used by the Planner usage tab. Only usage-api needs a restart.

---

## [0.36.1] — 2026-11-14

- **Fixed a flaky test and a needless wait.** `usage-inloglink` could exit with status 141 (SIGPIPE under `pipefail`) when a stub in the test did not read stdin; the stub now reads it. In the script, the wait for "actief op" no longer uses `grep -q`, so an early-closing pipe cannot skip the `break`.

---

## [0.35.0] — 2026-11-10

- **Adding a measuring user is one step.** The profiles sidebar has an "Add measuring profile" button: fill in a name, the agents-pc creates a Chrome of its own for it and returns a login link. The same from the command line: `usage-gebruiker-toevoegen <name>`. The Chrome always starts with `--password-store=basic` and its own debug port; the pairing with the dashboard is set through the extension. Same encrypted `meta` route as the Log in button (`addRequests` / `addResults`), no timer.
- **One list of measuring profiles** (`profielen.json` in `~/.config/usage-api/`; `agent-api/profielen.example.json` has the four existing ones): name, profile id, services, ports, and `extern`. `usage-inloglink`, the repair script, the autoupdate script (now `agent-api/usage-chrome-autoupdate.sh`), the Kevin script (now one `usage-chrome-script.py` for both) and the Chrome unit read it; names and ports are no longer written into the scripts. `inlog_profielen` is gone from `config.json`.
- **A new user gets a tailnet link by default** (`extern: false`). A public link through Tailscale Funnel exists only for a profile that is deliberately marked `extern` (`usage-gebruiker-toevoegen <name> --extern`, or `node profielen.mjs set <name> extern true`): https on port 8443, 64-hex token, at most 60 min (30 by default), and Funnel is switched off again when the link stops (also after a crash, and at every start of the agents-pc). While such a link runs, anyone who has it can use a login screen of that Chrome from the internet.
- Rerun `agent-api/install.sh` on the agents-pc (replaces the Chrome unit and its debug-port drop-ins; running Chromes are not touched). Not tested live: Funnel, adding a real profile.

## [0.34.0] — 2026-11-10

- **A logged-out account gets a "Log in" button.** The tile of an account that says "check if logged in" asks the agents-pc for a login link to that measuring Chrome. The tile then shows "Open login" and a copy button; the link works only on devices in the tailnet and for 30 minutes. `usage-api` listens on one stream on the shared `meta` node (push, no timer) and starts `usage-inloglink`, which is now in `agent-api/`. Rerun `agent-api/install.sh` on the agents-pc.

## [0.36.0] — 2026-11-14

- **One central usage database on the agents-pc.** `historie.sqlite` of `usage-api` now also keeps Claude messages, Codex usage and job states next to the limit history (append-only, unique keys, never overwritten). Robs pc sends new rows to `POST /v1/inname` (token per pc, `node agent-api/inname-token.mjs <pc>`) on existing triggers only. New reads: `GET /v1/verbruik` (per day, account, model, job), `GET /v1/klussen`, `GET /v1/backup`; `GET /v1/verloop` also shows the Codex measurements (`bron=codex`). Daily SQLite backup on the first write of a day, kept 14 days. Design: `ONTWERP-usage-database.md`.
- **Usage-api keeps every new measurement in SQLite history**, including resets and ChatGPT reset credits (`GET /v1/verloop`); no extra Firebase reads or timers.
- Rerun `agent-api/install.sh` on the agents-pc, or see the release notes for the usage-api-only rollout.

## [0.33.2] — 2026-11-12

- **Refresh no longer jumps back to an older figure.** Cloud reads that arrive out of order (stream, refresh button, fast poll, backup poll) could replace a newer measurement with an older one. The dashboard now keeps the newest measurement per profile and provider, and the extension no longer overwrites a newer cloud measurement with an older upload.

## [0.33.1] — 2026-11-10

- **The measuring Chromes start again after the agents-pc restarts.** The repair check from 0.33.0 held up the start of the desktop session, and with it the Chromes of Rob and Raimond, until it timed out after 45 minutes. It now runs once the session is up. Starting Kevin's Chromes during a repair is retried when it fails once. Rerun `agent-api/install.sh` on the agents-pc.

## [0.33.0] — 2026-11-04

- **The measuring Chromes repair themselves.** After the agents-pc starts, a one-off check on the agents-pc verifies that all four run and really measure, and restarts them when they do not. After a Chrome update they are restarted once apt is done, because Chrome otherwise relaunches itself outside its service and without the extension. There is no timer; both run once on their event. Telegram only when a start needed a repair, or when the repair failed. `agent-api/install.sh` installs it.

## [0.32.0] — 2026-10-29

- **The usage service now only serves the dashboard data** (`GET /v1/usage`). `/v1/advies` and its rules are gone: which account an agent takes is decided by the agents themselves (agents-infra for Hermes, ACCOUNTS.md for /delegeer), not in this repo. `Get-Usage.ps1` no longer has `-Advies`.

## [0.31.0] — 2026-10-29

- **Usage read service for agents** (`agent-api/`). It runs on the agents-pc and has two endpoints:
  - `GET /v1/usage` returns the usage per subscription (account1/2/3, claude);
  - `GET /v1/advies` returns the best account for heavy or small work.

  It is read-only and needs a Bearer token. Answers come from a cache within 2 s; when the database is unreachable, the last values are returned with `betrouwbaar: false`. Stale data asks the measuring Chromes for a refresh, the same as the refresh button. The advice rules live in a config file.

  `agent-api/README.md` has example calls, the PowerShell helper `Get-Usage.ps1`, and the test that covers all accounts and the three rules. The extension's self-updater skips `agent-api/`.

## [0.30.0] — 2026-10-21

- **Usage by model now comes from the measuring Chromes, for everyone.** ChatGPT shows per person which models used the limit (Sol, Astra, Luna), for the last day with figures or the last 7 days. Claude shows per person how this week's usage splits over Claude Code, Chats and Cowork, plus a model's own weekly limit (such as Fable). claude.ai has no split per model. The tile only appears when there is something to show.

## [0.29.0] — 2026-10-21

- Added **Usage by model** with Last night / 7 days and Model / Who views, local 60-minute cache bars, imbalance indicators and the existing Arrange tiles controls. A one-shot stdlib collector writes local totals to `usage-by-model.json`; an optional Stop hook records session timestamps without installing settings. Measurements bypass the service-worker cache and are excluded from Git. Bin transport remains separate.
- The tile stays hidden on a dashboard that has no measurement (such as the website), and all version numbers are bumped so browsers load the new files.

## [0.28.0] — 2026-10-13

### ChatGPT limit resets on the tile, and your own tile order

- **Resets:** a ChatGPT tile shows a small "3 resets" button next to "Last seen". Clicking it lists every
  available reset with its expiry date (the same list the Codex app shows under Usage). Yellow when one
  expires within 3 days. Read-only: resets are still used in Codex/ChatGPT itself.
  Source: the count is in `wham/usage` (`rate_limit_reset_credits.available_count`), the expiry dates in
  `GET /backend-api/wham/rate-limit-reset-credits` (found in the open-source Codex client,
  `codex-rs/backend-client`). Fetched in the same measurement, with the same in-tab token; a failure
  there never breaks the measurement. The fallback scraper keeps the last known resets.
- **Tile order per device:** Dashboard ▾ → *Blocks: add, restore, arrange* (was "Add / restore blocks") → *Arrange tiles*. Drag tiles (pc) or use the arrows (phone:
  up/down). The order is stored in this browser only (`localStorage`), new tiles go to the end;
  *Reset order* goes back to the default.

**Tested:** the new measurement code run in a real ChatGPT tab on agents-pc (3 resets, dates match the
Codex app); popup, arrows, dragging and reload-keeps-order in the browser pane at pc and phone width.

---

## [0.27.16] — 2026-10-04

### A refresh no longer measures services a profile has no subscription for

- A refresh request measured every service that had an entry in the profile, also an empty one
  (`null`: never any figures). Kevin has no Claude and Raimond no ChatGPT, so every refresh opened the
  heavy Claude/ChatGPT page in their measuring Chrome for 16-20 s and ended in "No data received"
  (red on the dashboard, noise in the log, ~150-250 MB extra memory each time). Now only services
  that ever delivered figures are measured — as the comment in the code already said. A newly logged-in
  service is picked up as soon as its page is opened once (the page measures itself).

**Measured (agents-controller, live data):** Kevin and Kevin – LXDG-DCS would measure `chatgpt` only
(was `chatgpt, claude`).

**Also on 04-10, outside the code (agents-controller):** the measuring Chromes open tiny pages
(`claude.ai/robots.txt`, `chatgpt.com/robots.txt`) instead of the heavy usage pages — the usage APIs
work from any page of the site. Memory of the four measuring Chromes 2.7 GB → 1.5 GB, refresh as fast
as before (1-2 s). Before each start the remembered window position and Chrome's service-worker
storage are cleared, so they start without a Remote Desktop connection and always run the current
background code.

## [0.27.15] — 2026-10-04

### Updates start on a trigger, never on a timer

Rob: "things should only start running when there is a trigger for it — no wasteful timers".

- **`release.ps1`** (new): publishes a release that is ready locally and updates agents-pc in the same
  go. Checks that nothing is uncommitted and that tag `v<version>` is on the last commit, pushes main
  plus every tag GitHub does not have yet, then runs `~/bin/usage-chrome-autoupdate.sh` on agents-pc
  over ssh (fast-forward of `~/usage-dashboard-proef` + restart of the four measuring Chromes; stops
  on local changes) and shows the result. The push is the trigger — nothing polls GitHub.
  `bump-version.ps1` now points to it.
- The version label no longer rechecks GitHub every 30 minutes (added in 0.27.13); it only rechecks
  when the dashboard comes back into view (at most every 5 minutes).

## [0.27.14] — 2026-10-04

### Opening the dashboard refreshes, just like the refresh button — and nothing else does

Rob: "a refresh only when the page is opened on the PC or the refresh button is pressed" (a fixed
15-minute measurement was explicitly rejected).

- **Opening the dashboard** (website/PWA, phone, or the extension page on a PC) now does exactly what
  the refresh button does: the PCs are asked to measure, and an extension PC also measures itself.
  The website/phone waits for its first cloud read, so the "is the data fresh yet" check has
  something to compare with.
- **Coming back to it** (switching back to the tab, reopening the phone app — which Android/iOS resume
  instead of reload) counts as opening, at most once every 2 minutes so switching back and forth does
  not start a measurement each time. Before, the phone only re-read the old numbers, and an extension
  PC only re-measured itself, not the other PCs.
- No timers: the PCs still only measure on such a request (the 30 s check for requests stays).

## [0.27.13] — 2026-10-04

### Version in the header + Update button that installs the newest version from GitHub

Rob: "a version number in an easy-to-see place and an update button that pulls the latest version
from GitHub — now it always depends on which PC I had it changed on; Kevin and Raimond will have the
same problem". An unpacked extension is never updated by Chrome and cannot replace its own files, so
every PC stayed on whatever its folder held until someone updated that folder by hand.

- **Version label** next to "Live Syncing" (PC and phone). Grey = up to date; **orange
  "v0.27.13 → Update to v0.27.14"** on a PC when GitHub has a newer release; yellow
  "1 PC behind" when a PC seen in the last 3 days runs an older version (hover shows which).
  Click = update (orange) or jump to Settings → Versions & devices. Rechecked every 30 minutes and
  when the tab comes back into view.
- **Update** (orange label, or the new *Update* button next to *Force update* in Versions & devices,
  extension only):
  1. First time only: choose the folder the extension is loaded from (a short explanation shows
     where to find it) and allow Chrome to edit files there. The folder is remembered (IndexedDB);
     after choosing *Allow on every visit* in Chrome's prompt, an update is a single click.
  2. Checks it is really this extension's folder (`manifest.json` with the same key).
  3. Newer files already in the folder (git pull, Google Drive sync)? Only reloads the extension.
  4. A **git checkout** (Rob's G: folder) is never written to — it says to `git pull` instead.
  5. Downloads the release files of the tag from GitHub and checks every file against GitHub's
     git hash before anything is written. Files edited by hand (compared with the release that runs
     now; Windows line endings are ignored) stop the update — nothing is changed.
  6. Writes the files (manifest last), reloads the extension and reopens the dashboard, which shows
     "✓ Updated" on the label.
- The sidebar "PWA Behind" pill now says **"Update available"** when GitHub is newer than this PC
  (it said "PWA behind" in both directions).

**Measured (separate test Chrome on Rob's PC, normal *Load unpacked*):** 0.27.11 → 0.27.12 straight
from GitHub: all 15 runtime files identical to the release, extension enabled, service worker runs
the new code. Git folder and hand-edited files refused with nothing written. Reload-only path
reopens the dashboard with "✓ Updated". Chrome refuses folders under AppData ("contains system
files"). ⚠️ On agents-pc Kevin's Chromes load the extension via DevTools: a reload switches it off
there — keep updating agents-pc with `git pull` + the restart scripts.

## [0.27.12] — 2026-10-04

### ChatGPT refreshes as fast as Claude (own usage API)

Rob: refreshing ChatGPT took long compared to Claude, and two cards stopped updating. A ChatGPT
refresh reloaded the heavy usage page and read the text; that regularly took more than the 20 s the
refresh waits, so the card got "No data received".

- ChatGPT limits now come from ChatGPT's own API — the same source the Settings → Usage page uses:
  `GET /backend-api/wham/usage` with the access token from `/api/auth/session` (stays in the tab,
  never stored). Works from any open chatgpt.com tab in about 1 s, no page reload. Same ladder as
  Claude: message to the open tab → injection → reload the usage tab → temporary background tab.
- Windows are recognised by length: ≤ 6 h = 5-hour limit, ~7 days = weekly, longer = monthly
  (Codex monthly block). Personal plans with only a weekly limit (Kevin) show just the weekly bar.
- Reset times are exact timestamps now (`reset5hAbsoluteTs`, `resetWeeklyAbsoluteTs`). The cards
  showed "Resets in Resets in 2h 32m" with a 0% time bar; they now show "3h 57m" / "2d 1u" with the
  right bar, like Claude. The text fields stay filled in the old form ("Reset 16:52",
  "Reset 6 Oct 2026 13:57") so PCs on an older version still read them correctly.
- Reading the page stays as the fallback, and it now also turns "Resets in 2d 1h" into a timestamp.

**Measured (agents-pc, live):** Kevin (personal, weekly only) → weekly 100% left, reset 11 Oct 12:53;
Kevin LXDG-DCS (team workspace) → 5 h 100%, weekly 70% left — identical to the page.

## [0.27.11] — 2026-10-04

### Fixed
- ChatGPT cards stopped updating: ChatGPT moved the plan limits (5-hour / weekly) to Settings → Usage, tab "Overview". The old analytics address now lands on the "Analytics" tab, which only has charts, so every refresh found 0 percentages. The extension now opens `chatgpt.com/settings/usage?tab=overview`, and a tab that is still on "Analytics" clicks through to "Overview" by itself.
- The Overview page also has a "Weekly limits — % of limit used" history table (e.g. 39.5%). It was read as the current limit (100% left showed as 95%); that table is now skipped.
- Reset text no longer ends in the percentage ("Resets in 7d 0h 100" → "Resets in 7d 0h").

**Measured (Kevin's Chrome on agents-pc, live ChatGPT page):** tab on Analytics → switches to Overview → weekly 100% left, matching the page.

## [0.27.10] — 2026-10-02

### Fixed
- A refresh no longer measures services that are switched off under Settings → visible blocks. Before, a PC still opened a hidden Z.ai tab on every refresh and logged a "not logged in" error, even with Z.ai switched off.

## [0.27.9] — 2026-09-24

### Analyze-tabblad liet de browser vastlopen

Rob klikte op Analyze en de browser hing. De logtabel bouwde élke regel los op; op Robs pc
staan er ~5.800 (vooral "Synced status correction").

- De tabel toont de nieuwste 200 regels, met een regel eronder hoeveel er in totaal zijn.
  Zoeken doorzoekt nog steeds alles.
- De rijen worden in één keer neergezet in plaats van regel voor regel.

**Gemeten (preview, 6.000 nagemaakte regels):** tabel opbouwen 25 ms, zoeken 11 ms.

---

## [0.27.8] — 2026-09-24

### Verversknop op de pc laat nu ook de andere pc's meten

Rob drukte op zijn pc op verversen en zag niets veranderen. Zijn pc mat wel (logboek 14:42
en 14:49, upload ok), maar het overzicht toonde alleen de kaarten van de agents-pc, en die
kreeg nooit een verzoek: op een pc ververste de knop alleen de eigen pc. Alleen de telefoon
vroeg alle pc's om te meten (dat werkte wel, gemeten 24-9).

- De verversknop op een pc meet nog steeds meteen zichzelf, en zet daarnaast hetzelfde
  verzoek in de database als de telefoon, zodat elke andere pc ook meet.
- De vragende pc markeert het verzoek als al beantwoord, zodat hij niet twee keer meet.

---

## [0.27.7] — 2026-09-24

### Telefoon wacht niet meer op de oude meting van een andere pc

Rob testte 0.27.6 op zijn telefoon: nog steeds ~20 seconden, terwijl de nieuwe cijfers na
3 seconden in de database stonden. Oorzaak in de telefoon-app: met hetzelfde account op
twee pc's (beide 100%) toonde de kaart bij een gelijke stand de meting van de éérste pc —
de oude. De telefoon vergeleek daarmee en dacht dat er nog niets nieuws was.

- Bij een gelijke stand toont de kaart nu de **nieuwste** meting (Claude, ChatGPT, Z.ai).
  Een lager percentage wint nog steeds, zoals voorheen. Terloops opgelost: een Claude-stand
  van precies 0% telde als 100% bij het vergelijken.
- "Klaar" = **welke pc dan ook** heeft een nieuwere meting dan vóór de druk op de knop.
- Nagerekend met de echte stand van 24-9 (pc 186s oud, agents-pc 3s oud): kaart toont nu
  de meting van 3s geleden.

---

## [0.27.6] — 2026-09-24 (proefversie, alleen op de agents-pc)

### Verversen vanaf de telefoon: binnen seconden, en elke pc ververst

Een druk op verversen op de telefoon kwam pas na 15-60 seconden aan: de extensie keek
maar eens per 30 seconden (`chrome.alarms`) of er een verzoek lag, en negeerde een
verzoek nog eens 30 seconden als er kort daarvoor gemeten was. Daarnaast ververste per
verzoek maar één pc: de eerste die klaar was wiste de vlag, de andere sloegen hem over.

- **Live luisteren:** een offscreen-document (`offscreen.html`/`offscreen.js`, nieuwe
  permissie `offscreen`) houdt een live stroom op de `meta`-node open en wekt de service
  worker bij elke wijziging. De 30s-poll blijft als vangnet.
- **Elke pc beantwoordt elk verzoek één keer:** een verzoek wordt herkend aan
  `refreshRequestedAt`; die blijft staan als de eerste pc de vlag wist. Elke pc onthoudt
  welk verzoek hij al beantwoord heeft (`lt_last_handled_refresh_at`). De claim-skip is weg.
- **Alleen meten wat het profiel gebruikt:** geen verborgen ChatGPT/Z.ai-tabbladen meer
  voor diensten waar dit profiel nooit cijfers voor leverde (kostte 16-20s en een foutmelding).
- Het logboek meldt nu na hoeveel seconden het verzoek binnenkwam.

**Gemeten (24-9, nagebootste telefoondruk):** agents-pc met deze versie had nieuwe
Claude-cijfers na **3 seconden**. Een pc op 0.27.5 reageerde niet binnen 2 minuten,
omdat de nieuwe versie het verzoek al had afgehandeld — die moet dus ook bijgewerkt worden.

---

## [0.27.5] — 2026-09-02

### Repo verhuisd naar de organisatie — oude PWA-adres gaf 404

De repo staat sinds 1-9-2026 07:45 onder `DiederenCustomSolutions/usage-dashboard` in
plaats van onder `DCS-Rob`. GitHub redirect wél repo-adressen, maar **niet**
Pages-adressen — `https://dcs-rob.github.io/usage-dashboard/` gaf dus gewoon 404, terwijl
de repo zelf nog prima bereikbaar leek. De geïnstalleerde telefoon-app wees naar dat dode
adres en kon dat zelf niet herstellen (de Force update-knop zit ín de dode app).

Alle hardgecodeerde verwijzingen naar het oude adres zijn vervangen door
`https://diederencustomsolutions.github.io/usage-dashboard`:
- `manifest.json` — `host_permissions` en `externally_connectable` (anders mag de
  extensie het nieuwe PWA-adres niet eens aanspreken)
- `background.js` — `PWA_INVITE_HOST` en de origin-check voor externe berichten (anders
  blokkeert de extensie zelf nieuwe pairing-links)
- `app.js` — `DEFAULT_PWA_HOST` en de GitHub-links in de fallback-melding

**Actie nodig op de telefoon:** het oude app-icoon van het beginscherm verwijderen en de
PWA opnieuw installeren via het nieuwe adres — herladen of Force update lossen dit niet
op, want die knop zit zelf in de app die naar het dode adres wijst.

---

## [0.27.4] — 2026-08-03

### Versienummer en Force update waren op de telefoon verdwenen

**Fout van v0.27.2/0.27.3.** Het blok "Versions & devices" is geplaatst in het Mobile
Sync-paneel, en `applyMobileSyncUI()` verbergt dat hele paneel op een gekoppeld
kijk-apparaat (koppelen doe je immers op de PC). Gevolg: op de telefoon was er geen
versienummer meer én geen Force update-knop — precies het apparaat waar je ze het hardst
nodig hebt. De build-info-regel stond vóór v0.27.2 nog in het Sync Log-blok en was daar
wél zichtbaar; door het verplaatsen is hij op de telefoon weggevallen.

Het blok wordt nu op een kijk-apparaat verplaatst naar het paneel dat wél getoond wordt,
en daarna opnieuw gerenderd.

---

## [0.27.3] — 2026-08-03

### "Sync failed" is nu een knop in plaats van een doodlopend bericht

Een rode melding vertelde je dát het misging, maar niet wat je eraan kon doen. Elke rode
sync-melding brengt je nu naar Instellingen → Mobile Sync → *Versions & devices*, waar de
versies per apparaat staan én de nieuwe updateknop:

- de **statusbalk** ("PC did not respond…") krijgt er `› Tap to fix` bij en is aanklikbaar;
- de **sync-pil in de kopbalk** ("Sync Failed ›") is aanklikbaar;
- in het Mobile Sync-blok staat een knop **Check versions & update**.

Het doelblok licht kort geel op, zodat duidelijk is waar je terechtkomt.

### Nieuw: Force update-knop

Als een apparaat op een oude versie blijft hangen, helpt "opnieuw laden" niet — de service
worker serveert de app dan uit zijn eigen cache, dus de reload komt uit precies dezelfde
oude cache. De knop **Force update** gooit de service worker én alle caches weg en haalt
de app daarna vers op (met een cache-buster in de URL, anders geeft de HTTP-cache van de
browser alsnog de oude `index.html` terug). In de extensie doet dezelfde knop een
`chrome.runtime.reload()`.

Getest op de echte PWA: een gemarkeerde cache was na één druk op de knop verdwenen en de
app kwam terug op een verse URL.

### "PC not responding" zegt nu ook wanneer de PC voor het laatst schreef

De oude melding liet in het midden of de PC stil lag of dat het verzoek nooit aankwam. De
melding bevat nu "PC last wrote data 3h ago" (of "No PC has ever written to this
pairing"). Recent = het verzoek komt niet aan; lang geleden = de extensie ligt stil.

---

## [0.27.2] — 2026-08-03

### Telefoon bleef eeuwig op een oude versie hangen

**Waargenomen:** de telefoon draaide v0.26.3 terwijl de PWA al v0.27.1 serveerde, en dat
was nergens zichtbaar.

**Oorzaak:** een geïnstalleerde PWA wordt niet herláden maar hervat. Er is dan geen
navigatie, dus er wordt geen nieuwe `index.html` opgehaald. De bestaande update-check
(`registration.update()` bij start + elke 5 minuten) hielp niet: die interval staat
bevroren zolang de app op de achtergrond staat, en wie de app steeds maar kort opent komt
nooit aan die 5 minuten toe. Resultaat: de telefoon checkte in de praktijk nóóit op een
update.

**Opgelost:** `registration.update()` draait nu ook bij elke `visibilitychange` naar
zichtbaar. Levert de nieuwe service worker → `skipWaiting` → `controllerchange` → reload,
dus de telefoon loopt vanzelf bij zodra je hem openslaat. Zelfde klasse fout als de
SSE-stream in v0.26.3 — achtergrond-timers op een telefoon zijn geen betrouwbaar mechanisme.

### Nieuw: "Versions & devices" onder Instellingen → Mobile Sync (PWA)

Versiedrift tussen PC en telefoon was onzichtbaar; je merkte alleen dát er iets niet
werkte. Elk apparaat publiceert nu zijn versie in de gedeelde bin:

- **PC's** schrijven `appVersion` in hun eigen `status/<pid>`-node (uit `manifest.json`).
- **Kijk-apparaten** (telefoon/browser, die geen status-node hebben) schrijven een klein
  regeltje in `meta.clients`: apparaatlabel, versie, laatst gezien. Wordt gepubliceerd bij
  het starten, bij terugkomen in beeld en bij elke handmatige refresh, en na een week
  opgeruimd zodat `meta` niet ongemerkt groeit.

Het blok toont elk apparaat met versie en "laatst gezien", zet een oudere versie in geel
met een waarschuwingsdriehoek, en legt uit wat je moet doen (telefoon helemaal afsluiten
en heropenen / extensie herladen). De build-info-regel is meeverhuisd van het Sync
Log-blok naar dit blok — daar hoort hij thuis.

---

## [0.27.1] — 2026-08-03

### Geen open-en-dicht klappende tabbladen meer bij een Claude-refresh

**Klacht:** sinds v0.27.0 werd bij élke refresh een nieuw claude.ai-tabblad geopend en
weer gesloten. Vóór v0.27.0 werd het bestaande tabblad simpelweg herladen, zodat het in
de tabgroep "Usage" kon blijven staan en handmatig te bekijken was.

**Oorzaak:** v0.27.0 vraagt een reeds open claude.ai-tab via een bericht (`REFRESH_NOW`)
om de meting te doen. Maar na het herladen van de extensie is het content script in een
al geopend tabblad ongeldig ("orphaned") — het luistert niet meer. Er kwam dus nooit
antwoord, en de code viel meteen terug op het laatste redmiddel: een tijdelijk
achtergrondtabblad. Dat bleef zo tot dat tabblad zelf een keer herladen werd, dus in de
praktijk bij elke refresh opnieuw.

**Opgelost met een nette ladder** (`refreshClaudeViaOpenTabs()`, in `app.js` én
`background.js`) — de eerste stap die lukt wint:

1. **Bericht** aan het content script in een open claude.ai-tab — instant, niets zichtbaar.
2. **Injectie** van de API-meting in datzelfde tabblad (`chrome.scripting.executeScript`).
   Onafhankelijk van wat er al in het tabblad draait, dus dit werkt óók direct na een
   extensie-update. Geen reload, geen nieuw tabblad — de tab blijft staan waar hij staat.
3. **Herladen** van de bestaande usage-tab (het oude gedrag; blijft in zijn tabgroep).
4. Pas als er **geen enkele** claude.ai-tab open is: een tijdelijk achtergrondtabblad.

Tabbladen worden op geschiktheid gesorteerd: eerst `settings/usage` (die mag desnoods
herladen worden), dan het actieve tabblad, dan de rest. Een gewone chat-tab wordt nooit
herladen — daar zou je een half getypt bericht mee kwijtraken.

**Ook meegenomen:** het accountlabel op een kaart verdween bij een snelle API-refresh,
omdat de API-meting alleen cijfers kent en geen naam uit de pagina leest. `handleTabSync()`
behoudt nu het eerder gedetecteerde account als de nieuwe meting er geen meelevert.

---

## [0.27.0] — 2026-08-03

### Claude-cijfers nu via Claude's eigen JSON-API — ~0,7s i.p.v. 8-16s

**Aanleiding:** de refresh-knop hielp vaak niet ("Tab sync: 49m ago" bleef staan) en het
geheel voelde traag.

**Twee oorzaken, beide weg:**

1. *De refresh-knop op het dashboard sloot het tabblad te vroeg.* In v0.26.1 verhoogde ik
   de wachttijd in `background.js` (de refresh vanaf de telefoon), maar de knop op het
   dashboard zelf loopt via een ándere functie — `triggerSyncNow()` in `app.js` — en die
   stond nog op 8,5s. Te kort voor de zware claude.ai-SPA in een getroteld achtergrondtabblad:
   het tabblad sloot vóór de meting, dus er werd niets bijgewerkt. Nu 16s, en de logica staat
   nog maar op één plek (`openBackgroundScrapeTab()`).

2. *De hele "tabblad openen en de pagina uitlezen"-aanpak is vervangen waar het kan.*
   Claude levert de cijfers zelf via `GET /api/organizations/<uuid>/usage`:
   `{ five_hour: { utilization, resets_at }, seven_day: { utilization, resets_at } }`.
   Dat werkt op **elke** claude.ai-pagina (same-origin, sessiecookies), dus de usage-pagina
   hoeft niet open te staan en er hoeft niets gerenderd te worden.

**Wat dit oplevert:**

| | Oud (pagina uitlezen) | Nieuw (API) |
|---|---|---|
| Duur | 8-16 s | **~0,7 s** (gemeten) |
| Zichtbaar voor de gebruiker | tabblad opent/herlaadt | niets |
| Gevoelig voor promobanners | ja (las "50% higher" als verbruik) | nee |
| Gevoelig voor taal/DOM-wijzigingen | ja | nee |
| Reset-tijd | geparste tekst ("Resets Tue 6:00 AM") | exacte tijdstempel |

Staat er al een claude.ai-tab open, dan wordt die **niet meer herladen**: de extensie vraagt
het content script via een bericht (`REFRESH_NOW`) om direct te meten. De gebruiker ziet niets
gebeuren. Alleen als er géén claude.ai-tab open is, wordt nog een tijdelijk achtergrondtabblad
gebruikt — en ook dat meet dan via de API.

**Vangnet behouden:** mislukt de API, dan valt de extensie terug op de oude methode (de pagina
uitlezen), inclusief de promobanner-bescherming uit v0.26.2.

**Rem:** claude.ai is een SPA, dus de URL verandert bij elke chatwissel. Automatische metingen
zijn daarom beperkt tot één per minuut; een expliciete refresh omzeilt die rem altijd.

**Reset-tijden exact:** nieuw veld `resetWeeklyAbsoluteTs` (naast het bestaande
`resetSessionAbsoluteTs`). `parseClaudeWeeklyTime()` en de weergavecode gebruiken de
tijdstempel wanneer die er is, i.p.v. dagnamen/AM-PM uit tekst te raden.

*Geverifieerd tegen de live pagina:* weekly 33% over ↔ pagina "67% used" (exact);
sessie 53% over ↔ pagina "48% used" (verschil = de minuut ertussen); juiste organisatie
gekozen (abonnement, niet de losse API-org).

### Bestanden
- `content.js` — `fetchClaudeUsageViaApi()`, `pickClaudeSubscriptionOrg()`, `claudeApi()`,
  `REFRESH_NOW`-luisteraar, throttle; `triggerScrape()` gebruikt de API als primair pad.
- `background.js` — `triggerScrapeFromBackground()`: berichten-pad voor Claude,
  tab-logica uitgetrokken naar `openScrapeTab()`.
- `app.js` — `triggerSyncNow()`: berichten-pad voor Claude; `openBackgroundScrapeTab()`
  (16s); `parseClaudeWeeklyTime()` + weergave gebruiken `resetWeeklyAbsoluteTs`.

---

## [0.26.3] — 2026-07-27

### Fix — "ik moet 2x verversen" + telefoon bleef oude data/versie tonen

Twee losse oorzaken gevonden en beide bewezen met een test.

**1. Service worker serveerde bij een update éérst de oude `index.html` (`sw.js`).**
De fetch-handler was cache-first (stale-while-revalidate) voor *alle* GET-requests,
inclusief het navigatie-request. Alle assets hebben een `?v=<versie>`-query — behalve
`index.html` zelf. Gevolg, deterministisch bij élke update:
1e load → oude `index.html` uit cache → die vraagt de oude `app.js?v=<oud>` op → oude
code draait; pas bij de 2e load zag je de nieuwe versie. Op een telefoon (die je zelden
echt afsluit) bleef de PWA daardoor lang op oude code hangen.

*Fix:* het app-shell-document (navigatie / `./` / `index.html`) gaat nu **network-first**
met `cache: 'no-cache'` (revalideren via ETag → goedkope 304), en de cache blijft
uitsluitend offline-fallback. Overige assets blijven cache-first — veilig, want hun URL
verandert per versie.

*Getest:* lokale server, echte navigatie onder een actieve service worker. `index.html`
gewijzigd → nieuwe inhoud verscheen bij de **eerste** reload (voorheen pas bij de tweede).

**2. Mobiel: de live-stream stierf bij screen-lock en werd nooit herstart (`app.js`).**
Zet de telefoon het scherm op slot of gaat de PWA naar de achtergrond, dan breekt het OS
de SSE-verbindingen af. `EventSource` herverbindt in theorie zelf, maar na een OS-suspend
is de socket vaak definitief dood — en `onerror` werd geslikt, dus niets merkte het.
Bovendien deed de `visibilitychange`-handler bij een PWA **niets** als er minder dan
2 minuten verstreken waren. Die rem stamde uit de tijd dat één lees-actie de volledige
255 KB-blob ophaalde; sinds v0.26.0 is dat enkele KB, dus de rem leverde alleen nog oude
data op.

*Fix:* nieuwe `restartPwaCloudStream()` bouwt bij terug-in-beeld de stream opnieuw op én
leest verse data in, met een anti-burst-drempel van 5s. De 2-minuten-rem is voor de PWA
weg (blijft staan voor de extensie, waar een refresh een tabblad-reload kost). Ook
toegevoegd: herstel bij het `online`-event (wifi-wissel / vliegtuigstand).

*Getest:* herstel-keten in de live pagina met gestubde afhankelijkheden — oude stream
gesloten, nieuwe opgebouwd, verse data ingelezen; anti-burst onderdrukt dubbele rebuilds.

### Bestanden
- `sw.js` — `isAppShellRequest()` + network-first-tak met offline-fallback.
- `app.js` — `restartPwaCloudStream()`; `visibilitychange` herzien; `online`-listener.

---

## [0.26.2] — 2026-07-23

### Fix — Weekly Limit las promotietekst i.p.v. het echte percentage

Claude.ai toont soms een promobanner tussen de "Weekly limits"-kop en de echte meter
(bv. "Your limits are temporarily boosted... Claude Code limit is 50% higher..."). De
scraper herkende een omvattende `<div>` die zowel "weekly limits" als die bannertekst
bevatte, greep daaruit het EERSTE percentage ("50%" uit "50% higher") en overschreef
daarmee het echte, correcte percentage — bevestigd live: dashboard toonde 50% terwijl
Claude.ai zelf "3% used" liet zien.

**Fix (twee lagen, structureel i.p.v. eenmalige patch zodat toekomstige promo-copy niet
opnieuw breekt):**
1. Kaarten met "boosted"/"tijdelijk"/"higher"/"hoger" worden nu uitgesloten van de
   weekly- en current-session-kandidatenlijst.
2. Nieuwe `extractUsagePercentMatch()` geeft voorrang aan een percentage dat direct
   naast "used"/"remaining"/"verbruikt"/"resterend"/"over"/"left" staat, i.p.v. het
   eerste kale percentage in de tekst.

### Bestanden
- `content.js` — `extractUsagePercentMatch()` toegevoegd; toegepast in
  `scrapeClaudeUsage()` voor zowel current-session- als weekly-parsing; promo-tekst
  uitgesloten uit beide kandidatenfilters.

---

## [0.26.1] — 2026-07-10

### Fix — verouderde/onjuiste Claude-percentages bij remote refresh

Na de UI-redesign van claude.ai (Settings/Usage draait nu als een zware SPA-modal
i.p.v. een lichte losse pagina) leverde een remote refresh-verzoek (telefoon of
"Refresh"-knop) soms een duidelijk verkeerd percentage op, bv. 50% terwijl de echte
waarde 18% was.

**Oorzaken en fix:**
- `background.js` opende bij een refresh-verzoek een onzichtbare achtergrondtab naar
  Claude's usage-pagina en sloot die na 8.5s. Achtergrondtabs worden door Chrome
  getroteld (timers/rendering vertraagd), en de zwaardere SPA had die tijd vaak niet
  genoeg om de echte usage-API-data op te halen. Timeout verhoogd naar 16s (en de
  bijbehorende foutmelding-check naar 20s).
- `content.js` stopte meteen met scannen zodra er één percentage gevonden werd — ook
  als dat een tussentijds/cached cijfer was vóór de echte API-data binnenkwam. Nieuwe
  `observeAndScrapeStable()` wacht nu tot de pagina ~900ms stabiel is (of max. 9s)
  voordat het laatst gemeten resultaat definitief verstuurd wordt.

### Bestanden
- `background.js` — `triggerScrapeFromBackground`: langere achtergrondtab-timeout.
- `content.js` — nieuwe `observeAndScrapeStable()`; `scrapeClaudeUsage()` buffert nu
  tussentijdse resultaten i.p.v. ze direct te versturen.

---

## [0.26.0] — 2026-06-13

### Fase 3 — Datamodel-split (meta/status/archive) + ETag conditional writes

De grootste fase uit het verbeterplan. Het cloud-document werd voorheen als één
versleutelde blob (~255 KB) bij élke wijziging volledig gestreamd naar de telefoon.
Dat is nu opgesplitst in losse Firebase-nodes onder `profiles/<binId>/`:

- **`meta`** — gedeeld: `dashboardConfig` + refresh-vlaggen. ETag-bewaakt (conditional
  writes met `if-match`, retry bij 412) zodat gelijktijdige schrijvers elkaar niet meer
  overschrijven. De refresh-claim is hierdoor atomair.
- **`status/<pid>`** — per profiel: `syncStatus`, `lastSeen`, `pcOnline`, `lastError`.
  Elk profiel schrijft alleen zijn eigen node → geen onderlinge clobbering.
- **`archive/<pid>`** — per profiel: `logs`/`threads` (de zware historie). Wordt **lui**
  geladen (alleen voor pace-overlays + de Analyze-tab), niet meer in de hot-stream.
- **`data`** — legacy slim-blob (zonder logs/threads) blijft geschreven zolang niet alle
  clients geüpgraded zijn, zodat niet-herladen extensies blijven werken.

**Resultaat:** de telefoon streamt nu alleen `meta` + `status` (enkele KB i.p.v. 255 KB
per update — ~98% minder mobiel dataverkeer) en blijft realtime via SSE.

### Backward-compatible migratie
Nieuwe clients lezen `meta`+`status` met automatische terugval op de oude `data`-blob,
zodat bestaande bins zonder migratiestap blijven werken; de eerste schrijfactie migreert
de bin naar het nieuwe model. npoint blijft het oude enkel-blob model gebruiken (de split
is Firebase-only). Logs worden bij het wegschrijven ingekort tot 90 dagen / max 2000 items.

### Getest
`node --check` op beide bestanden, 9 data-laag-tests tegen een wegwerp-Firebase-bin
(split write/read, geen cross-clobber, ETag-retry bij gelijktijdige writes, legacy-fallback)
en een browser-test die bevestigt dat de `if-match` conditional writes cross-origin werken.

---

## [0.25.3] — 2026-06-11

### Bugfix — ChatGPT "5 hour usage limit" niet herkend door scraper

Sorin's ChatGPT-pagina toont "5 hour usage limit" (met spatie), terwijl de scraper alleen "5h", "5-hour" en "5 uur" kende. De kaartfilter en `has5h`-check zijn uitgebreid met `"5 hour"`. Hierdoor verschijnt de 5h-balk nu ook op Engelstalige accounts.

---

## [0.25.2] — 2026-06-11

### Bugfix — ChatGPT datum/tijd parsing voor niet-NL accounts

- `parseDateResetTime`: ondersteunt nu US maand-eerst formaat `Jun 12, 2026 3:49 PM` naast het bestaande dag-eerst formaat `12 jun 2026`. AM/PM wordt correct naar 24h omgezet.
- `parseChatgpt5hTime`: AM/PM-suffix wordt nu meegenomen (`1:54 PM` → 13:54 i.p.v. 01:54).
- Inline weekparse in `renderDashboardProgress` vervangen door `parseDateResetTime` (dubbele logica weg).
- Hiermee wordt de ontbrekende weekbalk voor Engelstalige ChatGPT-accounts (zoals Sorin) opgelost.

---

## [0.25.1] — 2026-06-11

### Bugfix — Onboarding wizard opschoning

- Hardcoded "Sorin - ChatGPT" placeholder verwijderd uit het "Add account" veld — veld start nu leeg.
- "Open guide" link naar `ONBOARDING.md` verwijderd uit wizard (markdown-bestand rendert niet in PWA).
- `ONBOARDING.md` niet meer gepubliceerd naar GitHub Pages (hoort niet in productie).

---

## [0.25.0] - 2026-06-10

### Added - Phase 7 onboarding
- **Guided setup wizard** from the dashboard and Profiles & Connection sidebar.
- Wizard routes:
  - **Own dashboard**: creates a new sync dashboard through the existing provider layer.
  - **Join dashboard**: accepts an existing invite link from the wizard.
  - **Add account**: prepares an invite and next-step checklist for another person/account, such as `Sorin - ChatGPT`.
- **ONBOARDING.md** added with step-by-step instructions for starting, joining, and adding accounts.

### Changed
- Getting-started banner now has a direct **Setup guide** action.
- Profiles sidebar now has **Guided setup** next to **Add profile**.
- GitHub Pages workflow publishes `ONBOARDING.md` with the PWA.
- Service Worker cache and asset querystrings bumped to `0.25.0`.

---

## [0.22.4] — 2026-06-10

### UI — "+" blok-knop verplaatst naar het profiel-dropdown menu

De zwevende "+" knop boven de kaarten-grid is verwijderd. "Add / restore blocks" staat nu als menu-item in het profiel-switcher dropdown in de hoofdbalk — met badge als er verborgen blokken zijn. Het header-label toont bij meerdere profielen simpelweg "All profiles" zonder online-telling.

### Technisch
- `index.html`: `block-fab-wrapper` verwijderd; `#btn-psm-blocks` + `#block-fab-menu` toegevoegd in `#profile-switcher-menu`.
- `app.js`: `initBlockFab` bindt aan `#btn-psm-blocks` (geen document-click-sluiter nodig — zit al in dropdown). `updateProfileContextBar` — "online" count verwijderd uit label.
- `style.css`: `.block-fab-badge` aangepast voor inline gebruik; `.psm-block-menu` toegevoegd voor inline weergave in dropdown.

---

## [0.22.3] — 2026-06-10

### UI — Profielindicator verplaatst naar de hoofdbalk

De aparte profielindicator boven de kaarten (en de samengevoegde "FAB-row") zijn verwijderd. Het actieve profiel staat nu in de **hoofdbalk** als een subtiele dropdown-knop: statusstip + naam + chevron. Klikken opent een lijst van alle profielen (met online-status) plus een "Manage profiles" knop die het zijpaneel opent. Zo neemt profielcontext geen extra ruimte boven de kaarten meer in.

### Technisch
- `index.html`: `#btn-profiles-sidebar` en `#profile-context-bar` verwijderd; `#header-profile-switcher` met `#btn-profile-switcher` toegevoegd in de header.
- `style.css`: `.header-profile-switcher`, `.profile-switcher-btn`, `.ps-status-dot`, `.ps-chevron`, `.profile-switcher-menu`, `.psm-*`-klassen toegevoegd.
- `app.js`: `updateProfileContextBar()` herschreven naar header-button updater; `initHeaderProfileSwitcher()`, `renderPsmProfileList()` en `openProfilesSidebar()` toegevoegd; `initProfilesSidebar()` vereenvoudigd (geen trigger-knop meer nodig); `initHeaderProfileSwitcher()` aangeroepen vanuit init.

---

## [0.22.2] — 2026-06-10

### UI — Profielindicator en "+" knop samengevoegd op één regel

De "All profiles"-indicator en de "+" blok-knop staan nu op dezelfde regel boven de kaarten-grid: context links, actieknop rechts. Geen twee aparte regels meer.

---

## [0.22.1] — 2026-06-10

### Bugfix / verbetering — Hidden-balk weg, profielindicator toegevoegd

- **"Hidden:"-balk verwijderd:** de restore-chips die boven de multi-profiel kaarten stonden zijn verplaatst naar het "+" FAB-menu (badge toont het aantal). Het "+" menu doorzoekt nu ook alle cloud-profielen op verborgen blokken, niet alleen het actief geselecteerde profiel. Bij meerdere profielen met hetzelfde blok verborgen toont de naam de profielnaam als prefix (`Personal · Claude Pro`).
- **Profielindicator:** bij 2+ profielen verschijnt een subtiele balk boven de kaarten. In de "All profiles"-weergave: `● All profiles · N profiles, X online`. Bij een specifiek profiel: statusstip + profielnaam + "this device" indicator + online-status. Bij één profiel blijft de balk verborgen.

### Technisch
- `index.html`: `#profile-context-bar` toegevoegd boven de FAB-wrapper.
- `style.css`: `.profile-context-bar` + `.pcb-*` klassen.
- `app.js`: `renderMultiProfileCards` — restore-balk verwijderd, roept `renderBlockFabMenu()` aan. `renderBlockFabMenu` — scant alle profielen voor verborgen blokken. `updateProfileContextBar()` — nieuwe functie, aangeroepen vanuit `renderProfileBar`.

---

## [0.22.0] — 2026-06-10

### Nieuw — UI-herindeling: profielen-zijpaneel + "+" blok-menu (Fase 6)

- **Profielen-zijpaneel:** de profielenbalk verdwijnt uit het hoofdscherm. Een nieuw uitklapbaar zijpaneel (rechterzijde) bevat de profielenlijst met status-dots, de "Add profile"-knop en het invite-paneel. Het tandwiel-icoon in de header (nu een gebruikers-icoon met badge) opent het paneel; klikken op de overlay of de sluitknop sluit het. De badge toont het aantal online profielen (lastSeen < 10 min).
- **Header opgeschoond:** de environment-indicator ("Extension"/"PWA") en de deploy-sync-indicator ("PWA Check") zijn verplaatst naar de voettekst van het zijpaneel. De header bevat nu uitsluitend: logo, sync-status, navigatietabs, refresh-knop en het profiel-dropdownmenu.
- **"+" blok-menu:** de aparte "Add a usage block"-knop en de restore-chips-balk zijn samengevoegd tot één kleine "+"-knop rechts boven de kaarten-grid. Klikken opent een dropdown-menu met twee secties: "Add a block" (alle providers met hun status) en "Restore hidden" (verborgen blokken met data). De badge op de knop toont het aantal verborgen blokken.

### Technisch
- `index.html`: sidebar HTML toegevoegd; profile-bar, add-profile-panel, static-restore-bar en add-block-row verplaatst/vervangen; hamburger-knop + block-fab-wrapper toegevoegd.
- `style.css`: nieuwe klassen `.profiles-sidebar`, `.sidebar-overlay`, `.sidebar-hamburger-btn`, `.sidebar-badge`, `.block-fab-wrapper`, `.block-fab-btn`, `.block-fab-menu`, `.block-fab-badge`, `.fab-menu-section-title`.
- `app.js`: `initProfilesSidebar()`, `initBlockFab()`, `renderBlockFabMenu()` toegevoegd; `renderStaticRestoreBar()` delegeert naar `renderBlockFabMenu()`; `renderProfileBar()` werkt sidebar-badge bij.

---

## [0.21.1] — 2026-06-10

### Bugfix — Reset-timer en "Tab sync" correct gemaakt bij de bron

**Bug A — Reset-timer klopte niet (echte fix):**
`v0.20.1` paste een client-side elapsed-correctie toe als workaround. De werkelijke oorzaak: `resetSession` is een relatieve string ("Resets in 52 min") die stale wordt zodra hij gesynchroniseerd is. De echte fix: `content.js` berekent nu direct bij het scrapen `resetSessionAbsoluteTs = Date.now() + totalMs` en stuurt deze absolute eindtijd mee in het sync-payload. `app.js` gebruikt `resetSessionAbsoluteTs` wanneer beschikbaar (`Math.max(0, resetSessionAbsoluteTs - Date.now())`). De elapsed-correctie blijft als fallback voor data zonder absolute ts. De timer klopt nu exact op elk apparaat, ongeacht hoe lang de data al gesynchroniseerd is.

**Bug B — "Tab sync" toonde heartbeat-tijdstip:**
In "All profiles" en op de telefoon versprong "Tab sync: 1m ago" elke 2–3 minuten zonder dat er nieuwe gebruiksdata was. Oorzaak: `buildSnapshotCard` gebruikte `profile.lastSeen` (de heartbeat-timestamp, geschreven door `background.js` elke ~5 min). Via Firebase SSE triggerde elke heartbeat-write een UI-rerender met een vers uitziend maar misleidend tijdstip. Fix: "Tab sync" toont nu `sync.lastSynced` (het tijdstip van de laatste daadwerkelijke scrape). `profile.lastSeen` wordt alleen nog gebruikt voor de online-statusdot (groen/geel/rood).

### Technisch
- `content.js`: `scrapeClaudeUsage` berekent `resetSessionAbsoluteTs` uit de gescrapede "Resets in X h Y min"-tekst en stuurt dit als `number` mee in `SYNC_FROM_TAB`.
- `app.js`: `parseClaudeSessionTime(resetSession, windowMs, elapsedMs, resetSessionAbsoluteTs)` — 4e parameter, gebruikt absolute ts als primair pad.
- `app.js`: `buildSnapshotCard` — `lastSynced` variabele uit `sync.lastSynced`; HTML-template aangepast.

---

## [0.21.0] — 2026-06-10

### Nieuw — Abonnement-labels, account-detectie (Fase 5)

- **Aangepaste labels per kaart:** elke provider-kaart heeft nu een ✎-knop waarmee je een eigen label kunt instellen (bijv. "Kevin — bedrijf" of "Rob Privé"). Het label vervangt de Chrome-profielnaam als weergegeven titel. Labels worden opgeslagen in de gedeelde `dashboardConfig.labels` en zijn dus zichtbaar op alle apparaten (telefoon, andere profielen).
- **Account-detectie (claude.ai + chatgpt.com):** de scraper probeert bij elke sync het ingelogde e-mailadres of de accountnaam te detecteren in de navigatiebalk. Als dit lukt, wordt het getoond als grijze subtitel onder het label op de kaart. Dit maakt het direct duidelijk welk abonnement achter een kaart zit — ook als meerdere profielen dezelfde provider gebruiken (bijv. 3× ChatGPT van Kevin).
- **`dashboardConfig.labels`:** nieuw veld in de gedeelde config, naast `blocks` en `providersOff`. Wordt meegeschreven bij elke config-update en gesynchroniseerd via Firebase/npoint.

### Technisch
- `app.js`: `getBlockLabel(pid, provider)` / `setBlockLabel(pid, provider, label)` helpers.
- `app.js`: `normalizeDashboardConfig` + `ensureDashboardConfig` + `persistDashboardConfig` uitgebreid met `labels`.
- `app.js`: `buildSnapshotCard` toont `customLabel || profile.label`, `sync.account` als subtitle, ✎-knop met inline edit (Enter = opslaan, Escape = annuleren, blur = opslaan).
- `content.js`: `detectClaudeAccount()` + `detectChatGPTAccount()` — probe meerdere CSS-selectors + e-mail-regex fallback op nav/header. Stuurt `account` mee in `SYNC_FROM_TAB` als aanwezig.

## [0.20.1] — 2026-06-10

### Bugfix — "Resets in" timer liep stale na scrape

**Symptoom:** de "Resets in X min"-waarde klopte niet in de "All profiles"-weergave en op de telefoon. Na een handmatige update sprong de tijd met 30+ minuten, omdat de timer de verstreken tijd na het scrapen niet aftrok.

**Oorzaak:** `resetSession` (bijv. "52 min") werd opgeslagen als relatieve string op het moment van scrapen. Bij weergave werd de verstreken tijd niet gecorrigeerd. In "All profiles" pakt de aggregator het profiel met de laagste pctRemaining — dat kan een ander profiel zijn dan het zojuist gescrapete — waardoor de stale waarde extra afweek.

**Fix:** `parseClaudeSessionTime` krijgt een `elapsedMs`-parameter. Beide aanroepplaatsen (`renderDashboardProgress` en `computeProviderPace` in de snapshot-cards) geven nu `Date.now() - sync.lastSynced` door. De timer wordt altijd gecorrigeerd voor de verstreken tijd, ongeacht wanneer de data werd gescraped.

- Geen datamodel-wijziging; geen impact op de scraping-pipeline of andere fase-plannen.

## [0.20.0] — 2026-06-10

### Verbeterd — Firebase realtime streaming (Fase 2)

- **Firebase SSE-streaming voor de PWA:** de telefoon luistert nu via een `EventSource`-verbinding (Server-Sent Events) naar wijzigingen in de Firebase bin. Data verschijnt < 1 s na een schrijf op de PC, i.p.v. maximaal 25 s wachten op de volgende poll. De 25 s-interval is vervangen door een backup-poll van 5 minuten (vangt netwerk-onderbrekingen op als de stream even hapert).
- **Firebase SSE-streaming voor het extensie-dashboard:** bij het openen van het dashboard wordt eenmalig een SSE-stream gestart. De 60 s-poll voor `loadCloudProfilesForDesktop` blijft actief als backup (ook voor npoint-gebruikers).
- **npoint-gebruikers ongewijzigd:** npoint biedt geen streaming; daar blijft de 25 s-poll (PWA) en 60 s-poll (extensie) behouden.
- **`processRawCloudDoc` helper:** de decryptie + state-update + UI-render-logica is gedeeld tussen poll- en stream-paden. Minder code, één bron van waarheid.

### Technisch
- `app.js`: `startFirebaseStreaming(config, onDoc)` — `EventSource` op Firebase RTDB; herverbindt automatisch.
- `app.js`: `processRawCloudDoc(data, syncClient, isManual)` — gedeelde verwerker voor PWA-clouddata.
- `app.js`: `applyDesktopCloudDoc(doc)` — gedeelde state+UI-update voor de desktopprofielenlaad.
- Module-vars: `_firebaseStreamPWA`, `_firebaseStreamDesktop`, `_desktopStreamAttempted`.

## [0.19.0] — 2026-06-10

### Verbeterd — betrouwbaarheid & transparantie (Fase 1)

- **Heartbeat:** `background.js` schrijft elke ~5 minuten `lastSeen` naar de cloud-bin, ook als er niets gescraped wordt. De PWA ziet nu of de PC actief is, ongeacht of er recente scrape-data is.
- **Gekleurde online-statusdots per profiel:** profieltabs en snapshot-cards tonen nu een vierkleurige statusdot (🟢 < 2 min, geel-groen < 10 min, 🟡 < 30 min, 🔴 ouder) i.p.v. een binaire grijs/kleur-indicator.
- **Persistente refresh-statusbalk:** bij een remote-refresh toont het dashboard nu een balk met stapsgewijze voortgang: "Requesting…" → "PC received…" → "Scraping…" → "Done!" (of een duidelijke foutmelding als de PC niet reageert). De balk verdwijnt niet bij het eerste toast-bericht.
- **Throttle 90 s → 30 s:** de PC-achtergrondalarm checkt het refresh-verzoek nu elke 30 seconden (i.p.v. 90 s), waardoor de reactietijd na een telefoon-refresh bijna 3× korter is.
- **Slow-poll fallback na 90 s:** als de PC niet reageert in 90 s schakelt de telefoon over op een trage poll (elke 15 s, max 5 pogingen) met zichtbare status "PC not responding yet — retrying slowly…" i.p.v. stil stoppen.
- **Refresh-claim:** als de PC een verzoek oppakt schrijft hij `refreshClaimedBy` naar de bin; de PWA toont "PC is scraping…" zodra dit verschijnt.
- **Scrape-foutmelding:** als een nieuw tab voor scrapen geopend werd en na 15 s geen data ontving, schrijft `background.js` een leesbare fout naar het profiel in de bin (`lastError`). De fout is zichtbaar als rode melding op de snapshot-card.
- **Heartbeat wist `lastError`:** zodra de PC succesvol een heartbeat schrijft, wordt een vorige fout automatisch gewist.

### Technisch
- `background.js`: `maybeWriteHeartbeat`, `writeLastError`, `triggerScrapeFromBackground` accepteert nu `config/profileId/profileLabel` voor fout-schrijven; `handleTabSync` slaat `lt_sync_done_<provider>` op.
- `app.js`: `profileOnlineStatus(lastSeen)`, `setRefreshStatus(step)`, rework `startFastPollingForRemoteSync` (slow-poll + claim-detectie + `processPollResult` helper).

## [0.18.0] — 2026-06-02

### Opgelost — KRITIEK (data-verlies)
- **De dashboard-side cloud-upload sloeg de hele bin plat zonder `profiles{}`.** `app.js pushUserDataToCloud()` overschreef bij elke dashboard-save (zichtbaarheid togglen, settings, log-edits) de gedeelde bin en wiste daarmee de andere profielen tot hún extensie opnieuw pushte. Dit was de hoofdoorzaak van de wisselvallige sync. Nu **read-modify-write** (net als `background.js`): alleen het eigen `profiles[pid]`-slice wordt bijgewerkt; andere profielen én de gedeelde config blijven behouden.

### Gewijzigd — dashboard-configuratie synct nu over profielen
- **Blok toevoegen/verbergen en de globale "Visible Blocks" worden nu gedeeld via de cloud-bin** (`dashboardConfig`), niet langer apparaat-lokaal in `localStorage`. Voeg je op je Personal-profiel een blok toe of verberg je er één, dan zie je dat ook op je werkprofiel (en op de telefoon). Convergentie ≤60s (de extensie herleest de bin elke minuut) en direct bij handmatige refresh.
  - Datamodel: `dashboardConfig = { providersOff:{}, blocks:{ "<pid>|<provider>": "hidden"|"added" } }` in de versleutelde payload.
  - Schrijven gebeurt via read-modify-write (`persistDashboardConfig`) zodat `profiles{}` nooit gewist wordt; werkt vanuit extensie én PWA.
  - Bestaande lokale verberg-/toevoeg-voorkeuren worden eenmalig gemigreerd naar de gedeelde config.

### Technisch
- Nieuwe helpers: `isBlockHidden/isBlockAdded/isProviderOff`, `addBlockToView/removeBlockFromView/clearBlockOverride`, `setProviderOff`, `persistDashboardConfig`, `getSyncConfigForWrite`, `normalizeDashboardConfig`, `migrateLocalConfigOnce`.
- Geverifieerd via lokale preview met gestubde sync-provider: config-schrijf behoudt alle profielen; een tweede apparaat dat de bin leest toont de toegevoegde/verborgen blokken; extensie-push wist andere profielen niet meer.

## [0.17.1] — 2026-06-02

### Opgelost
- **"Add a usage block" → Gemini liet geen blok verschijnen.** Gemini (en elke provider zonder usage-pagina) heeft geen scrape-data bij het openen, dus de auto-zichtbaarheid hield het blok verborgen. Een expliciet toegevoegd blok wordt nu direct getoond (ook leeg, bv. Gemini op 100% "Counter mode"), los van data — opgeslagen als `lt_local_shown` in `localStorage`. De ✕-verwijderknop wist die markering weer.

## [0.17.0] — 2026-06-02

### Gewijzigd
- **Maandelijkse limiet hoort nu bij ChatGPT (groen)**: het losse paarse "Codex"-blok is verwijderd. De ChatGPT-card toont wélke limieten dat account heeft — 5h + Weekly bij betaald/Business, of Maandelijks bij gratis/Personal. Alles in ChatGPT-groen. (Data wordt intern nog als `syncStatus.codex` opgeslagen, maar visueel onder ChatGPT getoond.)
- **Duidelijke ✕-knop** om een blok van je dashboard te verwijderen — nu zowel op de statische cards als de profiel-cards (was een oogje).

### Toegevoegd
- **"Add a usage block"-knop** boven de grid: kies een provider → opent zijn inlog/usage-pagina (en heft eventuele verberging op). Zodra de pagina is geladen verschijnt het blok automatisch.

### Opgelost
- Foutmelding `Unchecked runtime.lastError: Tabs cannot be edited right now (user may be dragging a tab)` weggewerkt door `runtime.lastError` netjes uit te lezen in alle `chrome.tabs.*` callbacks van `triggerSyncNow`.

## [0.16.0] — 2026-06-02

### Gewijzigd — slimmere zichtbaarheid (logischere werkwijze)
- **Blokken verschijnen automatisch op basis van data**: een provider-card toont alleen als dat profiel er daadwerkelijk data voor heeft (= ingelogd / usage-pagina geopend). Een vers Chrome-profiel start dus met alleen de blokken waar je op bent ingelogd; open je `chatgpt.com analytics` of de Codex-pagina, dan komt dat blok erbij. Geen Gemini-blok meer als je Gemini niet gebruikt.
- **Verberg-knop (oogje) ook in de enkel-profiel weergave**: elke statische card heeft nu een verberg-knopje naast de badge. Verborgen blokken verschijnen als herstel-chip boven de grid.
- **Per-profiel verbergen werkt consistent door**: een blok dat je voor een specifiek profiel verbergt, blijft ook weg in "All profiles" (en komt niet vanzelf terug).
- "All profiles" toont nog steeds alle accounts van alle profielen.

### Technisch
- `hasProviderData()` bepaalt auto-zichtbaarheid; `getCurrentProfileContext()` levert het juiste profiel voor de statische weergave; `isBlockVisible()` is nu puur de globale Settings-toggle; per-profiel verbergen via `localStorage` (`lt_local_hidden`).

## [0.15.1] — 2026-06-01

### Opgelost / verbeterd
- **Volledige pace-balken terug in de losse cards**: elke profiel-abonnement-card toont nu dezelfde gedetailleerde balken als de statische cards — Remaining Capacity + Remaining Time, resettijden ("Resets in 4h 12m" / "in 6d 17u" / maanddatum) en de Veilig/Let op/Gevaar-status. Niet langer alleen een ring met percentages.
- **Providerkleuren behouden** per blok: Claude oranje, ChatGPT groen, Gemini blauw, Codex paars — zowel ring als capaciteitsbalk.
- Nieuwe reken-helpers (`parseClaudeSessionTime`, `parseClaudeWeeklyTime`, `parseChatgpt5hTime`, `parseDateResetTime`, `computeProviderPace`) berekenen tijd-percentages per snapshot zonder de bestaande statische render-engine te raken.

## [0.15.0] — 2026-06-01

### Toegevoegd
- **Card per profiel-abonnement (gecombineerde weergave)**: in "All profiles" toont het dashboard nu één losse card per (profiel × abonnement) in plaats van de RD/P-chips. Voorbeeld: Claude (Rob-Personal), ChatGPT (Rob-Personal), Codex (Rob-Personal), Claude (Rob-DCS)… Elke card heeft eigen ring, percentages en "last seen".
- **Per-profiel verbergen (lokaal)**: eye-slash knop op elke card verbergt dat blok in jouw eigen weergave. Verborgen blokken verschijnen als herstel-chips bovenaan de grid. Opgeslagen in `localStorage` (niet gesynchroniseerd).
- Klik op een profiel-tab → terug naar de rijke statische cards, gefilterd op dat profiel.

### Gewijzigd
- RD/P profiel-chips verwijderd (vervangen door losse cards).

## [0.14.0] — 2026-06-01

### Toegevoegd
- **Zichtbaarheid per blok**: nieuw "Visible Blocks" paneel in Settings. Vink providers aan/uit (bv. Gemini verbergen). Geldt globaal voor het hele dashboard, inclusief de gecombineerde weergave. Direct opgeslagen bij wijzigen.
- **Codex maandlimiet als eigen blok**: nieuwe scraper voor `chatgpt.com/codex/cloud/settings/analytics` (maandelijkse gebruikslimiet). Aparte Codex-card met ring, capaciteitsbalk en resetdatum. Opgeslagen als `syncStatus.codex`.
- `normalizeUserSettings()` zorgt dat oudere profielen automatisch de nieuwe velden (`visibleBlocks`) krijgen.

### Technisch
- `isBlockVisible(provider, profileId)` ondersteunt al globale + per-profiel logica (per-profiel overrides volgen in de card-split).

## [0.13.3] — 2026-06-01

### Toegevoegd
- **Profiel verwijderen**: ✕-knop op profiel-tabs (behalve het eigen apparaat). Verwijdert het profiel uit de gedeelde Firebase-doc; het Chrome-profiel zelf blijft werken.

### Gewijzigd
- `~/.claude/settings.json`: `remoteControlAtStartup` ingeschakeld.

## [0.13.2] — 2026-06-01

### Opgelost / verbeterd
- **`saveDashboardProfileName` herschreven**: directe opslag via `DB.set` i.p.v. fragiele koppeling via een verborgen settings-input. Hernoemt ook `lt_current_user` en `lt_users` zodat alles synchroon loopt.
- **Mobile client laadtijd**: kaarten tonen "Loading…" spinner tijdens Firebase fetch; automatische retry na 2s voor trage verbindingen.
- **Extension auto-login**: roept direct `loadCloudProfilesForDesktop()` aan zodat de profiel-balk meteen alle profielen toont na eerste opening.
- **Invite overlay**: naam-veld leeg bij openen (placeholder "e.g. Rob – Personal") zodat gebruiker bewust een naam kiest. Accept-knop blokkeert als naam leeg is.
- **PWA_INVITE_HOST**: open-source commentaar toegevoegd in `background.js`.

## [0.13.1] — 2026-06-01

### Toegevoegd
- Getting started banner, lege-staat helpers op kaarten, "Add profile" knop label.

## [0.13.0] — 2026-06-01

### Gewijzigd
- Auto-login in extensiemodus, geen login-scherm meer. `saveProfileLabel` hernoemt ook `lt_current_user`.

---

## [0.12.8] — 2026-06-01

### Toegevoegd
- **Extensie-detectie vanuit invite install-assistent**: de GitHub Pages PWA mag nu veilig de vaste Usage Dashboard extensie-ID pingen via `externally_connectable`.
- Als de extensie in hetzelfde Chrome-profiel aanwezig is, toont de invite install-assistent een gerichte melding: extensie gevonden, reloaden via `chrome://extensions`, daarna invite opnieuw openen.

### Veiligheid
- Alleen `https://dcs-rob.github.io/*` mag de extensie pingen.
- De extensie geeft alleen `status` en `version` terug; geen sync-config, keys of dashboarddata.

### Gewijzigd
- Service Worker cache en asset querystrings gebumpt naar `0.12.8`.

---

## [0.12.7] — 2026-06-01

### Gewijzigd
- Invite/install flow verduidelijkt dat een unpacked Chrome-extensie **per Chrome-profiel** handmatig herladen moet worden via `chrome://extensions`.
- Accept-overlay toont nu een hint: als je na accept alsnog op login komt, reload de Usage Dashboard extensie in dat Chrome-profiel en open de invite opnieuw.
- Service Worker cache en asset querystrings gebumpt naar `0.12.7`.

---

## [0.12.6] — 2026-06-01

### Opgelost
- **Invite accept vroeg alsnog om login in een nieuw Chrome-profiel**: extensie-opslag is per Chrome-profiel gescheiden, dus bestaande dashboard-credentials uit een ander profiel bestaan daar niet.
- Bij acceptatie van een invite maakt `background.js` nu automatisch een lokale dashboardgebruiker aan met de gekozen profielnaam, zet `lt_current_user`, bewaart de sync-config en opent daarna direct het extensie-dashboard.

### Gewijzigd
- Service Worker cache en asset querystrings gebumpt naar `0.12.6`.

---

## [0.12.5] — 2026-06-01

### Toegevoegd
- **Dashboard environment badge** in de header:
  - `Extension`: deze Chrome-profielinstantie kan scrapen en data bijdragen.
  - `PWA`: mobiele/webweergave die synced data kan lezen, maar zonder extensie niet kan scrapen.
- Tooltiptekst toegevoegd zodat het verschil tussen dashboard-omgeving en PWA-versie-sync duidelijker is.

### Gewijzigd
- Service Worker cache en asset querystrings gebumpt naar `0.12.5`.

---

## [0.12.4] — 2026-06-01

### Gewijzigd
- Deploy-sync indicator hernoemd naar duidelijkere PWA/mobile labels:
  - `PWA Synced`
  - `PWA Behind`
  - `PWA Unknown`
- Tooltiptekst verduidelijkt dat deze indicator de mobiele/PWA versie op GitHub Pages vergelijkt met de actieve dashboardversie.
- Service Worker cache en asset querystrings gebumpt naar `0.12.4`.

---

## [0.12.3] — 2026-06-01

### Opgelost
- **Invite zonder extensie viel terug naar read-only dashboard** wanneer er nog een oude `lt_sync_client_config` in de browser stond van een eerdere mobiele pairing-test.
- Bij `join=1` zonder extensie wist de PWA nu de oude mobile-client config en bewaart hij de invite tijdelijk in `sessionStorage`, zodat een service-worker reload de install-assistent blijft tonen.
- De auth/login en mobile-pairing controls worden verborgen tijdens de invite install-assistent, zodat de gebruiker niet per ongeluk alsnog de read-only flow gebruikt.

### Gewijzigd
- Service Worker cache en asset querystrings gebumpt naar `0.12.3`.

---

## [0.12.2] — 2026-06-01

### Toegevoegd
- **Deploy-sync indicator in de dashboard-header**: klein statuslampje vergelijkt de actieve app-versie met de live GitHub Pages `app.js`.
- Statussen:
  - `Pages Live`: GitHub Pages draait dezelfde versie als de geopende app.
  - `Pages Behind`: lokale/extension code is nieuwer dan GitHub Pages; push `main`, wacht op de Pages workflow en refresh.
  - `Deploy Unknown`: status kon niet worden gecontroleerd; controleer GitHub Actions of netwerktoegang.

### Gewijzigd
- Service Worker cache en asset querystrings gebumpt naar `0.12.2`.

---

## [0.12.1] — 2026-06-01

### Toegevoegd
- **Install-assistent voor invite-links zonder extensie**: de PWA toont nu twee routes in plaats van alleen tekst:
  - extensie staat al in een ander Chrome-profiel → `chrome://extensions` kopiëren en dezelfde unpacked folder laden;
  - nieuwe gebruiker → project-ZIP vanaf GitHub downloaden en als unpacked extension laden.
- Knop om de originele invite-link te kopiëren, zodat de gebruiker die na het laden van de extensie opnieuw kan openen.

### Gewijzigd
- Service Worker cache en asset querystrings gebumpt naar `0.12.1`.

---

## [0.12.0] — 2026-06-01

### Toegevoegd
- **Invite-flow voor extra Chrome-profielen**: het Add Profile-paneel maakt nu een link met `join=1&from=...`, plus knoppen om de invite te kopiëren, via WhatsApp te delen of in een ander Chrome-profiel te openen.
- **Extensie-intercept voor invite-links**: `background.js` herkent GitHub Pages invite-links, injecteert een accept-overlay met `chrome.scripting.executeScript` in de default isolated world, en slaat bij acceptatie `lt_sync_config`, `lt_profile_label` en `lt_profile_id` op.
- **PWA fallback-melding**: als iemand zonder extensie op een `join=1` link komt, wordt er geen read-only mobile pairing gestart. De login/auth-view toont nu duidelijk dat de Chrome-extensie nodig is en verwijst naar `https://github.com/DCS-Rob/usage-dashboard`.

### Gewijzigd
- Manifest-permissies uitgebreid met `scripting`, `notifications` en host-permissie voor `https://dcs-rob.github.io/*`.
- Service Worker cache en asset querystrings gebumpt naar `0.12.0`.

---

## [0.9.0] — 2026-06-01

### Toegevoegd
- **Firebase Realtime Database als sync-provider** — snellere, betrouwbaardere sync naast npoint.io. Firebase gebruikt de REST API (geen SDK), volledig compatibel met MV3 CSP en GitHub Pages PWA.
- `SYNC_PROVIDERS.firebase` in `app.js` en `background.js`: `createBin` genereert een uniek `fb-<id>` profiel-pad, `read`/`write` gebruiken `PUT`/`GET` op `profiles/<profileId>.json`.
- `FIREBASE_DB_URL` constante in beide bestanden: `https://usage-dashboard-98f1d-default-rtdb.europe-west1.firebasedatabase.app`
- Firebase host toegevoegd aan `manifest.json` `host_permissions`.
- Provider-selector in Instellingen → Mobiele Synchronisatie: "Firebase · faster realtime sync" nu selecteerbaar (was uitgeschakeld).
- Firebase project `usage-dashboard-98f1d` (Spark free tier, `europe-west1`) aangemaakt met security rules per `profiles/$profileId`.

### Ongewijzigd
- npoint blijft de standaard voor bestaande koppelingen (volledig backward-compatible).
- XOR-encryptie en pairing-flow zijn identiek — alleen de transportlaag verandert per provider.

---

## [0.8.0-beta.1] — 2026-05-29

### Toegevoegd
- Beta voor veiligere mobiele koppeling: pairing keys worden nu met `crypto.getRandomValues()` als 256-bit `LT2-...` secret gegenereerd.
- Nieuwe mobiele koppel-links gebruiken een URL-fragment (`#v=2&key=...&bin=...`) zodat de secret niet als querystring naar de PWA-host wordt gestuurd.
- QR-codes worden lokaal gegenereerd via `lib/qrcode.min.js`; de volledige koppel-URL wordt niet meer naar een externe QR-provider gestuurd.
- Nieuwe beta-koppelingen schrijven AES-GCM data (`secureData`) plus een legacy fallback (`data`) naar npoint.io, zodat rollback naar 0.7.0 dezelfde bin nog kan lezen.

### Behouden
- Bestaande 0.7.x-koppelingen zonder `cryptoVersion` blijven werken via de legacy XOR-flow.
- De remote refresh-flow blijft hetzelfde; deze beta wijzigt nog geen polling/WebSocket-architectuur.

---

## [0.8.0] — 2026-05-29

### Gewijzigd
- **Volledige UI naar het Engels** zodat het hele team ermee kan werken. Alle zichtbare teksten in `index.html` en alle dynamische strings in `app.js` (toasts, meldingen, statuslabels, log-weergave, datums via `en-GB`) zijn vertaald. Manifest-omschrijvingen (extensie + PWA) ook in het Engels.
- `background.js` log-notitie ("Synced status correction") en log-timestamps op `en-GB`.

### Behouden / later
- De scraper (`content.js`) blijft **meertalig matchen** (EN + NL woorden van de Claude/ChatGPT-pagina's) — bewust niet vertaald, anders breekt het uitlezen voor niet-Engelse accounts.
- Code-comments blijven Nederlands (dev-only, niet zichtbaar voor gebruikers).
- **NL/EN-taalschakelaar (i18n)** staat als toekomstige feature in `ROADMAP.md`.

---

## [0.7.5] — 2026-05-29

### Opgelost / verbeterd
- **Stabielere sync**: tijdelijke haperingen van de npoint-relay gaven "sync mislukt — geen gecodeerde data gevonden" en "Afstands-trigger mislukt". De provider (`read`/`write`/`createBin`) probeert een mislukt verzoek nu stil tot 3× (700ms ertussen) vóór het een fout toont.
- **Guard tegen dubbel-triggeren**: de knoppen "Ververs" en "Sync" doen hetzelfde (`loadCloudUserData` + `requestRemoteRefresh`). Snel achter elkaar klikken vuurde een burst van ~6 verzoeken af waardoor de gratis bin er één liet vallen. Een `remoteRefreshInFlight`-vlag negeert nu extra triggers tot de lopende klaar is (en reset netjes na afloop).
- End-to-end getest: dubbele trigger wordt correct genegeerd, `refreshRequested` wordt betrouwbaar weggeschreven, vlag blijft niet hangen.

---

## [0.7.4] — 2026-05-29

### Toegevoegd
- **Sync-provider abstractielaag** (`SYNC_PROVIDERS`) in `app.js` én `background.js`: alle cloud-operaties (`createBin`/`read`/`write`) lopen nu via één provider-interface, zodat er later een snellere backend (Firebase) náást npoint kan komen zonder de sync-logica te herschrijven.
- `provider`-veld in de sync-config + in de koppel-URL (`&provider=`), met npoint als veilige standaard. Bestaande koppelingen zonder dit veld vallen automatisch terug op npoint (volledig backward-compatible).
- Verbindings-selector in Instellingen → Mobiele Synchronisatie: "Standaard (npoint)" actief, "Firebase (sneller)" alvast zichtbaar maar uitgeschakeld tot die is ingericht.

### Ongewijzigd gedrag
- npoint blijft de standaard en enige actieve route — de sync werkt exact zoals in 0.7.3, alleen nu achter de provider-laag. End-to-end getest (koppelcode genereren + telefoon-client uitlezen).

---

## [0.7.3] — 2026-05-29

### Opgelost
- **Mobiel "sync mislukt" / "Afstands-trigger mislukt"**: in 0.7.2 was het `CryptoSync`-object in `app.js` teruggezet naar XOR, maar de client-side sync-functies **riepen nog de verwijderde beta-methods aan** (`getPayload`, `decryptPayload`, `buildCloudDocument`) → `is not a function`-crash bij elke sync en remote-trigger.
- `app.js` volledig teruggezet naar de stabiele staat (commit 40ddf0f): oude XOR-sync-flow, `?key=&bin=` koppel-URL, qrserver-QR — mét behoud van de GitHub Pages host-configuratie.
- `app.js` en `background.js` komen nu uit dezelfde schone lijn → gegarandeerd consistente encryptie.
- `node --check` geslaagd op `app.js`, `background.js` en `content.js`.
- Versie-bump forceert opnieuw een verse Service Worker-cache op telefoons (de kapotte 0.7.2 was al gedeployed onder zijn eigen cachenaam).

---

## [0.7.2] — 2026-05-29

### Opgelost
- **Mobiel "sync mislukt"**: de 0.8.0-beta.1 secure-pairing-code was in 0.7.1 maar deels teruggedraaid (alleen `app.js`/`manifest.json`/`index.html`). `background.js` en `sw.js` bevatten nog de beta AES-GCM-encryptie → PC schreef versleuteld in v2-formaat terwijl de telefoon alleen XOR kon lezen.
- `background.js` volledig teruggezet naar de stabiele XOR-`CryptoSync` (consistent met `app.js`)
- `lib/qrcode.min.js` verwijderd + referentie uit `sw.js` ASSETS gehaald
- Versie-bump forceert een verse Service Worker-cache op gekoppelde telefoons (oude beta-`app.js` werd anders vastgehouden onder dezelfde cachenaam)

---

## [0.7.1] — 2026-05-29

### Opgelost
- `Uncaught Error: Extension context invalidated` in `content.js` na het herladen van de extensie terwijl een ChatGPT/Claude/Gemini-tab al open was
- Alle `chrome.runtime.sendMessage`-aanroepen vervangen door `safeSendMessage()` — slokt invalidatie-fouten stil op
- Alle `setInterval`-calls vervangen door `trackedInterval()` — slaat interval-IDs op en stopt ze automatisch zodra de extensie-context ongeldig wordt
- `logSync` beveiligd: `chrome.storage`-aanroepen worden overgeslagen als de context al weg is

---

## [0.7.0] — 2026-05-29

### Toegevoegd
- **Publieke mobiele hosting via GitHub Pages** — de PWA wordt nu automatisch gepubliceerd op `https://dcs-rob.github.io/usage-dashboard/` zodat anderen hun telefoon kunnen koppelen zónder Tailscale. Data blijft E2E-versleuteld in npoint.io, dus publieke hosting is veilig (zonder pairingKey valt er niets te lezen).
- **Configureerbare PWA-host** in Instellingen → Mobiele Synchronisatie. Default = publieke GitHub Pages; je eigen Tailscale-host kan als privé-alternatief worden ingevuld (opgeslagen onder `lt_pwa_host`).
- GitHub Actions workflow `.github/workflows/pages.yml` die alleen de PWA-bestanden (geen extensie-manifest/background/content) naar Pages deployt.

### Opgelost
- `manifest.webmanifest` verwees naar `assets/Usage Dashboard-logo.svg` (spatie + hoofdletters) → 404 op case-sensitive hosts zoals GitHub Pages. Gecorrigeerd naar `assets/usage-dashboard-logo.svg`.
- Expliciete `"scope": "./"` toegevoegd aan de webmanifest voor correcte PWA-scope onder een subpad-URL.

---

## [0.6.6] — 2026-05-26

### Opgelost
- Claude Pro wekelijkse resettimer toonde foute uren: Nederlandse eenheid "u" (uur) werd niet herkend door de tijdparser — de uren-component werd volledig overgeslagen, waardoor de balk te weinig tijd toonde
- `getNextWeeklyResetMs` zocht alleen de eerste 3 tekens van de dagnaam → "dinsdag" werd "din" (niet in kaart), viel toevallig goed op de standaard-waarde dinsdag maar zou fout gaan voor andere dagen
- Ontbrekende ondersteuning voor "tomorrow at HH:MM" / "morgen om HH:MM" format bij reset op volgende dag
- Ontbrekende ondersteuning voor "today at HH:MM" / "vandaag om HH:MM" format bij reset vandaag
- Nederlandse prefix "Herstelt over" / "Herstelt in" werd niet gestript bij relatief tijdformaat
- Tijdparser uitgebreid met NL-formaten: d/dag/dagen voor dagen, u/uur/uren voor uren

---

## [0.6.5] — 2026-05-26

### Opgelost
- Codex/ChatGPT tab bleef in een oneindige reload-lus: `autoSelectPersonalTab()` veranderde de URL-hash → content script detecteerde URL-wijziging → `window.location.reload()` → hash-change → reload → herhaling
- `window.location.reload()` volledig verwijderd uit de URL-change handler in `content.js` — bij een URL-wijziging naar een analytics-pagina wordt nu gewoon `triggerScrape()` aangeroepen; de MutationObserver handelt dynamisch laden af

---

## [0.6.4] — 2026-05-26

### Opgelost
- ChatGPT/Codex tab werd meerdere keren achter elkaar herladen door twee onafhankelijke pollers (background alarm + dashboard interval 15s)
- Dashboard-poller (`initRemoteRefreshListener`, `checkForRemoteRefreshRequest`, `resetRemoteRefreshRequestFlag`) verwijderd uit `app.js` — background alarm is de enige poller
- Throttle in `background.js` opgeslagen in `chrome.storage.local` (90s cooldown) zodat het SW-restarts overleeft
- MV3 CSP: `onclick` op Reports/Help knoppen verplaatst naar `app.js` event listeners
- MV3 CSP: `onfocus`/`onblur` op koppel-URL input verplaatst naar `app.js` event listeners
- Chart.js lokaal gebundeld als `lib/chart.min.js` (CDN geblokkeerd door MV3 CSP)
- `broadcastStateUpdate` gebruikt nu `.catch()` voor async MV3 Promise-fouten

---

## [0.6.3] — 2026-05-25

### Verwijderd
- Alle Netlify-referenties verwijderd (paneel, deploy-knop, `checkNetlifySync()`, `NETLIFY_URL`)
- Netlify als PWA-host optie verwijderd uit de mobiele synchronisatie-instellingen
- `netlify.toml` verwijderd

### Verbeterd
- PWA host-selector vereenvoudigd: agents-controller is nu de vaste en enige host
- Versiebeheer gestroomlijnd via `bump-version.ps1` en GitHub Releases + tags

---

## [0.6.2] — 2026-05-24

### Toegevoegd
- "Onthoud mij op dit apparaat" checkbox op het inlogscherm (auto-login)
- Vaste extensie-ID via `manifest.json` key-veld (RSA 2048)
- PWA gehost op agents-controller via Tailscale HTTPS (poort 9000)
- Host-selector in Mobiele Synchronisatie: Lokaal (agents-controller) of Netlify
- Netlify Status paneel met deploy-knop en kredietwaarschuwing
- Auto-update timer op agents-controller (haalt elke 5 min updates van GitHub)

### Opgelost
- Claude Pro wekelijkse timerbalk toonde grijs/0% (regex fix voor "Resets in" prefix)
- Bitwarden autofill werkt niet op nieuwe extensie-ID (workaround via "Onthoud mij")
- Remote refresh werkt nu zonder open dashboard-tabblad
- Build-info strip zichtbaar op zowel PC als telefoon

---

## [0.6.1] — 2026-05-23

### Toegevoegd
- Remote refresh: telefoon kan PC-scrapers op afstand activeren via npoint.io
- Fast-poll detectie op basis van `lastSynced` timestamp (immuun voor caching)
- Baseline-vergelijking voorkomt vroeg klaar melden bij stale cloud-data

### Opgelost
- PC tab-switching tijdens sync onderbroken dashboard-weergave
- Telefoon UI werd niet bijgewerkt na remote refresh

---

## [0.6.0] — 2026-05-22

### Toegevoegd
- Mobiele Synchronisatie (PWA) met npoint.io cloud JSON-bin
- End-to-end XOR-encryptie voor sync-data
- QR-code koppellink voor eenvoudige installatie op telefoon
- Cookie-opslag als back-up voor iOS Safari localStorage purges
- Exponential backoff retry bij mislukte cloud-sync

---

## [0.5.x] — eerder

- Initiële Chrome extensie met scraper voor Claude Pro en ChatGPT Business
- Gemini handmatige teller
- Analytics-grafiek (Chart.js)
- Parallelle voortgangsbalken (Pace-indicator)
- Wekelijkse limiet weergave voor Claude Pro
