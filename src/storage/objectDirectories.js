import { join } from '../utils/join.js'

const PackListCache = Symbol('PackListCache')
const LooseObjectCache = Symbol('LooseObjectCache')

// Keep `read` in `cache[symbol]` under `key`, unless `fresh` asks to read it again.
// A failed read is not kept.
function cached(cache, symbol, key, fresh, read) {
  if (!cache[symbol]) cache[symbol] = new Map()
  const map = cache[symbol]
  let p = map.get(key)
  if (!p || fresh) {
    p = read()
    map.set(key, p)
    p.catch(() => {
      if (map.get(key) === p) map.delete(key)
    })
  }
  return p
}

/**
 * The names of the pack indexes in `objects/pack`.
 *
 * The list is kept in the cache, so that each read of an object does not list the
 * directory again. It is out of date once a pack is added or removed: a caller
 * that does not find an object in the packs it lists asks again with `fresh`.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {boolean} [args.fresh = false] - List the directory again.
 * @returns {Promise<string[]>}
 */
export function readPackList({ fs, cache, gitdir, fresh = false }) {
  return cached(cache, PackListCache, gitdir, fresh, async () => {
    const list = await fs.readdir(join(gitdir, 'objects/pack'))
    return (list || []).filter(x => x.endsWith('.idx'))
  })
}

/**
 * Whether the cache holds the list of pack indexes, which an earlier read listed.
 *
 * Until it does, nothing that the cache keeps can be out of date, so a read
 * checks nothing on disk and lists no loose object directory: a read with a new
 * cache, as each command without one from its caller has, costs what it does
 * without a cache.
 *
 * @param {object} args
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @returns {boolean}
 */
export function hasPackList({ cache, gitdir }) {
  return cache[PackListCache]?.has(gitdir) ?? false
}

/**
 * Whether the loose object `oid` may be in its directory of `objects`.
 *
 * Most objects of a repository are packed, so most reads of a loose object fail.
 * Once a read in a directory has failed, the directory is listed, and the list
 * kept in the cache saves a failed read for each later object of it. Until then,
 * the object may be there: the file is read as without a cache, so that a read
 * that finds it costs no more. The list is out of date once an object is
 * written: a caller that does not find an object reads it again without asking.
 *
 * @param {object} args
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} args.oid
 * @returns {Promise<boolean>}
 */
export async function mayHaveLooseObject({ cache, gitdir, oid }) {
  const names = cache[LooseObjectCache]?.get(looseDirectory(gitdir, oid))
  return names ? (await names).has(oid.slice(2)) : true
}

/**
 * List the directory of `objects` of the loose object `oid`, which was not
 * there, and keep the list in the cache for the next reads in that directory.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {string} args.oid
 * @returns {Promise<Set<string>>}
 */
export function listLooseObjects({ fs, cache, gitdir, oid }) {
  const dir = looseDirectory(gitdir, oid)
  return cached(cache, LooseObjectCache, dir, false, async () => {
    return new Set((await fs.readdir(dir)) || [])
  })
}

function looseDirectory(gitdir, oid) {
  return join(gitdir, 'objects', oid.slice(0, 2))
}
