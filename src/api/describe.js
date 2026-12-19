// @ts-check
import '../typedefs.js'

import { _describe } from '../commands/describe.js'
import { FileSystem } from '../models/FileSystem.js'
import { assertParameter } from '../utils/assertParameter.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { join } from '../utils/join.js'

/**
 * Give a commit a name based on the closest tag, like `git describe`
 *
 * The result is the name of the closest tag that is an ancestor of the commit. If the
 * commit is not the tagged commit itself, the name of the tag is followed by the
 * number of commits since the tag and the start of the commit's id, for example
 * `v1.2.0-14-g2414721`.
 *
 * Like `git describe`, only annotated tags are used unless `tags` is `true`.
 *
 * @param {object} args
 * @param {FsClient} args.fs - a file system client
 * @param {string} [args.dir] - The [working tree](dir-vs-gitdir.md) directory path
 * @param {string} [args.gitdir=join(dir,'.git')] - [required] The [git directory](dir-vs-gitdir.md) path
 * @param {string} [args.ref='HEAD'] - The commit to describe. Any ref or commit id.
 * @param {boolean} [args.tags=false] - Also use lightweight tags, not only annotated tags
 * @param {number} [args.abbrev=7] - How many characters of the commit id to show. Use `0` to show only the name of the tag, like `git describe --abbrev=0`. Other values below 4 are treated as 4. The id is not checked for being unique.
 * @param {boolean} [args.always=false] - If no tag can be used, return the start of the commit id and not an error
 * @param {object} [args.cache] - a [cache](cache.md) object
 *
 * @returns {Promise<string>} Resolves successfully with the description of the commit
 * @throws {NotFoundError} If there is no tag that can describe the commit, and `always` is not set
 *
 * @example
 * let description = await git.describe({ fs, dir: '/tutorial', tags: true })
 * console.log(description)
 * // v0.1.0-4-g8e2f1c0
 *
 * @example
 * // The name of the closest tag, like `git describe --tags --abbrev=0`
 * let tag = await git.describe({ fs, dir: '/tutorial', tags: true, abbrev: 0 })
 * console.log(tag)
 * // v0.1.0
 *
 */
export async function describe({
  fs,
  dir,
  gitdir = join(dir, '.git'),
  ref = 'HEAD',
  tags = false,
  abbrev = 7,
  always = false,
  cache = {},
}) {
  try {
    assertParameter('fs', fs)
    assertParameter('gitdir', gitdir)
    assertParameter('ref', ref)

    const fsp = new FileSystem(fs)
    const updatedGitdir = await discoverGitdir({ fsp, dotgit: gitdir })
    return await _describe({
      fs: fsp,
      cache,
      gitdir: updatedGitdir,
      ref,
      tags,
      abbrev,
      always,
    })
  } catch (err) {
    err.caller = 'git.describe'
    throw err
  }
}
