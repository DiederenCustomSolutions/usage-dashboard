# Proef van v2 in het tailnet

- `server.mjs`: geeft de app-bestanden uit deze checkout en vijf leesvragen aan usage-api door. Geen netwerkpoort, alleen een socket in `/run/user/<uid>/usage-v2/` (map 0700).
- `slot.js`: staat vóór `app.js`. Weigert elke schrijfactie naar een ander adres en elke cookie.
- `proef.js`: staat achter `app.js`. Bewaart instellingen in de browser en zet verwijderen uit. Inloggen staat uit zolang de instelling hieronder niet aan staat.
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
Inloggen loopt via dezelfde route als in de oude app: één versleuteld bericht (`meta.inlogVraag`) op het bestaande Firebase-adres. Met de instelling aan laat v2 alleen dat bericht door, en verder niets.

## Wie mag koppelen

De koppelcode geeft toegang tot alles wat de app toont, en met de inlogsleutel erin ook tot inloggen. Daarom is "Pair a phone" alleen voor eigen apparaten en is er geen knop om iemand anders uit te nodigen. Het openen van een uitnodiging zit klaar in `lib/welkom.js` (`uitnodigingRuil`), maar doet niets tot de server een eenmalige code per persoon kan inwisselen.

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
