# Úkolníček

Osobní aplikace na úkoly pro Mac, iPhone a iPad (webová aplikace v Safari).

- Režimy **Vše**, **Osobní** a **Pracovní**.
- Rychlé přidání úkolu textem nebo hlasem, česky rozpozná termín („zítra v 9“, „ve středu“, „do 5. 12.“), prioritu (`!3`) a štítky (`#stavba`).
- Úkoly a seznamy jsou ve Firebase (projekt `ukolnicek-b8157`, Firestore ve Frankfurtu, tarif Spark), přihlášení přes Google. Každý úkol je samostatný záznam v `users/<uid>/tasks`, seznamy v `users/<uid>/lists`; pravidla databáze pustí ke každé části jen přihlášeného majitele. Firestore drží kopii v zařízení, takže aplikace funguje i offline a změny odešle po připojení.
- Složka `Ukolnicek` na Google Drive dál slouží k výměně s MATRIXem a dalšími aplikacemi (soubory níže). Starý `ukolnicek-data.json` se při prvním přihlášení do Firebase načte a dál se už nepřepisuje.
- Úkoly od jiných aplikací, Clauda nebo Gemini se načítají ze souborů `ukoly-<zdroj>.json` ve stejné složce; odškrtnuté úkoly se zapisují do `hotovo-<zdroj>.json`. MATRIX nahrává `ukoly-vdl-kd.json` a `ukoly-work-zakazky.json` každé 2 hodiny jako novou kopii; platí nejnovější, starší kopie Úkolníček přesune do koše.
- **Opakované úkoly** jako v TickTicku: denně, každý pracovní den, týdně ve vybrané dny, měsíčně (dne X., n-tý den v týdnu, poslední den), ročně, vlastní interval, konec opakování, počítání od termínu nebo od dokončení. V rychlém zadání: „denně“, „každé pondělí a čtvrtek“, „každého 15.“, „každé 2 týdny“, „ročně“. Pravidlo je uložené jako RRULE (stejně jako v TickTicku). Po dokončení zůstane hotový úkol a vznikne nový s dalším termínem; id nového výskytu je `<řada>@<datum>`, takže ho dvě zařízení nezaloží dvakrát. Odškrtnutí v Google Tasks funguje stejně.
- Import zálohy z TickTicku (CSV).

## Výměna s Asistentem

- `ukolnicek-stav.json`: nedokončené úkoly pro čtení (`id`, `nazev`, `popis`, `termin`, `priorita`, `seznam`, `rezim`, `stitky`, `opakovani`, `odkaz`, `podukoly`). Úkolníček ho zapisuje při synchronizaci, jen když je přihlášený do Firebase a má čerstvá data.
- `ukolnicek-kontakty.json`: kontakty z Googlu pro záložku Kontakty v Asistentovi (`jmeno`, `maily`, `telefony`, `firma`, `role`). Zapisuje se jen po připojení v Nastavení, nejvýš jednou za 6 hodin. V Google Cloud musí být zapnuté People API; aplikace žádá jen o čtení (`contacts.readonly`).
- `odskrtnuto-<zdroj>-<cokoli>.json`: `{"aplikace":"asistent","verze_formatu":1,"hotovo":[{"id":"…","hotovo_v":"2026-12-31T10:00:00Z"}]}`. Úkolníček úkoly dokončí (opakovaný úkol dostane další termín) a soubor přesune do koše. Úkol změněný po čase `hotovo_v` nechá otevřený; úkol, který zatím nezná, zkouší 30 dní.
- `zmeny-<zdroj>-<cokoli>.json`: `{"aplikace":"asistent","verze_formatu":1,"zmeny":[{"id":"…","zmeneno":"2027-01-01T10:00:00Z","termin":"2027-02-01","priorita":2,"poznamka":"…"}]}`. Vynechané pole se nemění, `termin: null` termín zruší, poznámka se připíše na začátek. Dál lze uvést `nazev`, `popis` (nahradí celou poznámku), `seznam_id`, `rezim` (`osobni`, `pracovni`, `oboje`), `pravidlo` (RRULE, `null` opakování zruší), `opakovat_od` (`terminu`, `dokonceni`), `podukoly` (`[{"id","nazev","hotovo","smazat"}]`, neznámé `id` založí nový) a `smazat: true`. Vedle `zmeny` může soubor mít `nove` (nové úkoly se stejnými poli a `stitky`) a `nove_seznamy` (`[{"id","nazev","rezim"}]`). Že to Úkolníček umí, hlásí ve stavu jako `zmeny_uroven: 2`. Stav má i `seznamy` a `hotove` (dokončené za 30 dní), poznámky jsou v `ukolnicek-poznamky.json`. Jinak platí totéž co pro odškrtnutí.
- Otevřený Úkolníček (i okno na pozadí) se na nové soubory od Asistenta ptá Disku každých 10 sekund a hned je převezme. Zavřený je převezme po otevření.
- Když výměna neběží (vypršelé přihlášení ke Googlu nebo chyba Disku), ukáže to Úkolníček nahoře nad úkoly i s tlačítkem.
- `…/ukolnicek/#ukol=<id>` otevře konkrétní úkol (id v adrese zakódované přes `encodeURIComponent`).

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

Úkol k zakázce může poslat i jiný zdroj (např. Claude z ručně psaných poznámek z reMarkablu): stačí `zakazka_id` a/nebo `zakazka_nazev`. Když už seznam té zakázky existuje (podle id zakázky, jinak podle názvu bez ohledu na diakritiku a velikost písmen), úkol jde do něj a nevznikne duplicitní seznam.

## Poznámky a formát `poznamky-<zdroj>.json` (verze 1)

Sekce **Poznámky** (v menu pod Kalendářem) ukazuje přepisy ručně psaných poznámek z reMarkable (přes Obsidian, čistí je Claude) a vlastní poznámky. Text je v Markdownu (nadpisy, odrážky, `- [ ]` zaškrtávátka, **tučně**, `==zvýraznění==`, citace, odkazy; vlastnosti Obsidianu nahoře se skryjí). Archivované poznámky jsou ve sbalitelné sekci Archiv. Hledání prohledává i poznámky. Poznámky se mezi zařízeními synchronizují přes Firebase (`users/<uid>/notes`).

Claude poznámky zapisuje do složky `Ukolnicek` na Google Drive jako soubory `poznamky-<zdroj>….json`, např. `poznamky-claude-2026-12-04.json` (konektor umí soubory jen zakládat, proto jeden soubor na večer). Oprava = nový soubor se stejným `id` a novějším `zmeneno`. Poznámku upravenou v Úkolníčku novější soubor nepřepíše (smazání ve zdroji ale platí). Úkolníček soubory jen čte.

```json
{
  "aplikace": "claude",
  "verze_formatu": 1,
  "vygenerovano": "2026-12-04T22:00:00+01:00",
  "poznamky": [
    {
      "id": "remarkable-2026-12-04-kd-tesco",
      "nazev": "Kontrolní den Tesco Praha 9",
      "datum": "2026-12-04",
      "text": "## Postup prací\n- betonáž stropu hotová\n- [ ] objednat jeřáb",
      "zdroj": "reMarkable",
      "rezim": "osobni | pracovni | oboje",
      "stitky": ["kd", "tesco"],
      "odkaz": "obsidian://open?vault=…&file=…",
      "ukoly": ["id úkolu z ukoly-claude-*.json"],
      "prilohy": [{ "soubor": "remarkable-kd-tesco-2026-12-04-s1.png", "drive_id": "nepovinné id souboru", "nazev": "Strana 1" }],
      "stav": "aktivni | archiv | smazano",
      "zmeneno": "2026-12-04T22:00:00+01:00"
    }
  ]
}
```

`prilohy` jsou původní stránky z reMarkablu (kresby, rukopis): každá stránka je samostatný soubor PNG/JPEG (nebo PDF) ve složce `Ukolnicek`, odkázaný názvem (`soubor`) nebo id (`drive_id`). V detailu poznámky se zobrazí nahoře jako „Původní stránka“; aplikace je stahuje přes Google Drive. `text` je pak nepovinný. Když na stránku přibude rukopis, nový soubor s novým názvem a poznámka se stejným `id` a novějším `zmeneno` obrázek vymění (i u poznámky upravené v Úkolníčku). Novější text u upravené poznámky aplikace nabídne k převzetí.

`ukoly` je nepovinné: id úkolů, které Claude z poznámky vytáhl do `ukoly-*.json`; v detailu poznámky se zobrazí jako „Úkoly z poznámky“ a jdou rovnou odškrtnout.

## Vývoj

```sh
npm install
npm run dev      # vývojový server
npm test         # testy
npm run build    # sestavení do dist/
```

Google OAuth klient (typ Webová aplikace) se nastavuje v `src/config.ts`.

Google dává prohlížeči přístup jen na hodinu. Úkolníček si ho pamatuje v zařízení a po vypršení ho obnoví potichu ve skrytém rámu (`src/googleauth.ts`, `public/google.html`); okno Googlu se otevře jen po kliknutí a s předvyplněným účtem. Kde to potichu nejde (Safari, iPhone, iPad), ukáže se tlačítko „Obnovit propojení“. V Google Cloud je k tomu potřeba:

- u OAuth klienta v „Authorized redirect URIs“ adresa `https://theodorcollino.github.io/ukolnicek/google.html`,
- v „Audience“ stav „In production“ (v režimu Testing souhlas po 7 dnech vyprší).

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
