import { expect, test } from 'vitest'
import { buildContactsFile, contactsDue, contactsError, mapContacts } from './contacts'

test('převod kontaktů z People API', () => {
  const l = mapContacts([
    { names: [{ displayName: 'Žofie Zkušební' }], emailAddresses: [{ value: 'z@example.cz' }, { value: 'z@example.cz' }], phoneNumbers: [{ value: '+420 600 000 001' }], organizations: [{ name: 'Firma s.r.o.', title: 'stavbyvedoucí' }] },
    { names: [{ displayName: 'Bez spojení' }] },
    { emailAddresses: [{ value: 'jen@mail.cz' }] },
  ])
  expect(l).toEqual([
    { jmeno: 'jen@mail.cz', maily: ['jen@mail.cz'], telefony: [] },
    { jmeno: 'Žofie Zkušební', maily: ['z@example.cz'], telefony: ['+420 600 000 001'], firma: 'Firma s.r.o.', role: 'stavbyvedoucí' },
  ])
  expect(JSON.parse(buildContactsFile(l, '2027-01-01T00:00:00Z'))).toMatchObject({ verze_formatu: 1, vygenerovano: '2027-01-01T00:00:00Z', kontakty: l })
})

test('kontakty se čtou po 6 hodinách, po chybě za půl hodiny', () => {
  const h = 3600e3
  expect(contactsDue(null)).toBe(true)
  expect(contactsDue({ at: 0, ok: true }, 5 * h)).toBe(false)
  expect(contactsDue({ at: 0, ok: true }, 7 * h)).toBe(true)
  expect(contactsDue({ at: 0, ok: false }, h)).toBe(true)
})

test('chyby Googlu česky', () => {
  expect(contactsError(new Error('Kontakty Google: 403 {"reason":"SERVICE_DISABLED"}'))).toContain('People API')
  expect(contactsError(new Error('403 ACCESS_TOKEN_SCOPE_INSUFFICIENT'))).toContain('povolení')
  expect(contactsError(new Error('500'))).toBe('500')
})
