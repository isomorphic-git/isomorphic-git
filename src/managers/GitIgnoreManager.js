import '../typedefs.js'

import ignore from 'ignore'

import { basename } from '../utils/basename.js'
import { join } from '../utils/join.js'

// I'm putting this in a Manager because I reckon it could benefit
// from a LOT of caching.
export class GitIgnoreManager {
  /**
   * Determines whether a given file is ignored based on `.gitignore` rules and exclusion files.
   *
   * @param {Object} args
   * @param {FSClient} args.fs - A file system implementation.
   * @param {string} args.dir - The working directory.
   * @param {string} [args.gitdir=join(dir, '.git')] - [required] The [git directory](dir-vs-gitdir.md) path
   * @param {string} args.filepath - The path of the file to check.
   * @returns {Promise<boolean>} - `true` if the file is ignored, `false` otherwise.
   */
  static async isIgnored(args) {
    return (await GitIgnoreManager.check(args)).ignored
  }

  /**
   * Like `isIgnored`, but also tells whether a deeper `.gitignore` re-included
   * the file that a `.gitignore` above it ignores.
   *
   * @param {Object} args
   * @param {FSClient} args.fs - A file system implementation.
   * @param {string} args.dir - The working directory.
   * @param {string} [args.gitdir=join(dir, '.git')] - [required] The [git directory](dir-vs-gitdir.md) path
   * @param {string} args.filepath - The path of the file to check.
   * @param {boolean} [args.ignoreCase=true] - Whether the rules match in any case.
   * @param {boolean} [args.followLinks=true] - Whether to read a `.gitignore` that is a symbolic link. git does not.
   * @param {Map<string, object>} [args.rules] - Keeps the rules that were read. Pass the same one to check many files without reading them again.
   * @returns {Promise<{ignored: boolean, reincluded: boolean}>}
   */
  static async check({
    fs,
    dir,
    gitdir = join(dir, '.git'),
    filepath,
    ignoreCase = true,
    followLinks = true,
    rules = new Map(),
  }) {
    // ALWAYS ignore ".git" folders.
    if (basename(filepath) === '.git') {
      return { ignored: true, reincluded: false }
    }
    // '.' is not a valid gitignore entry, so '.' is never ignored
    if (filepath === '.') return { ignored: false, reincluded: false }
    // Check and load exclusion rules from project exclude file (.git/info/exclude)
    const readExcludes = async () => {
      const excludesFile = join(gitdir, 'info', 'exclude')
      if (!(await fs.exists(excludesFile))) return ''
      return fs.read(excludesFile, 'utf8')
    }
    // Find all the .gitignore files that could affect this file
    const pairs = [
      {
        gitignore: join(dir, '.gitignore'),
        filepath,
      },
    ]
    const pieces = filepath.split('/').filter(Boolean)
    // A trailing slash marks a directory, for rules like `build/`.
    const trailingSlash = filepath.endsWith('/') ? '/' : ''
    for (let i = 1; i < pieces.length; i++) {
      const folder = pieces.slice(0, i).join('/')
      const file = pieces.slice(i).join('/') + trailingSlash
      pairs.push({
        gitignore: join(dir, folder, '.gitignore'),
        filepath: file,
      })
    }
    let ignoredStatus = false
    let reincluded = false
    for (const [index, p] of pairs.entries()) {
      let ign = rules.get(p.gitignore)
      if (!ign) {
        ign = ignore({ ignorecase: ignoreCase })
        // The patterns in .git/info/exclude are relative to the working directory,
        // so only the first pair, which holds the full filepath, can use them.
        if (index === 0) ign.add(await readExcludes())
        const stats = followLinks ? null : await fs.lstat(p.gitignore)
        if (!stats || !stats.isSymbolicLink()) {
          ign.add(await fs.read(p.gitignore, 'utf8'))
        }
        rules.set(p.gitignore, ign)
      }
      // If the parent directory is excluded, we are done.
      // "It is not possible to re-include a file if a parent directory of that file is excluded. Git doesn’t list excluded directories for performance reasons, so any patterns on contained files have no effect, no matter where they are defined."
      // source: https://git-scm.com/docs/gitignore
      // Do not use `dirname` here: it also splits a name on a backslash.
      const parentdir = p.filepath.split('/').filter(Boolean).slice(0, -1)
      if (parentdir.length > 0 && ign.ignores(`${parentdir.join('/')}/`)) {
        return { ignored: true, reincluded: false }
      }
      // If the file is currently ignored, test for UNignoring.
      if (ignoredStatus) {
        ignoredStatus = !ign.test(p.filepath).unignored
        reincluded = !ignoredStatus
      } else {
        ignoredStatus = ign.test(p.filepath).ignored
      }
    }
    return { ignored: ignoredStatus, reincluded: reincluded && !ignoredStatus }
  }
}
