# Proef van v2 in het tailnet

- `server.mjs`: geeft de app-bestanden uit deze checkout en vijf leesvragen aan usage-api door. Luistert alleen op `127.0.0.1:8790`.
- `proef.js`: wordt alleen door de dienst toegevoegd. Blokkeert elke schrijfactie buiten de dienst, bewaart instellingen in de browser en zet inloggen uit.
- Toegang: `tailscale serve` geeft https en meldt wie er vraagt; alleen de logins in `~/.config/usage-v2/config.json` komen binnen.
- Het token blijft op de server.

## Aanzetten (pas na akkoord)

```bash
git clone <repo> ~/usage-v2 && cd ~/usage-v2 && git switch <tak>
v2/install.sh <tailscale-login>
tailscale serve --bg --https=8444 http://127.0.0.1:8790
```

Bijwerken: `git pull && systemctl --user restart usage-v2`. Uit: `tailscale serve --https=8444 off && systemctl --user disable --now usage-v2`.

Nooit `tailscale funnel` op deze poort. Een ander programma op dezelfde server kan de naam in de kop zelf invullen; wie daar mag draaien, kan het token ook al lezen of valt buiten deze proef.
Na de proef vervalt deze map; de app zelf staat in de gewone bestanden.
