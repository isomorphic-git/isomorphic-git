import { GitObject } from '../models/GitObject.js'
import { _readObject } from '../storage/readObject.js'
import { readPackIndex } from '../storage/readPackIndex.js'
import { writeObjectLoose } from '../storage/writeObjectLoose.js'
import { deflate } from '../utils/deflate.js'
import { join } from '../utils/join.js'
import { shasum } from '../utils/shasum.js'

const PackListCache = Symbol('PackListCache')

/**
 * Write an object as a loose file.
 *
 * @param {object} args
 * @param {any} args.fs
 * @param {any} [args.cache] - When given, skip the write if a pack file in `gitdir` already holds the object and `fs` has `utimes`. Otherwise the object is always written loose.
 * @param {string} args.gitdir
 * @param {string} [args.type]
 * @param {Buffer|Uint8Array} args.object
 * @param {'content'|'wrapped'|'deflated'} [args.format = 'content']
 * @param {string} [args.oid] - Required when `format` is 'deflated'.
 * @param {boolean} [args.dryRun = false] - Compute the oid only. Write nothing.
 * @returns {Promise<string>} The oid, also when the write is skipped.
 */
export async function _writeObject({
  fs,
  cache,
  gitdir,
  type,
  object,
  format = 'content',
  oid = undefined,
  dryRun = false,
}) {
  if (format !== 'deflated') {
    if (format !== 'wrapped') {
      object = GitObject.wrap({ type, object })
    }
    oid = await shasum(object)
  }
  if (dryRun) return oid
  if (cache && (await isPacked({ fs, cache, gitdir, oid }))) return oid
  if (format !== 'deflated') {
    object = Buffer.from(await deflate(object))
  }
  await writeObjectLoose({ fs, gitdir, object, format: 'deflated', oid })
  return oid
}

// The pack list lives as long as `cache`. A pack added later is missed, which
// costs only a redundant loose write. Read paths must not use this list.
// Any doubt means "not packed": a redundant loose write is always safe.
async function isPacked({ fs, cache, gitdir, oid }) {
  if (!fs._utimes) return false
  if (!cache[PackListCache]) cache[PackListCache] = new Map()
  const lists = cache[PackListCache]
  let packs = lists.get(gitdir)
  if (!packs) {
    packs = loadRenewablePacks({ fs, cache, gitdir })
    lists.set(gitdir, packs)
  }
  try {
    const pack = (await packs).find(p => p.offsets.has(oid))
    if (!pack) return false
    const now = Date.now()
    if (now - pack.renewed < 1000) {
      if (await fs.exists(pack.filename)) return true
    } else {
      // Like git, renew the pack's mtime: `git gc` deletes the objects of an
      // old pack that nothing refers to yet. A loose copy would have kept it.
      await fs._utimes(pack.filename, new Date(now), new Date(now))
      pack.renewed = now
      return true
    }
  } catch (err) {
    // An external `git gc` can delete a pack that the list still has.
  }
  if (lists.get(gitdir) === packs) lists.delete(gitdir)
  return false
}

async function loadRenewablePacks({ fs, cache, gitdir }) {
  const names = (await fs.readdir(join(gitdir, 'objects/pack'))) || []
  // A cruft pack keeps the age of each object in its `.mtimes` file, not in
  // the pack's mtime. Like git, never skip a write for one.
  const cruft = new Set(
    names.filter(x => x.endsWith('.mtimes')).map(x => x.slice(0, -7))
  )
  // Same resolver as the read path, because the first load of an index is shared.
  const getExternalRefDelta = oid => _readObject({ fs, cache, gitdir, oid })
  const packs = []
  for (const name of names) {
    const base = name.slice(0, -4)
    if (!name.endsWith('.idx') || cruft.has(base)) continue
    try {
      const { error, offsets } = await readPackIndex({
        fs,
        cache,
        filename: `${gitdir}/objects/pack/${name}`,
        getExternalRefDelta,
      })
      if (error) continue
      const filename = `${gitdir}/objects/pack/${base}.pack`
      packs.push({ offsets, filename, renewed: undefined })
    } catch (err) {
      // A missing, unreadable or unsupported .idx.
    }
  }
  return packs
}
