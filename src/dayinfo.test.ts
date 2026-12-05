import { describe, expect, it } from 'vitest'
import { birthdayName, easterSunday, holiday, nameDay } from './dayinfo'

describe('svátky a narozeniny', () => {
  it('jmeniny', () => {
    expect(nameDay(new Date(2026, 11, 6))).toBe('Mikuláš')
    expect(nameDay(new Date(2026, 6, 5))).toBe('Cyril a Metoděj')
    expect(nameDay(new Date(2026, 0, 6))).toBe('Kašpar, Melichar a Baltazar')
    expect(nameDay(new Date(2026, 0, 1))).toBeUndefined()
  })
  it('Velikonoce a státní svátky', () => {
    expect(easterSunday(2026).toDateString()).toBe(new Date(2026, 3, 5).toDateString())
    expect(easterSunday(2027).toDateString()).toBe(new Date(2027, 2, 28).toDateString())
    expect(holiday(new Date(2026, 3, 3))).toBe('Velký pátek')
    expect(holiday(new Date(2026, 3, 6))).toBe('Velikonoční pondělí')
    expect(holiday(new Date(2026, 9, 28))).toMatch(/československého/)
    expect(holiday(new Date(2026, 11, 5))).toBeUndefined()
  })
  it('jméno z názvu narozenin', () => {
    expect(birthdayName('Narozeniny: Jan Novák')).toBe('Jan Novák')
    expect(birthdayName('Jan Novák – narozeniny')).toBe('Jan Novák')
    expect(birthdayName('Jan Novák má narozeniny')).toBe('Jan Novák')
    expect(birthdayName("Jane Doe's birthday")).toBe('Jane Doe')
    expect(birthdayName('Eva Malá')).toBe('Eva Malá')
  })
})
