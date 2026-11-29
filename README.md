# Úkolníček

Osobní aplikace na úkoly pro Mac, iPhone a iPad (webová aplikace v Safari).

- Režimy **Vše**, **Osobní** a **Pracovní**.
- Rychlé přidání úkolu textem nebo hlasem, česky rozpozná termín („zítra v 9“, „ve středu“, „do 5. 12.“), prioritu (`!3`) a štítky (`#stavba`).
- Data se synchronizují přes složku `Ukolnicek` na Google Drive.
- Úkoly od jiných aplikací, Clauda nebo Gemini se načítají ze souborů `ukoly-<zdroj>.json` ve stejné složce; odškrtnuté úkoly se zapisují do `hotovo-<zdroj>.json`. MATRIX nahrává `ukoly-vdl-kd.json` a `ukoly-work-zakazky.json` každé 2 hodiny jako novou kopii; platí nejnovější, starší kopie Úkolníček přesune do koše.
- Import zálohy z TickTicku (CSV).

## Formát `ukoly-<zdroj>.json` (verze 1)

```json
{
  "aplikace": "work-zakazky",
  "verze_formatu": 1,
  "vygenerovano": "2026-11-28T10:00:00+01:00",
  "ukoly": [
    {
      "id": "trvale-id", "zakazka_id": "z27", "zakazka_nazev": "Tesco Praha 9",
      "typ": "kontrolni_den | workflow | jiny", "nazev": "Text úkolu", "popis": "",
      "termin": "2026-12-02", "priorita": 2, "stav": "otevreno | hotovo | smazano",
      "zodpovida": "Já", "odkaz": "https://…", "zmeneno": "2026-11-28T10:00:00+01:00"
    }
  ]
}
```

## Vývoj

```sh
npm install
npm run dev      # vývojový server
npm test         # testy
npm run build    # sestavení do dist/
```

Google OAuth klient (typ Webová aplikace) se nastavuje v `src/config.ts`.

## Google Tasks (Gemini) a Outlook.com

V Nastavení jdou připojit Google Tasks (sem zapisuje i Gemini) a Microsoft To Do (Outlook.com).
Seznamy ze služeb se objeví jako vlastní skupiny, výchozí režim Osobní (dá se změnit u seznamu).
Synchronizace je obousměrná: název, poznámka, termín (jen datum), hotovo a u To Do důležitost.
Outlook potřebuje registraci aplikace u Microsoftu (osobní účty, SPA redirect na adresu aplikace);
ID klienta se vloží do `MS_CLIENT_ID` v `src/config.ts`.
