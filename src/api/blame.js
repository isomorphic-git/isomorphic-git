// @ts-check
import '../typedefs.js'

import { _blame } from '../commands/blame.js'
import { FileSystem } from '../models/FileSystem.js'
import { assertParameter } from '../utils/assertParameter.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { join } from '../utils/join.js'

/**
 * Find the commit that last changed each line of a file
 *
 * Like `git blame --first-parent`, this walks back from `ref` along the first parent of each commit,
 * so a line that came in through a merge is attributed to the merge commit.
 *
 * Renames are not followed: lines that are older than the file's current path are attributed to the commit that gave the file that path.
 * In a shallow clone, lines older than the fetched history are attributed to the oldest commit there is.
 * Where a line could be paired with more than one equal line, such as a blank line, the result can differ from git's.
 * It can also differ where a commit moved a large block of lines, even if every line is unique.
 * The author and committer are those recorded in the commit; `.mailmap` is not applied.
 *
 * @param {object} args
 * @param {FsClient} args.fs - a file system client
 * @param {string} [args.dir] - The [working tree](dir-vs-gitdir.md) directory path
 * @param {string} [args.gitdir=join(dir,'.git')] - [required] The [git directory](dir-vs-gitdir.md) path
 * @param {string} args.filepath - The path of the file, relative to the root of the repository
 * @param {string} [args.ref = 'HEAD'] - The commit to read the file from and to begin walking backwards through the history from
 * @param {object} [args.cache] - a [cache](cache.md) object
 *
 * @returns {Promise<Array<BlameEntry>>} Resolves to an array with one BlameEntry object per line of the file, in order
 * @see BlameEntry
 *
 * @example
 * let lines = await git.blame({
 *   fs,
 *   dir: '/tutorial',
 *   filepath: 'README.md'
 * })
 * console.log(lines)
 *
 */
export async function blame({
  fs,
  dir,
  gitdir = join(dir, '.git'),
  filepath,
  ref = 'HEAD',
  cache = {},
}) {
  try {
    assertParameter('fs', fs)
    assertParameter('gitdir', gitdir)
    assertParameter('filepath', filepath)
    assertParameter('ref', ref)

    const fsp = new FileSystem(fs)
    const updatedGitdir = await discoverGitdir({ fsp, dotgit: gitdir })
    return await _blame({
      fs: fsp,
      cache,
      gitdir: updatedGitdir,
      filepath,
      ref,
    })
  } catch (err) {
    err.caller = 'git.blame'
    throw err
  }
}
