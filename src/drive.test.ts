import { contentHash, doneFileKey } from './drive'

test('soubor hotovo-* se liší jen časem vygenerování = stejný otisk', () => {
  const a = JSON.stringify({ aplikace: 'x', verze_formatu: 1, vygenerovano: '2026-11-30T01:00:00Z', hotovo: [{ id: 't-1' }] }, null, 2)
  const b = a.replace('01:00', '02:00')
  expect(doneFileKey(a)).toBe(doneFileKey(b))
  expect(doneFileKey(a)).not.toBe(doneFileKey(a.replace('t-1', 't-2')))
  expect(contentHash('abc')).not.toBe(contentHash('abd'))
})
