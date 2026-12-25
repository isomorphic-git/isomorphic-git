import { GitPackIndex } from '../models/GitPackIndex.js'

const PackfileCache = Symbol('PackfileCache')

async function loadPackIndex({
  fs,
  filename,
  getExternalRefDelta,
  emitter,
  emitterPrefix,
}) {
  const idx = await fs.read(filename)
  return GitPackIndex.fromIdx({ idx, getExternalRefDelta })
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
