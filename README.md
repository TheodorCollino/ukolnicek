# Úkolníček

Osobní aplikace na úkoly pro Mac, iPhone a iPad (webová aplikace v Safari).

- Režimy **Vše**, **Osobní** a **Pracovní**.
- Rychlé přidání úkolu textem nebo hlasem, česky rozpozná termín („zítra v 9“, „ve středu“, „do 5. 12.“), prioritu (`!3`) a štítky (`#stavba`).
- Úkoly a seznamy jsou ve Firebase (projekt `ukolnicek-b8157`, Firestore ve Frankfurtu, tarif Spark), přihlášení přes Google. Každý úkol je samostatný záznam v `users/<uid>/tasks`, seznamy v `users/<uid>/lists`; pravidla databáze pustí ke každé části jen přihlášeného majitele. Firestore drží kopii v zařízení, takže aplikace funguje i offline a změny odešle po připojení.
- Složka `Ukolnicek` na Google Drive dál slouží k výměně s MATRIXem a dalšími aplikacemi (soubory níže). Starý `ukolnicek-data.json` se při prvním přihlášení do Firebase načte a dál se už nepřepisuje.
- Úkoly od jiných aplikací, Clauda nebo Gemini se načítají ze souborů `ukoly-<zdroj>.json` ve stejné složce; odškrtnuté úkoly se zapisují do `hotovo-<zdroj>.json`. MATRIX nahrává `ukoly-vdl-kd.json` a `ukoly-work-zakazky.json` každé 2 hodiny jako novou kopii; platí nejnovější, starší kopie Úkolníček přesune do koše.
- **Opakované úkoly** jako v TickTicku: denně, každý pracovní den, týdně ve vybrané dny, měsíčně (dne X., n-tý den v týdnu, poslední den), ročně, vlastní interval, konec opakování, počítání od termínu nebo od dokončení. V rychlém zadání: „denně“, „každé pondělí a čtvrtek“, „každého 15.“, „každé 2 týdny“, „ročně“. Pravidlo je uložené jako RRULE (stejně jako v TickTicku). Po dokončení zůstane hotový úkol a vznikne nový s dalším termínem; id nového výskytu je `<řada>@<datum>`, takže ho dvě zařízení nezaloží dvakrát. Odškrtnutí v Google Tasks funguje stejně.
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

## Firebase

Nastavení klienta je v `FIREBASE_CONFIG` v `src/config.ts` (údaje nejsou tajné). Přihlášení používá token z okna Googlu, které už aplikace má kvůli Google Drive (klient z `GOOGLE_CLIENT_ID` je ve Firebase povolený jako „safelisted client ID“); když to nevyjde, další klik otevře přihlašovací okno Firebase. Pravidla databáze:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```
