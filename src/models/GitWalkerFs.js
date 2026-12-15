import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { compareStats } from '../utils/compareStats.js'
import { hasCrlfInIndex } from '../utils/hasCrlfInIndex.js'
import { join } from '../utils/join.js'
import { normalizeStats } from '../utils/normalizeStats.js'
import { shasum } from '../utils/shasum.js'

import { GitObject } from './GitObject.js'

// Bounds memory: each file being hashed is held in full.
const MAX_PARALLEL_HASHES = 16

// A function, not a constant: reading `process` at load time stops tree-shaking
function trustino() {
  return typeof process !== 'undefined' ? !(process.platform === 'win32') : true
}

export class GitWalkerFs {
  constructor({ fs, dir, gitdir, cache, refresh = true }) {
    this.fs = fs
    this.cache = cache
    this.dir = dir
    this.gitdir = gitdir
    this.refresh = refresh
    // Index entries whose stat info needs a refresh. `flush` writes them to
    // the index together when the walk is finished.
    this.refreshQueue = []
    this.flushed = false

    this.configPromise = null
    this.indexPromise = null
    this.hashing = 0
    this.hashWaiters = []
    this.nextHashWaiter = 0
    const walker = this
    this.ConstructEntry = class WorkdirEntry {
      constructor(fullpath) {
        this._fullpath = fullpath
        this._type = false
        this._mode = false
        this._modeUnknown = false
        this._stat = false
        this._content = false
        this._oid = false
      }

      async type() {
        return walker.type(this)
      }

      async mode() {
        return walker.mode(this)
      }

      async stat() {
        return walker.stat(this)
      }

      async content() {
        return walker.content(this)
      }

      async oid() {
        return walker.oid(this)
      }
    }
  }

  async readdir(entry) {
    if ((await entry.type()) !== 'tree') return null
    const filepath = entry._fullpath
    const { fs, dir } = this
    const names = await fs.readdir(join(dir, filepath))
    if (names === null) return null
    return names.map(name => join(filepath, name))
  }

  async type(entry) {
    if (entry._type === false) {
      await entry.stat()
    }
    return entry._type
  }

  async mode(entry) {
    if (entry._mode === false) {
      await entry.stat()
    }
    return entry._mode
  }

  async stat(entry) {
    if (entry._stat === false) {
      const { fs, dir } = this
      let stat = await fs.lstat(`${dir}/${entry._fullpath}`)
      if (!stat) {
        throw new Error(
          `ENOENT: no such file or directory, lstat '${entry._fullpath}'`
        )
      }
      let type = stat.isDirectory() ? 'tree' : 'blob'
      if (type === 'blob' && !stat.isFile() && !stat.isSymbolicLink()) {
        type = 'special'
      }
      entry._type = type
      // A file system that cannot tell a file's mode reports none (0, or
      // BrowserFS's -1).
      entry._modeUnknown = !(stat.mode > 0)
      stat = normalizeStats(stat)
      entry._mode = stat.mode
      // workaround for a BrowserFS edge case
      if (stat.size === -1 && entry._actualSize) {
        stat.size = entry._actualSize
      }
      entry._stat = stat
    }
    return entry._stat
  }

  async content(entry) {
    if (entry._content === false) {
      const { fs, dir, gitdir } = this
      if ((await entry.type()) === 'tree') {
        entry._content = undefined
      } else {
        let content
        if ((await entry.mode()) >> 12 === 0b1010) {
          content = await fs.readlink(`${dir}/${entry._fullpath}`)
        } else {
          const config = await this._getGitConfig(fs, gitdir)
          const autocrlf = await config.get('core.autocrlf')
          content = await fs.read(`${dir}/${entry._fullpath}`, {
            autocrlf,
            hasCrlfInIndex: () => this._hasCrlfInIndex(entry),
          })
        }
        // workaround for a BrowserFS edge case
        entry._actualSize = content.length
        if (entry._stat && entry._stat.size === -1) {
          entry._stat.size = entry._actualSize
        }
        entry._content = new Uint8Array(content)
      }
    }
    return entry._content
  }

  async oid(entry) {
    if (entry._oid === false && !this.flushed) {
      entry._oid = await this._cleanOid(entry)
    }
    if (entry._oid === false) {
      const self = this
      const { fs, gitdir, cache } = this
      let oid
      // See if we can use the SHA1 hash in the index.
      await self._acquireWalkIndex(
        { fs, gitdir, cache },
        async function (index, locked) {
          const stage = index.entriesMap.get(entry._fullpath)
          const { stats, trustMode, changed } = await self._checkStats(
            entry,
            stage
          )
          const stale = entry._stage !== undefined && entry._stage !== stage
          if (changed || stale) {
            // `content` must not take the index lock: it may be held here
            if (!stale) entry._stage = stage || null
            const content = await entry.content()
            if (content === undefined) {
              oid = undefined
            } else {
              oid = await shasum(
                GitObject.wrap({ type: 'blob', object: content })
              )
              // Update the stats in the index so we will get a "cache hit" next time
              // 1) if we can (because the oid and mode are the same)
              // 2) and only if we need to (because other stats differ)
              // 3) and only if the caller opted in to refreshing the index
              // 4) and not for an intent-to-add entry, which inserting would stage
              // 5) and not for a conflict entry, which inserting would resolve
              if (
                self.refresh &&
                stage &&
                !stage.flags.intentToAdd &&
                stage.flags.stage === 0 &&
                oid === stage.oid &&
                (!trustMode || stats.mode === stage.mode) &&
                compareStats(stats, stage, trustMode, trustino())
              ) {
                // A refresh renews the cached stats of an unchanged file,
                // never its mode.
                const refreshedStats = { ...stats, mode: stage.mode }
                if (locked) {
                  // The walk is finished and `flush` already ran, so write
                  // it right away.
                  index.insert({
                    filepath: entry._fullpath,
                    stats: refreshedStats,
                    oid,
                  })
                } else if (self.flushed) {
                  // The walk ended while this file was hashed without the
                  // lock, so take it now.
                  await GitIndexManager.acquire(
                    { fs, gitdir, cache },
                    index => {
                      if (index.entriesMap.get(entry._fullpath) !== stage)
                        return
                      index.insert({
                        filepath: entry._fullpath,
                        stats: refreshedStats,
                        oid,
                      })
                    }
                  )
                } else {
                  // Queue the refresh so `flush` can write all of them to the
                  // index in one go when the walk is finished.
                  self.refreshQueue.push({
                    filepath: entry._fullpath,
                    stage,
                    stats: refreshedStats,
                    oid,
                  })
                }
              }
            }
          } else {
            // Use the index SHA1 rather than compute it
            oid = stage.oid
          }
        }
      )
      entry._oid = oid
    }
    return entry._oid
  }

  /**
   * Write the queued stat refreshes to the index in a single pass.
   * `_walk` calls this once the walk is finished. The entries it returned
   * can still be asked for their oid afterwards, so from then on `oid`
   * writes a refresh right away instead of queueing it.
   */
  async flush() {
    const { fs, gitdir, cache, refreshQueue } = this
    this.refreshQueue = []
    this.flushed = true
    if (refreshQueue.length === 0) return
    await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
      for (const { filepath, stage, stats, oid } of refreshQueue) {
        // Only refresh entries that are still the ones we looked at.
        if (index.entriesMap.get(filepath) !== stage) continue
        index.insert({ filepath, stats, oid })
      }
    })
  }

  // Until `flush` the walk only reads the index, so check clean files
  // against one copy without the lock. Returns false for any other file.
  async _cleanOid(entry) {
    const stage = (await this._walkIndex()).entriesMap.get(entry._fullpath)
    if (!stage) return false
    if (entry._stage !== undefined && entry._stage !== stage) return false
    const { changed } = await this._checkStats(entry, stage)
    if (changed) return false
    // So `content` uses the same index entry as this oid
    entry._stage = stage
    return stage.oid
  }

  _walkIndex() {
    const { fs, gitdir, cache } = this
    if (!this.indexPromise) {
      this.indexPromise = GitIndexManager.acquire(
        { fs, gitdir, cache },
        index => index
      )
    }
    return this.indexPromise
  }

  // Until `flush` the walk only reads the index, so changed files can use
  // the walk's copy without the lock, at most `MAX_PARALLEL_HASHES` at a time.
  // The limit is per walk, so it lives here, not in a manager.
  async _acquireWalkIndex(opts, closure) {
    if (this.flushed) {
      return GitIndexManager.acquire(opts, index => closure(index, true))
    }
    const index = await this._walkIndex()
    if (this.hashing < MAX_PARALLEL_HASHES) this.hashing++
    else await new Promise(resolve => this.hashWaiters.push(resolve))
    try {
      return await closure(index, false)
    } finally {
      // Hand the slot to the next waiter, or free it. `shift` is slow on a
      // long list.
      const next = this.hashWaiters[this.nextHashWaiter]
      if (next) {
        this.hashWaiters[this.nextHashWaiter++] = undefined
        next()
      } else this.hashing--
    }
  }

  // `changed` is true if the file's stats differ from its index entry.
  async _checkStats(entry, stage) {
    const stats = await entry.stat()
    const config = await this._getGitConfig(this.fs, this.gitdir)
    const filemode = await config.get('core.filemode')
    // With no mode from the file system there is none to compare, as with
    // `core.filemode` false.
    const trustMode = entry._modeUnknown ? false : filemode
    const changed = !stage || compareStats(stats, stage, trustMode, trustino())
    return { stats, trustMode, changed }
  }

  async _hasCrlfInIndex(entry) {
    const { fs, gitdir, cache } = this
    let stage = entry._stage
    if (stage === undefined && !this.flushed) {
      // Same index as `_cleanOid`, so content and oid agree
      stage = (await this._walkIndex()).entriesMap.get(entry._fullpath)
    } else if (stage === undefined) {
      stage = await GitIndexManager.acquire({ fs, gitdir, cache }, index =>
        index.entriesMap.get(entry._fullpath)
      )
    }
    entry._stage = stage || null
    return hasCrlfInIndex({ fs, cache, gitdir, entry: stage })
  }

  async _getGitConfig(fs, gitdir) {
    // Cache the promise: `oid` calls run in parallel.
    if (!this.configPromise) {
      this.configPromise = GitConfigManager.get({ fs, gitdir })
    }
    return this.configPromise
  }
}
