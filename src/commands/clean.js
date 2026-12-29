// @ts-check
import { InternalError } from '../errors/InternalError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { UnsafeFilepathError } from '../errors/UnsafeFilepathError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { assertNoSymlinkInLeadingPath } from '../utils/assertNoSymlinkInLeadingPath.js'
import { basename } from '../utils/basename.js'
import { dirname } from '../utils/dirname.js'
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
export async function _clean({ cache, dir, filepaths, ...args }) {
  const { fs, gitdir, dotgit } = args
  await assertUnchangedByJoin(fs, dir)
  await assertUnchangedByJoin(fs, gitdir)
  // A linked worktree shares its config and info/exclude with the main one.
  const commondir = await fs.read(join(gitdir, 'commondir'), 'utf8')
  const commonGitdir = await follow(fs, gitdir, commondir)
  if (dotgit !== gitdir) {
    const pointer = await fs.read(dotgit, 'utf8')
    await follow(fs, dirname(dotgit), pointer && pointer.slice(8))
  }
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
    return removeUntracked({
      ...args,
      commonGitdir,
      dir: join(dir),
      filepaths: await normalizeFilepaths(fs, dir, filepaths),
      index,
    })
  })
}

async function removeUntracked({
  fs,
  dir,
  gitdir,
  commonGitdir,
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
  const config = await GitConfigManager.get({ fs, gitdir: commonGitdir })
  const ignoreCase = Boolean(await config.get('core.ignorecase'))
  const toKey = path => {
    const key = path.normalize('NFC')
    return ignoreCase ? key.toLowerCase() : key
  }

  // The rules from the .gitignore files, to read each file only once.
  const rules = new Map()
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

  // The git directory, and the file or link that leads to it, can be written in
  // many ways. So look whether it is the same file, not the same path.
  const active = []
  for (const path of [gitdir, dotgit]) {
    active.push({ path: join(path), stats: await statOrNull(fs, path) })
  }
  const isActive = async (path, lstats) => {
    const stats = lstats.isSymbolicLink() ? await statOrNull(fs, path) : lstats
    return active.some(
      other =>
        other.path === path ||
        (stats &&
          other.stats &&
          // Without inode numbers, keep everything with the same name.
          (stats.ino
            ? isSameFile(stats, other.stats)
            : basename(other.path) === basename(path)))
    )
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
    const leadsSomewhere =
      !stats.isSymbolicLink() || !(await isLinkLoop(fs, join(dir, path)))
    const isRepository =
      leadsSomewhere &&
      ((isDirectory && (await fs.lstat(join(dir, path, '.git')))) ||
        (!stats.isFile() && (await isGitDirectory(fs, join(dir, path)))))
    if (leadsSomewhere && (await isActive(join(dir, path), stats))) return []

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
        followLinks: false,
        rules,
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
      // One at a time: ZenFS loses changes to a directory that are made at once.
      for (const file of files) {
        await assertNoSymlinkInLeadingPath(fs, dir, file)
        await fs.rm(join(dir, file))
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

// Whether a path is a git directory, or a symbolic link to one. The one of a
// linked worktree has a `commondir` in place of `objects` and `refs`.
const isGitDirectory = async (fs, path) => {
  const has = async name =>
    Boolean(await unlessUnreachable(fs.lstat(join(path, name))))
  if (!(await has('HEAD'))) return false
  return (await has('commondir')) || ((await has('objects')) && has('refs'))
}

// Whether a symbolic link leads back to itself. ZenFS never stops following one.
const isLinkLoop = async (fs, path) => {
  const seen = new Set()
  while (!seen.has(path)) {
    seen.add(path)
    const stats = await unlessUnreachable(fs.lstat(path))
    // Linux also gives up after 40 links.
    if (!stats || !stats.isSymbolicLink()) return false
    if (seen.size > 40) return true
    const target = await fs.readlink(path, { encoding: 'utf8' })
    if (!target) return false
    path = resolve(dirname(path), target.toString('utf8'))
  }
  return true
}

// Follows symbolic links. Never open the file: it can be a pipe.
const statOrNull = (fs, path) => unlessUnreachable(fs._stat(path))

// Some file systems have no inode numbers. There every file looks the same.
const isSameFile = (a, b) => Boolean(b) && a.ino === b.ino && a.dev === b.dev

// `join` turns `a\b` into `a/b`. Outside Windows that can also be the name of a
// file, which is kept. Do not remove `a/b` in its place.
const normalizeFilepaths = async (fs, dir, filepaths) => {
  const normalized = []
  for (const filepath of filepaths) {
    const parts = filepath.split('/')
    const index = parts.findIndex(part => part.includes('\\'))
    const names =
      index < 0 ? [] : await fs.readdir(join(dir, ...parts.slice(0, index)))
    if (!names || !names.includes(parts[index])) normalized.push(join(filepath))
  }
  return normalized
}

// Get null for something that is missing or not readable, or a link that cannot
// be followed. The git directory of this repository has been read already, so it
// is not that. Other errors are thrown, not to take a repository for an ordinary
// directory.
const unlessUnreachable = async promise => {
  try {
    return await promise
  } catch (err) {
    const codes = ['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES']
    if (codes.includes(err.code)) return null
    // LightningFS follows a link to itself until the stack is full.
    if (err instanceof RangeError) return null
    throw err
  }
}

// `join` reads a backslash as a slash. Outside Windows that can make it another
// directory, with other tracked files or other rules.
const assertUnchangedByJoin = async (fs, path) => {
  if (path === '') return
  const stats = await statOrNull(fs, path)
  const joined = await statOrNull(fs, join(path))
  if (stats ? !isSameFile(stats, joined) : joined) {
    throw new UnsafeFilepathError(path)
  }
}

// Get the path in a file like `commondir`, or the directory it is in if there is
// no such file.
const follow = async (fs, base, content) => {
  if (!content) return base
  const path = content.trim()
  const absolute = path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path)
  await assertUnchangedByJoin(fs, absolute ? path : `${base}/${path}`)
  return resolve(base, path)
}

const resolve = (base, path) =>
  path.startsWith('/') ? join(path) : join(base, path)

const isWhole = (removal, path) =>
  removal.path === path || removal.path === `${path}/`
