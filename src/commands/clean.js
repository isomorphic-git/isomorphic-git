// @ts-check
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { join } from '../utils/join.js'
import { worthWalking } from '../utils/worthWalking.js'

/**
 * What to do about one path. `path` is what gets reported, and ends with a
 * slash for a directory. `files` and `dirs` are what gets deleted for it.
 *
 * @typedef {{path: string, files: string[], dirs: string[]}} Removal
 */

/**
 * Remove untracked files from the working directory, the way `git clean` does.
 *
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {string} args.dir
 * @param {string} args.gitdir
 * @param {string[]} args.filepaths
 * @param {boolean} args.directories
 * @param {boolean} args.ignored
 * @param {boolean} args.onlyIgnored
 * @param {boolean} args.dryRun
 *
 * @returns {Promise<string[]>}
 */
export async function _clean({
  fs,
  cache,
  dir,
  gitdir,
  filepaths,
  directories,
  ignored,
  onlyIgnored,
  dryRun,
}) {
  // Without a repository there is no index, and every file looks untracked.
  if (!(await fs.exists(join(gitdir, 'HEAD')))) {
    throw new NotFoundError(`a git repository at ${gitdir}`)
  }

  const tracked = new Set()
  const trackedDirs = new Set()
  await GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
    for (const { path } of index.entries) {
      tracked.add(path)
      let slash = path.lastIndexOf('/')
      while (slash > 0 && !trackedDirs.has(path.slice(0, slash))) {
        trackedDirs.add(path.slice(0, slash))
        slash = path.lastIndexOf('/', slash - 1)
      }
    }
  })

  const isSelected = path =>
    filepaths.some(base => worthWalking(`${path}/`, base))
  const mayHoldSelected = path =>
    filepaths.some(base => worthWalking(path, base))

  /**
   * Plan the removal of what is inside a directory.
   *
   * @param {string} parent
   * @param {boolean} parentIgnored
   * @returns {Promise<{removals: Removal[], complete: boolean, empty: boolean}>}
   *   `complete` is true when nothing would be left in the directory.
   */
  const planContents = async (parent, parentIgnored) => {
    const names = (await fs.readdir(join(dir, parent))) || []
    const removals = []
    let complete = true
    for (const name of names) {
      const path = parent === '.' ? name : `${parent}/${name}`
      const planned = await planEntry(name, path, parentIgnored)
      removals.push(...planned)
      if (!(planned.length === 1 && isWhole(planned[0], path))) complete = false
    }
    return { removals, complete, empty: names.length === 0 }
  }

  /**
   * @param {string} name
   * @param {string} path
   * @param {boolean} parentIgnored
   * @returns {Promise<Removal[]>}
   */
  const planEntry = async (name, path, parentIgnored) => {
    // A tracked path can also be a submodule, which is left alone as a whole.
    if (name === '.git' || tracked.has(path) || !mayHoldSelected(path)) {
      return []
    }
    // The git directory can have another name.
    if (join(dir, path) === join(gitdir)) return []
    // Symbolic links are removed, never followed.
    const stats = await fs.lstat(join(dir, path))
    if (!stats) return []
    const isDirectory = stats.isDirectory()

    const isIgnored =
      parentIgnored ||
      (await GitIgnoreManager.isIgnored({
        fs,
        dir,
        gitdir,
        filepath: isDirectory ? `${path}/` : path,
      }))

    if (!isDirectory) {
      const wanted = onlyIgnored ? isIgnored : ignored || !isIgnored
      return wanted && isSelected(path)
        ? [{ path, files: [path], dirs: [] }]
        : []
    }

    if (trackedDirs.has(path)) {
      return (await planContents(path, isIgnored)).removals
    }
    if (!directories && !onlyIgnored) return []
    if (isIgnored && !ignored && !onlyIgnored) return []
    // Without `directories` an ignored directory is kept as a whole. This entry
    // tells the caller that it is ignored, and is dropped at the end.
    if (isIgnored && !directories) {
      return [{ path: `${path}/`, files: [], dirs: [] }]
    }
    // Another repository. Git needs a second --force to remove one.
    if (await fs.lstat(join(dir, path, '.git'))) return []

    const { removals, complete, empty } = await planContents(path, isIgnored)
    // An empty directory is not an ignored file, unless a rule says so.
    const wanted = !(empty && onlyIgnored && !isIgnored)
    if (!complete || !wanted || !isSelected(path)) return removals
    return [
      {
        path: `${path}/`,
        files: removals.flatMap(removal => removal.files),
        dirs: [...removals.flatMap(removal => removal.dirs), path],
      },
    ]
  }

  let { removals } = await planContents('.', false)
  if (!directories) {
    removals = removals.filter(({ path }) => !path.endsWith('/'))
  }

  if (!dryRun) {
    for (const { files, dirs } of removals) {
      await Promise.all(files.map(file => fs.rm(join(dir, file))))
      // Each directory comes after the ones inside it.
      for (const directory of dirs) await fs.rmdir(join(dir, directory))
    }
  }
  return removals.map(({ path }) => path)
}

const isWhole = (removal, path) =>
  removal.path === path || removal.path === `${path}/`
