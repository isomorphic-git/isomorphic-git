// @ts-check
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { assertNoSymlinkInLeadingPath } from '../utils/assertNoSymlinkInLeadingPath.js'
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
 * @param {string} args.dotgit - the `gitdir` that was passed to the command, which can be a file that points to `gitdir`
 * @param {string[]} args.filepaths
 * @param {boolean} args.directories
 * @param {boolean} args.ignored
 * @param {boolean} args.onlyIgnored
 * @param {boolean} args.dryRun
 *
 * @returns {Promise<string[]>}
 */
export async function _clean({ cache, ...args }) {
  const { fs, gitdir } = args
  // Without a repository there is no index, and every file looks untracked.
  if (!(await fs.exists(join(gitdir, 'HEAD')))) {
    throw new NotFoundError(`a git repository at ${gitdir}`)
  }

  // Keep the lock on the index until the end, so that nothing gets staged and
  // then removed.
  return GitIndexManager.acquire({ fs, gitdir, cache }, async index =>
    removeUntracked({ ...args, index })
  )
}

async function removeUntracked({
  fs,
  dir,
  gitdir,
  dotgit,
  filepaths,
  directories,
  ignored,
  onlyIgnored,
  dryRun,
  index,
}) {
  // The file system may list a tracked file in another case, or in another
  // Unicode form (macOS), than the index has it. It is still the same file.
  const config = await GitConfigManager.get({ fs, gitdir })
  const ignoreCase = await config.get('core.ignorecase')
  const toKey = path => {
    const key = path.normalize('NFC')
    return ignoreCase ? key.toLowerCase() : key
  }

  const tracked = new Set()
  const trackedDirs = new Set()
  for (const entry of index.entries) {
    const path = toKey(entry.path)
    tracked.add(path)
    let slash = path.lastIndexOf('/')
    while (slash > 0 && !trackedDirs.has(path.slice(0, slash))) {
      trackedDirs.add(path.slice(0, slash))
      slash = path.lastIndexOf('/', slash - 1)
    }
  }

  // What `join` puts before the path of a file in the working directory.
  const prefix = join(dir, 'x').slice(0, -1)
  // `join` reads a backslash as a slash and `c:` as a drive. Elsewhere than on
  // Windows both can be in a name, and `join` returns the path of another file.
  const isAddressable = path => join(dir, path) === `${prefix}${path}`
  // One of the paths can be relative while the other is absolute. Then they are
  // taken for the same when one ends with the other, to be on the safe side.
  const isGitdir = path => {
    const own = toKey(join(dir, path))
    return [gitdir, dotgit].some(gitPath => {
      const other = toKey(join(gitPath).replace(/\/$/, ''))
      return (
        own === other || own.endsWith(`/${other}`) || other.endsWith(`/${own}`)
      )
    })
  }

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
      // Not push(...planned): that throws for a very large directory.
      for (const removal of planned) removals.push(removal)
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
    if (
      name.toLowerCase() === '.git' ||
      tracked.has(toKey(path)) ||
      !mayHoldSelected(path)
    ) {
      return []
    }
    if (!isAddressable(path) || isGitdir(path)) return []
    // Symbolic links are removed, never followed.
    const stats = await fs.lstat(join(dir, path))
    if (!stats) return []
    // This could be the git directory of this repository, written another way.
    if (await isGitDirectory(fs, join(dir, path))) return []
    const isDirectory = stats.isDirectory()

    let isIgnored = parentIgnored
    // With `ignored` it makes no difference what the rules say.
    if (!parentIgnored && (onlyIgnored || !ignored)) {
      const filepath = isDirectory ? `${path}/` : path
      const check = await GitIgnoreManager.check({ fs, dir, gitdir, filepath })
      // When a nested .gitignore re-includes a directory, GitIgnoreManager still
      // takes the files in it for ignored ones. Do not remove them for that.
      if (isDirectory && onlyIgnored && check.reincluded) return []
      isIgnored = check.ignored
    }

    if (!isDirectory) {
      const wanted = onlyIgnored ? isIgnored : ignored || !isIgnored
      return wanted && isSelected(path)
        ? [{ path, files: [path], dirs: [] }]
        : []
    }

    // Another repository.
    if (await fs.lstat(join(dir, path, '.git'))) return []
    if (trackedDirs.has(toKey(path))) {
      return (await planContents(path, isIgnored)).removals
    }
    if (!directories && !onlyIgnored) return []
    if (isIgnored && !ignored && !onlyIgnored) return []
    // Without `directories` an ignored directory is kept as a whole. This entry
    // tells the caller that it is ignored, and is dropped at the end.
    if (isIgnored && !directories) {
      return [{ path: `${path}/`, files: [], dirs: [] }]
    }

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
      // A directory may have become a symbolic link since it was listed. What
      // is behind the link is not ours to remove. `fs` cannot check and remove in
      // one step, so this does not stop someone who replaces a directory in
      // between.
      const results = await Promise.allSettled(
        files.map(async file => {
          await assertNoSymlinkInLeadingPath(fs, dir, file)
          await fs.rm(join(dir, file))
        })
      )
      // Only fail once nothing is being removed anymore.
      for (const result of results) {
        if (result.status === 'rejected') throw result.reason
      }
      // Each directory comes after the ones inside it.
      for (const directory of dirs) {
        await assertNoSymlinkInLeadingPath(fs, dir, directory)
        await fs.rmdir(join(dir, directory))
      }
    }
  }
  return removals.map(({ path }) => path)
}

// Whether a path is a git directory, or a symbolic link to one. The path itself
// is no help, because it can be a relative or an absolute one.
const isGitDirectory = async (fs, path) => {
  for (const name of ['HEAD', 'objects', 'refs']) {
    try {
      if (!(await fs.lstat(join(path, name)))) return false
    } catch (err) {
      // The path is a file, or a link that cannot be followed. The git directory
      // of this repository has been read already, so this is not it.
      if (['ENOTDIR', 'ELOOP', 'EACCES'].includes(err.code)) return false
      // Do not take a repository for an ordinary directory after an I/O error.
      throw err
    }
  }
  return true
}

const isWhole = (removal, path) =>
  removal.path === path || removal.path === `${path}/`
