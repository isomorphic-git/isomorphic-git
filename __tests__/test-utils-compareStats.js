/* eslint-env node, browser, jasmine */
import { GitIndex } from 'isomorphic-git/internal-apis'

import { compareStats } from '../src/utils/compareStats.js'
import { normalizeStats } from '../src/utils/normalizeStats.js'

describe('utils/compareStats', () => {
  const stats = {
    ctimeMs: 1100,
    mtimeMs: 1100,
    dev: 1,
    ino: 1,
    mode: 0o100644,
    uid: 0,
    gid: 0,
    size: 16,
  }
  const entry = normalizeStats(stats)

  it('matches an index entry against unchanged filesystem timestamps', () => {
    expect(compareStats(entry, stats)).toBe(false)
  })

  it('matches fractional millisecond timestamps after an index round trip', async () => {
    const fractionalStats = {
      ...stats,
      ctimeMs: 1100.123456,
      mtimeMs: 1100.654321,
    }
    const index = new GitIndex()
    index.insert({
      filepath: 'note.md',
      oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
      stats: fractionalStats,
    })
    const restored = await GitIndex.from(await index.toObject())
    const storedEntry = restored.entries[0]

    expect(compareStats(storedEntry, fractionalStats)).toBe(false)
    expect(
      compareStats(storedEntry, { ...fractionalStats, ctimeMs: 1100.123458 })
    ).toBe(true)
    expect(
      compareStats(storedEntry, { ...fractionalStats, mtimeMs: 1100.654323 })
    ).toBe(true)
  })

  it('invalidates a same-size file modified within the same second', () => {
    expect(compareStats(entry, { ...stats, mtimeMs: 1200 })).toBe(true)
  })

  it('invalidates a same-size file whose change time advanced within the same second', () => {
    expect(compareStats(entry, { ...stats, ctimeMs: 1200 })).toBe(true)
  })

  it('wraps pre-1970 timestamps the way git does', async () => {
    // 1969-06-01T00:00:00Z is -18489600 seconds; git stores it wrapped to 2 ** 32
    const oldStats = {
      ...stats,
      ctimeMs: -18489600000,
      mtimeMs: -18489600000,
    }
    const normalized = normalizeStats(oldStats)
    expect(normalized.mtimeSeconds).toBe(4276477696)
    expect(normalized.ctimeSeconds).toBe(4276477696)

    const index = new GitIndex()
    index.insert({
      filepath: 'old.txt',
      oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
      stats: oldStats,
    })
    const restored = await GitIndex.from(await index.toObject())
    const storedEntry = restored.entries[0]
    expect(storedEntry.mtimeSeconds).toBe(4276477696)
    // The stored entry still matches the filesystem stats, so the file
    // is not reported as stale after the round trip.
    expect(compareStats(storedEntry, oldStats)).toBe(false)
  })
})
