import { describe, expect, it } from 'vitest'
import { splitFeeds } from './feeds'

describe('splitFeeds', () => {
  it('nechá nejnovější kopii každého souboru a ostatní označí ke smazání', () => {
    const r = splitFeeds([
      { id: 'a1', name: 'ukoly-vdl-kd.json', modifiedTime: '2026-11-29T10:00:00Z' },
      { id: 'a2', name: 'ukoly-vdl-kd.json', modifiedTime: '2026-11-29T12:00:00Z' },
      { id: 'b1', name: 'ukoly-work-zakazky.json', modifiedTime: '2026-11-29T12:00:00Z' },
      { id: 'c1', name: 'hotovo-vdl-kd.json', modifiedTime: '2026-11-29T13:00:00Z' },
      { id: 'a0', name: 'ukoly-vdl-kd.json', modifiedTime: '2026-11-28T08:00:00Z' },
    ])
    expect(r.keep.map(f => f.id).sort()).toEqual(['a2', 'b1'])
    expect(r.old.map(f => f.id).sort()).toEqual(['a0', 'a1'])
  })
})
