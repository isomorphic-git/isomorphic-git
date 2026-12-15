import { GitObject } from '../models/GitObject.js'
import { writeObjectLoose } from '../storage/writeObjectLoose.js'
import { deflate } from '../utils/deflate.js'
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

// The pack list is a snapshot that lives as long as `cache`. A pack added
// later is missed, which costs only a redundant loose write. Read paths must
// not use this list.
// Any doubt means "not packed": a redundant loose write is always safe.
async function isPacked({ fs, cache, gitdir, oid }) {
  if (!fs._utimes) return false
  if (!cache[PackListCache]) cache[PackListCache] = new Map()
  const lists = cache[PackListCache]
  if (!lists.has(gitdir)) {
    lists.set(
      gitdir,
      loadRenewablePacks({ fs, gitdir }).catch(() => [])
    )
  }
  const packs = await lists.get(gitdir)
  const bytes = Buffer.from(oid, 'hex')
  const pack = packs.find(p => idxHasOid(p.idx, bytes))
  if (!pack) return false
  const now = Date.now()
  if (now - pack.renewed < 1000) return true
  try {
    // Like git, renew the pack's mtime: `git gc` deletes the objects of an
    // old pack that nothing refers to yet. A loose copy would have kept it.
    await fs._utimes(pack.filename, new Date(now), new Date(now))
    // An external `git repack --cruft` can turn a listed pack into a cruft
    // pack. One made after the renewal takes the new mtime for its objects.
    if (!(await fs.exists(pack.mtimes))) {
      pack.renewed = now
      return true
    }
  } catch (err) {
    // An external `git gc` can delete a listed pack, and a pack that another
    // user owns refuses `utimes`.
  }
  // Drop the pack, so that the next object does not try it again.
  const at = packs.indexOf(pack)
  if (at !== -1) packs.splice(at, 1)
  return false
}

// The raw `.idx` files are searched as they are: to parse one costs more
// than a commit in a repository with many objects and few folders.
async function loadRenewablePacks({ fs, gitdir }) {
  const dir = `${gitdir}/objects/pack`
  const names = (await fs.readdir(dir)) || []
  const packs = []
  for (const name of names) {
    const base = `${dir}/${name.slice(0, -4)}`
    // A cruft pack keeps the age of each object in its `.mtimes` file, not in
    // the pack's mtime. Like git, never skip a write for one.
    if (!name.endsWith('.idx') || names.includes(`${name.slice(0, -4)}.mtimes`))
      continue
    const idx = await fs.read(`${dir}/${name}`)
    if (!isIdxV2(idx)) continue
    const filename = `${base}.pack`
    packs.push({ idx, filename, mtimes: `${base}.mtimes`, renewed: undefined })
  }
  return packs
}

// A version 2 index: an 8 byte header, 256 running counts by first byte of
// the oid, then the 20 byte oids in order. A 4 byte CRC and a 4 byte offset
// for each object follow, then the checksums.
// https://git-scm.com/docs/gitformat-pack
const IDX_OIDS = 8 + 256 * 4

// True only if every position that the running counts can give is inside the
// oid table.
function isIdxV2(idx) {
  if (
    idx === null ||
    idx.length < IDX_OIDS ||
    idx.readUInt32BE(0) !== 0xff744f63 ||
    idx.readUInt32BE(4) !== 2
  ) {
    return false
  }
  let count = 0
  for (let at = 8; at < IDX_OIDS; at += 4) {
    const next = idx.readUInt32BE(at)
    if (next < count) return false
    count = next
  }
  return idx.length >= IDX_OIDS + count * 28 + 20
}

function idxHasOid(idx, bytes) {
  if (bytes.length !== 20) return false
  const first = bytes[0]
  let low = first === 0 ? 0 : idx.readUInt32BE(8 + (first - 1) * 4)
  let high = idx.readUInt32BE(8 + first * 4)
  while (low < high) {
    const mid = (low + high) >>> 1
    const at = IDX_OIDS + mid * 20
    const order = idx.compare(bytes, 0, 20, at, at + 20)
    if (order === 0) return true
    if (order < 0) low = mid + 1
    else high = mid
  }
  return false
}
