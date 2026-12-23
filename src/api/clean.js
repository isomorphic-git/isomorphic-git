// @ts-check
import '../typedefs.js'

import { _clean } from '../commands/clean.js'
import { FileSystem } from '../models/FileSystem.js'
import { assertParameter } from '../utils/assertParameter.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { join } from '../utils/join.js'

/**
 * Remove untracked files from the working directory
 *
 * This deletes files that git has no copy of, so they cannot be restored. Use `dryRun` first to see what would be removed.
 *
 * - Tracked files are never removed, even when they have changes.
 * - Ignored files are kept, unless `ignored` or `onlyIgnored` is set. Only `.gitignore` files and `.git/info/exclude` are read: files that are ignored by a global `core.excludesFile` are seen as untracked, and are removed. As with [isIgnored](isIgnored.md), patterns like `[!a]` and `[[:alpha:]]` are not understood.
 * - Other repositories inside the working directory, bare ones too, and submodules are kept.
 * - Outside Windows, a file or directory with a backslash in its name, or a name that starts like a drive (`c:`), is kept.
 * - Throws, and removes nothing, when the index is split (`core.splitIndex`), sparse or in version 4, because not all tracked files can be read from it.
 *
 * @param {object} args
 * @param {FsClient} args.fs - a file system client
 * @param {string} args.dir - The [working tree](dir-vs-gitdir.md) directory path
 * @param {string} [args.gitdir=join(dir,'.git')] - [required] The [git directory](dir-vs-gitdir.md) path
 * @param {boolean} [args.dryRun = false] - If true, removes nothing and only returns what would be removed (`git clean -n`)
 * @param {boolean} [args.directories = false] - If true, also removes untracked directories (`git clean -d`). Always true when `filepaths` is given, like in git.
 * @param {boolean} [args.ignored = false] - If true, also removes ignored files (`git clean -x`)
 * @param {boolean} [args.onlyIgnored = false] - If true, removes ignored files and nothing else (`git clean -X`). Takes precedence over `ignored`.
 * @param {string[]} [args.filepaths] - Limit the command to these files and directories
 * @param {object} [args.cache] - a [cache](cache.md) object
 *
 * @returns {Promise<Array<string>>} Resolves successfully with the paths that were removed. The path of a directory ends with a slash, and stands for everything that was in it.
 *
 * @example
 * // see what would be removed
 * let paths = await git.clean({ fs, dir: '/tutorial', directories: true, dryRun: true })
 * console.log(paths)
 *
 * @example
 * // remove everything in the build folder that is not tracked, ignored files included
 * await git.clean({ fs, dir: '/tutorial', filepaths: ['build'], ignored: true })
 * console.log('done')
 *
 */
export async function clean({
  fs,
  dir,
  gitdir = join(dir, '.git'),
  dryRun = false,
  directories = false,
  ignored = false,
  onlyIgnored = false,
  filepaths,
  cache = {},
}) {
  try {
    assertParameter('fs', fs)
    assertParameter('dir', dir)
    assertParameter('gitdir', gitdir)
    // An empty path would match, and remove, everything.
    for (const filepath of filepaths || []) {
      assertParameter('filepaths', filepath || undefined)
    }

    const fsp = new FileSystem(fs)
    const updatedGitdir = await discoverGitdir({ fsp, dotgit: gitdir })
    return await _clean({
      fs: fsp,
      cache,
      dir: join(dir),
      gitdir: updatedGitdir,
      dotgit: gitdir,
      filepaths: filepaths ? filepaths.map(path => join(path)) : ['.'],
      directories: directories || Boolean(filepaths),
      ignored,
      onlyIgnored,
      dryRun,
    })
  } catch (err) {
    err.caller = 'git.clean'
    throw err
  }
}
