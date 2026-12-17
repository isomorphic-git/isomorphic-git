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
  static async isIgnored({ fs, dir, gitdir = join(dir, '.git'), filepath }) {
    // ALWAYS ignore ".git" folders.
    if (basename(filepath) === '.git') return true
    // '.' is not a valid gitignore entry, so '.' is never ignored
    if (filepath === '.') return false
    // Check and load exclusion rules from project exclude file (.git/info/exclude)
    let excludes = ''
    const excludesFile = join(gitdir, 'info', 'exclude')
    if (await fs.exists(excludesFile)) {
      excludes = await fs.read(excludesFile, 'utf8')
    }
    // Check each folder on the way to the file, and then the file itself.
    // A rule in a .gitignore deeper in the tree wins over the ones above it,
    // so a folder is ignored when the last .gitignore that matches it ignores it.
    // "It is not possible to re-include a file if a parent directory of that file is excluded. Git doesn’t list excluded directories for performance reasons, so any patterns on contained files have no effect, no matter where they are defined."
    // source: https://git-scm.com/docs/gitignore
    // So, like Git, only read the .gitignore of a folder once we know that
    // folder is not ignored.
    const pieces = filepath.split('/').filter(Boolean)
    const rules = []
    for (let end = 1; end <= pieces.length; end++) {
      const folder = pieces.slice(0, end - 1).join('/')
      const file = await fs.read(join(dir, folder, '.gitignore'), 'utf8')
      const ign = ignore()
      // The patterns in .git/info/exclude are relative to the working directory,
      // so only the first .gitignore can use them.
      if (end === 1) ign.add(excludes)
      ign.add(file)
      rules.push(ign)
      const isFile = end === pieces.length
      let ignoredStatus = false
      for (let i = 0; i < end; i++) {
        let path = pieces.slice(i, end).join('/')
        if (!isFile) path += '/'
        else if (filepath.endsWith('/')) path += '/'
        const result = rules[i].test(path)
        ignoredStatus = ignoredStatus ? !result.unignored : result.ignored
      }
      if (ignoredStatus) return true
    }
    return false
  }
}
