import { describe, expect, it } from 'vitest'
import { silentUrl, usable } from './googleauth'

const D = 'https://www.googleapis.com/auth/drive', T = 'https://www.googleapis.com/auth/tasks'
const tok = (p = {}) => ({ value: 'x', exp: 1_000_000, scope: D, asked: D, ...p })

describe('uložený přístup ke Googlu', () => {
  it('platí do vypršení a jen pro stejná práva', () => {
    expect(usable(tok(), D, 0)).toBe(true)
    expect(usable(tok(), D, 950_000)).toBe(false)
    expect(usable(tok(), `${D} ${T}`, 0)).toBe(false)
    expect(usable(null, D, 0)).toBe(false)
  })
  it('drive.readonly nenahradí drive', () => {
    expect(usable(tok({ scope: D + '.readonly', asked: '' }), D, 0)).toBe(false)
  })
  it('nepovolené právo neznamená novou žádost pokaždé', () => {
    expect(usable(tok({ asked: `${D} ${T}` }), `${D} ${T}`, 0)).toBe(true)
  })
  it('tiché obnovení nikdy neukazuje výběr účtu', () => {
    const q = new URL(silentUrl(D, 's', 'https://a.cz/google.html', 'a@b.cz')).searchParams
    expect(q.get('prompt')).toBe('none')
    expect(q.get('login_hint')).toBe('a@b.cz')
  })
})
