# Proef van v2 in het tailnet

- `server.mjs`: geeft de app-bestanden uit deze checkout en vijf leesvragen aan usage-api door, en de groepen uit zijn eigen config. Geen netwerkpoort, alleen een socket in `/run/user/<uid>/usage-v2/` (map 0700).
- `slot.js`: staat vóór `app.js`. Weigert elke schrijfactie naar een ander adres en elke cookie.
- `proef.js`: staat achter `app.js`. Bewaart instellingen in de browser en zet verwijderen uit. Inloggen staat uit zolang de instelling hieronder niet aan staat.
- `wizard.js` en `wizard.css`: eerst installeren, dan koppelen, dan de telefoon. Alleen op een toestel zonder koppeling; herkent pc, Android en iPhone/iPad.
- `manifest.webmanifest` en `icoon/`: eigen naam ("Usage Dashboard 2", kort "Usage 2") en eigen icoon. `server.mjs` zet ze in de pagina; `index.html`, `assets/` en het manifest van de oude app blijven gelijk.
- Het token blijft op de server.

## Wie komt erin

`tailscale serve` geeft https en zet zelf login, herkomst en gevraagde naam (`X-Forwarded-Host`; `Host` is bij een socket altijd `localhost`). Binnen komt alleen een login uit `~/.config/usage-v2/config.json`, op de eigen hostnaam, vanaf een ander apparaat.
Een andere gebruiker op de server (zoals `lxdg-coder`) kan niet bij de socket, en een vraag vanaf de server zelf via Tailscale wordt geweigerd.

Wat overblijft: root en de gebruiker van de dienst op de server (die kunnen het token al lezen), en elk programma op een ander apparaat met een toegelaten login.

## Aanzetten (pas na akkoord)

Kijk eerst met `tailscale status` onder welke login de pc en de telefoon vallen.

```bash
git clone <repo> ~/usage-v2 && cd ~/usage-v2 && git switch <tak>
v2/install.sh <tailscale-login>
tailscale serve --bg --https=8444 unix:/run/user/$(id -u)/usage-v2/http.sock
```

De gebruiker van de dienst moet operator van Tailscale zijn, anders met `sudo`. Bijwerken: `git pull && systemctl --user restart usage-v2`. Nooit `tailscale funnel` op deze poort.

## Inloggen aanzetten

Zet `"inloggen": true` in `~/.config/usage-v2/config.json` en herstart de dienst. Alleen precies `true` telt; standaard staat het uit.
Inloggen loopt via dezelfde route als in de oude app: één versleuteld bericht (`meta.inlogVraag`) op het bestaande Firebase-adres. Met de instelling aan laat het slot (`slot.js`) alleen dat bericht door. Het ontsleutelt zelf wat er stond en wat er komt: precies één nieuw bericht, dat met de inlogsleutel van het toestel opengaat als start, code of stop, en verder niets anders. Bij twijfel gaat er niets uit.

## Groepen

Alleen weergave: wie v2 opent, kan nog steeds alles zien. In `~/.config/usage-v2/config.json`, dezelfde vorm als `toegang.json`; herstart daarna de dienst. Nooit echte namen of ids in deze repo.

```json
"groepen": [
  { "id": "een", "naam": "Groep Een", "accounts": ["anna-claude"] },
  { "id": "twee", "naam": "Groep Twee", "accounts": ["anna-claude", "bram-chatgpt"] }
],
"accounts": [
  { "id": "anna-claude", "profiel": "<id Chrome-profiel>", "dienst": "claude", "usage": "<account in usage-api>" },
  { "id": "bram-chatgpt", "profiel": "<id Chrome-profiel>", "dienst": "chatgpt", "tegel": "meter-<account>", "usage": "<account in usage-api>" }
]
```

`usage` is nodig voor trend en verbruik per model, `tegel` alleen bij een meter met een eigen tegel. Bij minder dan twee groepen is er geen keuze. Een fout in deze lijsten staat in het log; de dienst draait dan zonder groepen. `install.sh` laat deze instellingen staan.

## Uitnodigen aanzetten

Zet `"uitnodigen": true` in `~/.config/usage-v2/config.json` en herstart de dienst; alleen precies `true` telt. Doe dit tegelijk met het uitnodigen op de server. Aan: "New here? / Paste invite" staat bovenaan het beginscherm. Uit of niet ingevuld: dat blok is er niet en elke `#join`-link, ook een code voor een eigen toestel, geeft "Invites are not available yet".

## Wie mag koppelen

Zonder toegang per persoon geeft de koppelcode toegang tot alles wat de app toont, met de inlogsleutel erin ook tot inloggen. "Pair a phone" is dan alleen voor eigen apparaten en uitnodigen is onzichtbaar.

Biedt de server toegang per persoon aan (`meta.toegang`, zie `agent-api/README.md`), dan vervalt die code en staat in Settings "People & devices". Een uitnodiging is een link met een eenmalige code; het toestel ruilt die voor een persoonlijke sleutel (`lib/toegang.js`, `lib/leden.js`). Het slot laat dan alleen versleutelde berichten naar het eigen adres of naar dat van de code door. De cijfers, groepen en historie van de gedeelde `/api` gebruikt zo'n toestel niet: daar staat iedereen in. Wie de proef kan openen, kan `/api` zelf nog wel opvragen; nodig dus geen anderen uit op de proef zelf.

## Weghalen

```bash
tailscale serve --https=8444 off
systemctl --user disable --now usage-v2
rm ~/.config/systemd/user/usage-v2.service && systemctl --user daemon-reload
rm ~/.config/usage-v2/config.json && rmdir ~/.config/usage-v2
rm -rf ~/usage-v2
```

Controle: `tailscale serve status` noemt 8444 niet meer en `systemctl --user status usage-v2` kent de dienst niet.
Op elk apparaat dat v2 opende: in de browser de sitegegevens van het v2-adres wissen; daar staan de koppeling en de eigen instellingen.
Daarna vervalt de map `v2/` in de repo; de app zelf staat in de gewone bestanden.
