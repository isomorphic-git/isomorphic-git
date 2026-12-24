// @ts-check
import { _readTree } from '../commands/readTree.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { ObjectTypeError } from '../errors/ObjectTypeError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { FileSystem } from '../models/FileSystem.js'
import { GitTree } from '../models/GitTree.js'
import { _readObject } from '../storage/readObject.js'
import { assertParameter } from '../utils/assertParameter.js'
import { compareStats } from '../utils/compareStats.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { hasCrlfInIndex } from '../utils/hasCrlfInIndex.js'
import { hashObject } from '../utils/hashObject.js'
import { join } from '../utils/join.js'
import { normalizeMode } from '../utils/normalizeMode.js'
import { normalizeStats } from '../utils/normalizeStats.js'
import { posixifyPathBuffer } from '../utils/posixifyPathBuffer.js'

/**
 * Tell whether a file has been changed
 *
 * The possible resolve values are:
 *
 * | status                | description                                                                           |
 * | --------------------- | ------------------------------------------------------------------------------------- |
 * | `"ignored"`           | file ignored by a .gitignore rule                                                     |
 * | `"unmodified"`        | file unchanged from HEAD commit                                                       |
 * | `"*modified"`         | file has modifications, not yet staged                                                |
 * | `"*deleted"`          | file has been removed, but the removal is not yet staged                              |
 * | `"*added"`            | file is untracked, not yet staged                                                     |
 * | `"absent"`            | file not present in HEAD commit, staging area, or working dir                         |
 * | `"modified"`          | file has modifications, staged                                                        |
 * | `"deleted"`           | file has been removed, staged                                                         |
 * | `"added"`             | previously untracked file, staged                                                     |
 * | `"*unmodified"`       | working dir and HEAD commit match, but index differs                                  |
 * | `"*absent"`           | file not present in working dir or HEAD commit, but present in the index              |
 * | `"*undeleted"`        | file was deleted from the index, but is still in the working dir                      |
 * | `"*undeletemodified"` | file was deleted from the index, but is present with modifications in the working dir |
 *
 * @param {object} args
 * @param {FsClient} args.fs - a file system client
 * @param {string} args.dir - The [working tree](dir-vs-gitdir.md) directory path
 * @param {string} [args.gitdir=join(dir, '.git')] - [required] The [git directory](dir-vs-gitdir.md) path
 * @param {string} args.filepath - The path to the file to query
 * @param {object} [args.cache] - a [cache](cache.md) object
 * @param {boolean} [args.refresh = true] - when false, do not refresh the
 *   `.git/index` stat cache when the working-tree file's contents still match
 *   the staged blob. The call becomes read-only with respect to the index, at
 *   the cost of recomputing the SHA1 on subsequent calls for files whose
 *   stat info has drifted.
 *
 * @returns {Promise<'ignored'|'unmodified'|'*modified'|'*deleted'|'*added'|'absent'|'modified'|'deleted'|'added'|'*unmodified'|'*absent'|'*undeleted'|'*undeletemodified'>} Resolves successfully with the file's git status
 *
 * @example
 * let status = await git.status({ fs, dir: '/tutorial', filepath: 'README.md' })
 * console.log(status)
 *
 */
export async function status({
  fs: _fs,
  dir,
  gitdir = join(dir, '.git'),
  filepath,
  cache = {},
  refresh = true,
}) {
  try {
    assertParameter('fs', _fs)
    assertParameter('gitdir', gitdir)
    assertParameter('filepath', filepath)

    const fs = new FileSystem(_fs)
    const updatedGitdir = await discoverGitdir({ fsp: fs, dotgit: gitdir })
    const headTree = await getHeadTree({ fs, cache, gitdir: updatedGitdir })
    const headEntry = await getEntryAtPath({
      fs,
      cache,
      gitdir: updatedGitdir,
      tree: headTree,
      path: filepath,
    })
    const indexEntry = await GitIndexManager.acquire(
      { fs, gitdir: updatedGitdir, cache },
      async function (index) {
        for (const entry of index) {
          if (entry.path === filepath) return entry
        }
        return null
      }
    )
    const treeOid = headEntry?.oid ?? null
    const headIsSymlink = headEntry?.mode === '120000'
    const indexIsSymlink = indexEntry?.mode === 0o120000
    // .gitignore governs untracked files. A file in HEAD or in the index is
    // tracked, so canonical git keeps reporting its real state, and
    // `git check-ignore` does not match it. statusMatrix already does this.
    if (treeOid === null && indexEntry === null) {
      const ignored = await GitIgnoreManager.isIgnored({
        fs,
        gitdir: updatedGitdir,
        dir,
        filepath,
      })
      if (ignored) {
        return 'ignored'
      }
    }
    const workdirPath = join(dir, filepath)
    const stats = await fs.lstat(workdirPath)
    const workdirIsSymlink = normalizeMode(stats?.mode) === 0o120000
    const getConfig = () => GitConfigManager.get({ fs, gitdir: updatedGitdir })
    // Equal content is not enough when the entry type differs. A tracked
    // symlink that is a plain file in the working directory is a type change,
    // unless core.symlinks is false: then git checks symlinks out as plain
    // files that hold the link text.
    const matchesWorkdir = async (workdirOid, oid, isSymlink) => {
      if (workdirOid !== oid) return false
      if (workdirIsSymlink) return isSymlink
      if (!isSymlink) return true
      const config = await getConfig()
      return (await config.get('core.symlinks')) === false
    }

    const H = treeOid !== null // head
    const I = indexEntry !== null // index
    // `lstat` resolves names case-insensitively on filesystems like macOS
    // and Windows, so `ReAdMe.Md` returns the stats of `README.md`. For a
    // filepath tracked under that exact name (H or I) the leniency is what
    // core.ignorecase wants: the working copy is found. For any other
    // filepath it fabricates a file that is not there, turning 'absent'
    // into '*added', so confirm every segment exists exactly as spelled by
    // listing each parent directory.
    let W =
      stats !== null &&
      (H || I || (await hasExactCasePath({ fs, dir, filepath })))

    const getWorkdirOid = async () => {
      // With no mode from the file system there is none to compare.
      if (I && !compareStats(indexEntry, stats, stats.mode > 0)) {
        return indexEntry.oid
      } else {
        let object
        if (workdirIsSymlink) {
          object = await fs.readlink(workdirPath)
          // `add` stores the link text with forward slashes.
          if (object !== null) object = posixifyPathBuffer(object)
        } else {
          // Read through the same core.autocrlf normalisation GitWalkerFs uses,
          // so the working copy hashes to the blob that was stored. Without it a
          // CRLF checkout of an LF blob reads as modified.
          const config = await getConfig()
          const autocrlf = await config.get('core.autocrlf')
          object = await fs.read(workdirPath, {
            autocrlf,
            hasCrlfInIndex: () =>
              hasCrlfInIndex({
                fs,
                cache,
                gitdir: updatedGitdir,
                entry: indexEntry,
              }),
          })
        }
        // The entry disappeared after lstat.
        if (object === null) return null
        const workdirOid = await hashObject({
          gitdir: updatedGitdir,
          type: 'blob',
          object,
        })
        // If the oid in the index === working dir oid but stats differed update cache.
        // An intent-to-add entry is left alone: inserting it again would stage it.
        // So is a conflict entry, which inserting would resolve, and a file
        // whose mode changed, since a refresh never changes the staged mode.
        if (
          refresh &&
          I &&
          !indexEntry.flags.intentToAdd &&
          indexEntry.flags.stage === 0 &&
          indexEntry.oid === workdirOid &&
          (!(stats.mode > 0) || normalizeMode(stats.mode) === indexEntry.mode)
        ) {
          // and as long as our fs.stats aren't bad.
          // size of -1 happens over a BrowserFS HTTP Backend that doesn't serve Content-Length headers
          // (like the Karma webserver) because BrowserFS HTTP Backend uses HTTP HEAD requests to do fs.stat
          if (stats.size !== -1) {
            await GitIndexManager.acquire(
              { fs, gitdir: updatedGitdir, cache },
              async function (index) {
                // Only refresh the entry read above, if it is still there.
                if (index.entriesMap.get(filepath) !== indexEntry) return
                index.insert({
                  filepath,
                  stats: { ...normalizeStats(stats), mode: indexEntry.mode },
                  oid: workdirOid,
                })
              }
            )
          }
        }
        return workdirOid
      }
    }

    let workdirOid
    if (W && (H || I)) {
      workdirOid = await getWorkdirOid()
      // Nothing is left to hash, so the entry is missing from the workdir.
      if (workdirOid === null) W = false
    }

    if (!H && !W && !I) return 'absent' // ---
    if (!H && !W && I) return '*absent' // -A-
    if (!H && W && !I) return '*added' // --A
    if (!H && W && I) {
      // @ts-ignore
      return (await matchesWorkdir(workdirOid, indexEntry.oid, indexIsSymlink))
        ? 'added'
        : '*added' // -AA : -AB
    }
    if (H && !W && !I) return 'deleted' // A--
    if (H && !W && I) {
      // @ts-ignore
      return treeOid === indexEntry.oid ? '*deleted' : '*deleted' // AA- : AB-
    }
    if (H && W && !I) {
      return (await matchesWorkdir(workdirOid, treeOid, headIsSymlink))
        ? '*undeleted'
        : '*undeletemodified' // A-A : A-B
    }
    if (H && W && I) {
      const matchesIndex = await matchesWorkdir(
        workdirOid,
        indexEntry.oid,
        indexIsSymlink
      )
      // core.symlinks only affects workdir comparisons, not staged entry types.
      if (matchesIndex && headIsSymlink !== indexIsSymlink) return 'modified'
      if (await matchesWorkdir(workdirOid, treeOid, headIsSymlink)) {
        return matchesIndex ? 'unmodified' : '*unmodified' // AAA : ABA
      } else {
        return matchesIndex ? 'modified' : '*modified' // ABB : AAB
      }
    }
    /*
    ---
    -A-
    --A
    -AA
    -AB
    A--
    AA-
    AB-
    A-A
    A-B
    AAA
    ABA
    ABB
    AAB
    */
  } catch (err) {
    err.caller = 'git.status'
    throw err
  }
}

// Walks `filepath` segment by segment under `dir`, requiring each name to
// appear exactly as spelled in the parent directory's `readdir` listing.
// Directory listings report the case actually stored on disk even when
// `lstat` resolves names case-insensitively. Names are compared in Unicode
// normal form, since macOS may list `é` decomposed when it was passed composed.
async function hasExactCasePath({ fs, dir, filepath }) {
  const segments = filepath
    .replace(/\\/g, '/')
    .split('/')
    .filter(segment => segment !== '' && segment !== '.')
  let parent = dir
  for (const segment of segments) {
    let entries
    try {
      entries = await fs._readdir(parent)
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false
      throw err
    }
    if (!entries.some(entry => entry.normalize() === segment.normalize())) {
      return false
    }
    parent = join(parent, segment)
  }
  return true
}

async function getEntryAtPath({
  fs,
  cache,
  gitdir: updatedGitdir,
  tree,
  path,
}) {
  if (typeof path === 'string') path = path.split('/')
  const dirname = path.shift()
  for (const entry of tree) {
    if (entry.path === dirname) {
      if (path.length === 0) {
        return entry
      }
      const { type, object } = await _readObject({
        fs,
        cache,
        gitdir: updatedGitdir,
        oid: entry.oid,
      })
      if (type === 'tree') {
        const tree = GitTree.from(object)
        return getEntryAtPath({ fs, cache, gitdir: updatedGitdir, tree, path })
      }
      if (type === 'blob') {
        throw new ObjectTypeError(entry.oid, type, 'blob', path.join('/'))
      }
    }
  }
  return null
}

async function getHeadTree({ fs, cache, gitdir: updatedGitdir }) {
  // Get the tree from the HEAD commit.
  let oid
  try {
    oid = await GitRefManager.resolve({
      fs,
      gitdir: updatedGitdir,
      ref: 'HEAD',
    })
  } catch (e) {
    // Handle fresh branches with no commits
    if (e instanceof NotFoundError) {
      return []
    }
    throw e
  }
  const { tree } = await _readTree({ fs, cache, gitdir: updatedGitdir, oid })
  return tree
}
