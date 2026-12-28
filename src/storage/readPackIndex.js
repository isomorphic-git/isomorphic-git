import { InternalError } from '../errors/InternalError.js'
import { GitPackIndex } from '../models/GitPackIndex.js'
import { shasumRange } from '../utils/shasumRange.js'

const PackfileCache = Symbol('PackfileCache')

async function loadPackIndex({
  fs,
  filename,
  getExternalRefDelta,
  emitter,
  emitterPrefix,
}) {
  const idx = await fs.read(filename)
  let p, error
  try {
    p = await GitPackIndex.fromIdx({ idx, getExternalRefDelta })
  } catch (err) {
    error = err
  }
  if (!p) p = await rebuildPackIndex({ fs, filename }).catch(() => undefined)
  if (!p) throw error || new InternalError(`Unable to read ${filename}`)
  return p
}

/** In a partial clone, an interrupted write can cut the index `filename`, but its pack was written before it. */
async function rebuildPackIndex({ fs, filename }) {
  if (!(await fs.exists(filename.replace(/idx$/, 'promisor')))) return
  const pack = await fs.read(filename.replace(/idx$/, 'pack'))
  if (!pack || pack.length < 32) return
  const sha = await shasumRange(pack, { start: 0, end: pack.length - 20 })
  if (sha !== pack.slice(-20).toString('hex')) return
  // No `getExternalRefDelta`: to look for a base elsewhere, it would wait for this index
  const p = await GitPackIndex.fromPack({ pack })
  // `fromPack` leaves out the objects that it cannot read
  return p.resolvedCount === pack.readUInt32BE(8) ? p : undefined
}

export function readPackIndex({
  fs,
  cache,
  filename,
  getExternalRefDelta,
  emitter,
  emitterPrefix,
}) {
  // Try to get the packfile index from the in-memory cache
  if (!cache[PackfileCache]) cache[PackfileCache] = new Map()
  let p = cache[PackfileCache].get(filename)
  if (!p) {
    p = loadPackIndex({
      fs,
      filename,
      getExternalRefDelta,
      emitter,
      emitterPrefix,
    })
    cache[PackfileCache].set(filename, p)
    // Let the next call retry a failed load instead of reusing it.
    p.catch(() => {
      if (cache[PackfileCache].get(filename) === p) {
        cache[PackfileCache].delete(filename)
      }
    })
  }
  return p
}

/** Call this after writing `filename`, because the cache can hold the index that was there before. */
export function forgetPackIndex({ cache, filename }) {
  cache[PackfileCache]?.delete(filename)
}
