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
  // The file can be removed after it was listed, as by `git gc`
  if (!idx) return undefined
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
    // Let the next call retry a failed load instead of reusing it. A file that is
    // not an index, like the empty one of a fetch that stopped, loads as undefined.
    const forget = () => {
      if (cache[PackfileCache].get(filename) === p) {
        cache[PackfileCache].delete(filename)
      }
    }
    p.then(idx => {
      if (!idx) forget()
    }, forget)
  }
  return p
}
