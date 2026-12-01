import { parseQuickAdd } from './parser'

// sobota 28. 11. 2026, 10:00
const NOW = new Date(2026, 10, 28, 10, 0)
const ymd = (d?: Date) => d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : undefined

test('zítra v 9', () => {
  const r = parseQuickAdd('Zavolat účetní zítra v 9', NOW)
  expect(r.title).toBe('Zavolat účetní')
  expect(ymd(r.due)).toBe('2026-11-29')
  expect(r.hasTime).toBe(true)
  expect(r.due!.getHours()).toBe(9)
})

test('datum, priorita, štítek', () => {
  const r = parseQuickAdd('Faktura Enesa do 5. 12. !3 #fakturace', NOW)
  expect(r.title).toBe('Faktura Enesa')
  expect(ymd(r.due)).toBe('2026-12-5')
  expect(r.priority).toBe(3)
  expect(r.tags).toEqual(['fakturace'])
  expect(r.hasTime).toBe(false)
})

test('den v týdnu s časem', () => {
  const r = parseQuickAdd('Porada v pondělí v 8:30', NOW)
  expect(r.title).toBe('Porada')
  expect(ymd(r.due)).toBe('2026-11-30')
  expect(r.due!.getMinutes()).toBe(30)
})

test('ve středu, příští týden, minulé datum', () => {
  expect(ymd(parseQuickAdd('Kontrolní den ve středu', NOW).due)).toBe('2026-12-2')
  expect(ymd(parseQuickAdd('Objednat dárky příští týden', NOW).due)).toBe('2026-11-30')
  expect(ymd(parseQuickAdd('Výročí 3.1.', NOW).due)).toBe('2027-1-3')
})

test('bez termínu nechá text beze změny', () => {
  const r = parseQuickAdd('Koupit mléko', NOW)
  expect(r.title).toBe('Koupit mléko')
  expect(r.due).toBeUndefined()
})

test('slova uvnitř jiných slov se neberou', () => {
  const r = parseQuickAdd('Dnesní zápis z porady', NOW)
  expect(r.due).toBeUndefined()
  expect(r.title).toBe('Dnesní zápis z porady')
})

test('na dnešek, do zítřka, předložka zmizí z názvu', () => {
  const a = parseQuickAdd('ještě pokus o úkol na dnešek', NOW)
  expect(a.title).toBe('ještě pokus o úkol')
  expect(ymd(a.due)).toBe('2026-11-28')
  const b = parseQuickAdd('Poslat nabídku do zítřka', NOW)
  expect(b.title).toBe('Poslat nabídku')
  expect(ymd(b.due)).toBe('2026-11-29')
  expect(parseQuickAdd('Uklidit na dnes', NOW).title).toBe('Uklidit')
  expect(ymd(parseQuickAdd('Faktury do pátku', NOW).due)).toBe('2026-12-4')
  expect(ymd(parseQuickAdd('Zavolat na pondělí', NOW).due)).toBe('2026-11-30')
})

test('části dne, za X dní, konec měsíce, hodiny', () => {
  const a = parseQuickAdd('Zavolat mámě zítra večer', NOW)
  expect(a.title).toBe('Zavolat mámě')
  expect(a.due!.getHours()).toBe(18)
  expect(ymd(parseQuickAdd('Vrátit nářadí za 3 dny', NOW).due)).toBe('2026-12-1')
  expect(ymd(parseQuickAdd('Vyúčtování do konce měsíce', NOW).due)).toBe('2026-11-30')
  const h = parseQuickAdd('Porada zítra na 10h', NOW)
  expect(h.title).toBe('Porada'); expect(h.due!.getHours()).toBe(10)
  // čísla v textu nejsou čas
  const c = parseQuickAdd('Připravit podklady na 3 stavby', NOW)
  expect(c.due).toBeUndefined(); expect(c.title).toBe('Připravit podklady na 3 stavby')
})
