import { listLooseObjects, readPackList } from '../storage/objectDirectories.js'
import { readPackIndex } from '../storage/readPackIndex.js'

/**
 * List the objects that the repository does not have. This reads each directory
 * of `objects` at most once, however many objects there are.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.gitdir
 * @param {Iterable<string>} args.oids
 * @returns {Promise<string[]>}
 */
export async function listMissingObjects({ fs, cache, gitdir, oids }) {
  const names = await readPackList({ fs, cache, gitdir, fresh: true })
  const packs = await Promise.all(
    names.map(name =>
      readPackIndex({ fs, cache, filename: `${gitdir}/objects/pack/${name}` })
    )
  )
  const missing = []
  // The lists in `cache` do not have the objects that were written since
  const looseCache = {}
  for (const oid of new Set(oids)) {
    if (packs.some(({ offsets }) => offsets.has(oid))) continue
    const loose = await listLooseObjects({
      fs,
      cache: looseCache,
      gitdir,
      oid,
    })
    if (!loose.has(oid.slice(2))) missing.push(oid)
  }
  return missing
}
