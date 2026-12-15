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

  describe('a file system that cannot see the inode, owner or group', () => {
    // As native git records it
    const nativeEntry = {
      ctimeSeconds: 1,
      ctimeNanoseconds: 100124456,
      mtimeSeconds: 1,
      mtimeNanoseconds: 100123456,
      dev: 16777230,
      ino: 1234,
      mode: 0o100644,
      uid: 501,
      gid: 20,
      size: 16,
    }
    // As a browser file system reports it
    const browserStats = {
      ctimeMs: 1100,
      mtimeMs: 1100,
      dev: 0,
      ino: 0,
      mode: 0o100644,
      uid: 0,
      gid: 0,
      size: 16,
    }

    it('matches an unchanged file staged by native git', () => {
      expect(compareStats(nativeEntry, browserStats)).toBe(false)
    })

    it('invalidates a same-size file modified one millisecond later', () => {
      expect(
        compareStats(nativeEntry, { ...browserStats, mtimeMs: 1101 })
      ).toBe(true)
    })

    it('invalidates a file whose size changed', () => {
      expect(compareStats(nativeEntry, { ...browserStats, size: 17 })).toBe(
        true
      )
    })

    it('ignores a ctime of 0', () => {
      expect(compareStats(nativeEntry, { ...browserStats, ctimeMs: 0 })).toBe(
        false
      )
    })

    it('compares a ctime the file system reports', () => {
      const ownStats = { ...browserStats, ctimeMs: 1200 }
      const entry = normalizeStats(ownStats)
      expect(compareStats(entry, ownStats)).toBe(false)
      expect(compareStats(entry, { ...ownStats, ctimeMs: 1201 })).toBe(true)
    })

    it('compares a sub-millisecond mtime the file system reports', () => {
      const ownStats = { ...browserStats, mtimeMs: 1100.25, ctimeMs: 1100.25 }
      const entry = normalizeStats(ownStats)
      expect(compareStats(entry, ownStats)).toBe(false)
      expect(
        compareStats(entry, { ...ownStats, mtimeMs: 1100.5, ctimeMs: 1100.5 })
      ).toBe(true)
    })

    it('compares an entry the same kind of file system staged in full', () => {
      const ownStats = { ...browserStats, ctimeMs: 1099 }
      const entry = normalizeStats(ownStats)
      expect(compareStats(entry, browserStats)).toBe(true)
      const subMs = { ...browserStats, mtimeMs: 1100.25, ctimeMs: 1100.25 }
      expect(compareStats(normalizeStats(subMs), browserStats)).toBe(true)
    })

    describe('an entry Git for Windows staged', () => {
      // No inode, owner or group; the creation time as ctime
      const windowsEntry = {
        ...nativeEntry,
        ctimeNanoseconds: 50500000,
        dev: 0,
        ino: 0,
        uid: 0,
        gid: 0,
      }

      it('matches an unchanged file', () => {
        expect(compareStats(windowsEntry, browserStats)).toBe(false)
      })

      it('invalidates a same-size file modified one millisecond later', () => {
        expect(
          compareStats(windowsEntry, { ...browserStats, mtimeMs: 1101 })
        ).toBe(true)
      })

      it('invalidates a file whose size changed', () => {
        expect(compareStats(windowsEntry, { ...browserStats, size: 17 })).toBe(
          true
        )
      })

      it('compares in full an mtime on a whole millisecond', () => {
        const entry = { ...windowsEntry, mtimeNanoseconds: 100000000 }
        expect(compareStats(entry, browserStats)).toBe(true)
      })

      it('compares in full when the file system reports sub-millisecond times', () => {
        const subMs = { ...browserStats, mtimeMs: 1100.5, ctimeMs: 1100.5 }
        expect(compareStats(windowsEntry, subMs)).toBe(true)
      })

      it('compares every field when the file system reports an inode', () => {
        // Node.js on Windows reports an inode but no owner or group
        const nodeStats = { ...browserStats, ino: 1234 }
        expect(compareStats(windowsEntry, nodeStats, true, false)).toBe(true)
      })
    })

    it('compares every field when the file system reports an inode', () => {
      // `stats` reports an inode but no owner or group, as Node.js on Windows
      expect(compareStats(entry, { ...stats, ino: 2 })).toBe(true)
      expect(compareStats(entry, { ...stats, mtimeMs: 1100.5 })).toBe(true)
      // An index entry without inode, owner or group is still compared in full
      const blindEntry = { ...entry, ino: 0, ctimeNanoseconds: 0 }
      expect(compareStats(blindEntry, stats, true, false)).toBe(true)
    })
  })
})
