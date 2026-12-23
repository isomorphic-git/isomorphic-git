// @ts-check
import { InternalError } from '../errors/InternalError.js'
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
  return GitIndexManager.acquire({ fs, gitdir, cache }, async index => {
    // Some tracked files are not in the entries then, and would be removed.
    if (index.unsupportedExtensions.length > 0) {
      throw new InternalError(
        `Unsupported index extension: ${index.unsupportedExtensions.join(', ')}`
      )
    }
    return removeUntracked({ ...args, index })
  })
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
  // A linked worktree shares its config and info/exclude with the main one.
  const commondir = await fs.read(join(gitdir, 'commondir'), 'utf8')
  const commonGitdir = commondir ? resolve(gitdir, commondir.trim()) : gitdir

  // The file system may list a tracked file in another case, or in another
  // Unicode form (macOS), than the index has it. It is still the same file.
  const config = await GitConfigManager.get({ fs, gitdir: commonGitdir })
  const ignoreCase = Boolean(await config.get('core.ignorecase'))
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

  // The file that points to the git directory, if there is one. It is found by
  // its content, because its path can be written in many ways.
  const pointer = dotgit === gitdir ? null : await fs.read(dotgit)
  const isPointer = async (path, stats) => {
    if (!pointer) return false
    if (!stats.isSymbolicLink() && stats.size !== pointer.length) return false
    const content = await unlessUnreachable(fs.read(join(dir, path)))
    return content !== null && pointer.equals(content)
  }

  const isSelected = (path, isDirectory) =>
    filepaths.some(
      base =>
        worthWalking(`${path}/`, base) &&
        // `name/` only stands for a directory.
        (isDirectory || base !== `${path}/`)
    )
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
    if (!isAddressable(path)) return []
    // Symbolic links are removed, never followed.
    const stats = await fs.lstat(join(dir, path))
    if (!stats) return []
    const isDirectory = stats.isDirectory()
    // Like git, leave sockets, pipes and devices alone.
    if (!isDirectory && !stats.isFile() && !stats.isSymbolicLink()) return []
    // Other repositories, bare ones too, and the git directory of this one under
    // another name.
    const isRepository =
      (isDirectory && (await fs.lstat(join(dir, path, '.git')))) ||
      (!stats.isFile() && (await isGitDirectory(fs, join(dir, path))))
    if (!isDirectory && (await isPointer(path, stats))) return []

    let isIgnored = parentIgnored
    // With `ignored` it makes no difference what the rules say.
    if (!parentIgnored && (onlyIgnored || !ignored)) {
      const filepath = isDirectory ? `${path}/` : path
      const check = await GitIgnoreManager.check({
        fs,
        dir,
        gitdir: commonGitdir,
        filepath,
        ignoreCase,
      })
      // When a nested .gitignore re-includes a directory, GitIgnoreManager still
      // takes the files in it for ignored ones. Do not remove them for that.
      if (isDirectory && onlyIgnored && check.reincluded) return []
      isIgnored = check.ignored
    }

    // Without `directories` an ignored directory is kept as a whole. This entry
    // tells the caller that it is ignored, and is dropped at the end.
    const keptDirectory = [{ path: `${path}/`, files: [], dirs: [] }]
    if (isRepository) {
      return isDirectory && isIgnored && !directories ? keptDirectory : []
    }

    if (!isDirectory) {
      const wanted = onlyIgnored ? isIgnored : ignored || !isIgnored
      return wanted && isSelected(path, false)
        ? [{ path, files: [path], dirs: [] }]
        : []
    }

    if (trackedDirs.has(toKey(path))) {
      return (await planContents(path, isIgnored)).removals
    }
    if (!directories && !onlyIgnored) return []
    if (isIgnored && !ignored && !onlyIgnored) return []
    if (isIgnored && !directories) return keptDirectory

    const { removals, complete, empty } = await planContents(path, isIgnored)
    // An empty directory is not an ignored file, unless a rule says so.
    const wanted = !(empty && onlyIgnored && !isIgnored)
    if (!complete || !wanted || !isSelected(path, true)) return removals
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

// Whether a path is a git directory, or a symbolic link to one.
const isGitDirectory = async (fs, path) => {
  for (const name of ['HEAD', 'objects', 'refs']) {
    if (!(await unlessUnreachable(fs.lstat(join(path, name))))) return false
  }
  return true
}

// Get null for a link that cannot be followed, or something that is not readable.
// The git directory of this repository has been read already, so it is not that.
// Other errors are thrown, not to take a repository for an ordinary directory.
const unlessUnreachable = async promise => {
  try {
    return await promise
  } catch (err) {
    if (['ENOTDIR', 'ELOOP', 'EACCES'].includes(err.code)) return null
    // LightningFS follows a link to itself until the stack is full.
    if (err instanceof RangeError) return null
    throw err
  }
}

const resolve = (base, path) => (path.startsWith('/') ? path : join(base, path))

const isWhole = (removal, path) =>
  removal.path === path || removal.path === `${path}/`
