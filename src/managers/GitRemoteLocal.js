import '../typedefs.js'

import { InternalError } from '../errors/InternalError.js'
import { MissingParameterError } from '../errors/MissingParameterError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { UrlParseError } from '../errors/UrlParseError.js'
import { GitAnnotatedTag } from '../models/GitAnnotatedTag.js'
import { GitCommit } from '../models/GitCommit.js'
import { GitTree } from '../models/GitTree.js'
import { hasObject } from '../storage/hasObject.js'
import { _readObject as readObject } from '../storage/readObject.js'
import { _writeObject as writeObject } from '../storage/writeObject.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { join } from '../utils/join.js'
import { parseLocalPath } from '../utils/parseLocalPath.js'

import { GitRefManager } from './GitRefManager.js'

function toText(content) {
  if (content === null || content === undefined) return null
  return Buffer.isBuffer(content) ? content.toString('utf8') : String(content)
}

/**
 * A remote helper for repositories on the local filesystem, selected when
 * the remote url is a local path (see `parseLocalPath`) instead of an
 * `http(s)://` URL.
 *
 * Unlike `GitRemoteHTTP` there is no pack protocol to speak: `discover`
 * reads the refs directly from the source repository and `copyObjects`
 * copies the objects reachable from the wanted oids into the target
 * repository, which is what canonical git does for a local clone.
 */
export class GitRemoteLocal {
  /**
   * Returns the capabilities of the GitRemoteLocal class.
   *
   * @returns {Promise<string[]>} - An array of supported capabilities.
   */
  static async capabilities() {
    return ['discover']
  }

  /**
   * Resolves a local path to the git directory of the repository there.
   * The path may be a working tree (with a `.git` directory or file), a
   * bare repository, or a `.git` directory itself.
   *
   * @param {Object} args
   * @param {import('../models/FileSystem.js').FileSystem} args.fs - A file system implementation.
   * @param {string} args.path - The local path of the source repository.
   * @returns {Promise<string>} - The git directory of the source repository.
   * @throws {NotFoundError} - If there is no repository at the path.
   */
  static async resolveGitdir({ fs, path }) {
    if (!fs) throw new MissingParameterError('fs')
    let candidate = path
    if (candidate.length > 1) {
      candidate = candidate.replace(/\/+$/, '')
      if (candidate.length === 0) candidate = '/'
    }
    // A `.git` directory or file passed directly, or contained in a working tree.
    // Prefer `.git` over `HEAD` to avoid identifying a repository from `HEAD`
    // alone (e.g. a working tree with a tracked root file named `HEAD`).
    const dotgit = join(candidate, '.git')
    const dotgitStat = await fs.lstat(dotgit)
    if (dotgitStat && dotgitStat.isDirectory()) {
      return discoverGitdir({ fsp: fs, dotgit })
    }
    if (dotgitStat && dotgitStat.isFile()) {
      return discoverGitdir({ fsp: fs, dotgit })
    }
    // A bare repository, identified by the presence of `HEAD` without `.git`.
    // Only check for `HEAD` if no `.git` was found, to avoid identifying
    // a working tree from a root-level `HEAD` file alone.
    if (await fs.exists(join(candidate, 'HEAD'))) {
      return candidate
    }
    throw new NotFoundError(path)
  }

  /**
   * Lists the refs of a local repository, in the same shape `discover`
   * returns for an HTTP remote: every ref mapped to its oid, plus the
   * symbolic refs (including `HEAD` when it is one).
   *
   * @param {Object} args
   * @param {import('../models/FileSystem.js').FileSystem} args.fs - A file system implementation.
   * @param {string} args.gitdir - The git directory of the source repository.
   * @returns {Promise<{refs: Map<string, string>, symrefs: Map<string, string>}>}
   */
  /**
   * Resolve a ref name through the symrefs and refs maps, following
   * symbolic chains with a cycle bound. Returns the final oid if found,
   * or undefined if a cycle is detected or the ref is not resolved.
   */
  static _resolveRefName(refName, refs, symrefs) {
    let depth = 0
    let current = refName
    while (depth < 10) {
      if (refs.has(current)) return refs.get(current)
      if (symrefs.has(current)) {
        current = symrefs.get(current)
        depth++
        continue
      }
      return undefined
    }
    return undefined // cycle detected
  }

  static async listRefs({ fs, gitdir }) {
    const refs = new Map()
    const symrefs = new Map()
    // Packed refs first; loose refs below override them.
    const packed = await GitRefManager.packedRefs({ fs, gitdir })
    for (const [ref, oid] of packed) {
      refs.set(ref, oid.trim())
    }
    let loose = []
    try {
      loose = await GitRefManager.listRefs({ fs, gitdir, filepath: 'refs' })
    } catch (err) {
      loose = []
    }
    for (const name of loose) {
      const ref = `refs/${name}`
      const text = toText(
        await fs.read(join(gitdir, ref), { encoding: 'utf8' })
      )
      if (!text) continue
      const value = text.trim()
      if (value.startsWith('ref: ')) {
        const target = value.slice('ref: '.length).trim()
        symrefs.set(ref, target)
        // Resolve the target oid through the refs/symrefs maps and add to refs
        const oid = GitRemoteLocal._resolveRefName(target, refs, symrefs)
        if (oid) refs.set(ref, oid)
      } else if (/^[0-9a-f]{40}$/.test(value)) {
        refs.set(ref, value)
      }
    }
    const head = toText(
      await fs.read(join(gitdir, 'HEAD'), { encoding: 'utf8' })
    )
    if (head) {
      const value = head.trim()
      if (value.startsWith('ref: ')) {
        const target = value.slice('ref: '.length).trim()
        symrefs.set('HEAD', target)
        // Resolve the full symbolic chain and add the final oid to refs
        const oid = GitRemoteLocal._resolveRefName(target, refs, symrefs)
        if (oid) refs.set('HEAD', oid)
      } else if (/^[0-9a-f]{40}$/.test(value)) {
        refs.set('HEAD', value)
      }
    }
    return { refs, symrefs }
  }

  /**
   * Discovers references from a local repository.
   *
   * @param {Object} args
   * @param {import('../models/FileSystem.js').FileSystem} args.fs - A file system implementation.
   * @param {string} args.url - A local path or `file://` URL of the source repository.
   * @returns {Promise<Object>} - The refs, symrefs, capabilities and gitdir of the source repository.
   * @throws {UrlParseError} - If the url is not a local path.
   * @throws {NotFoundError} - If there is no repository at the path.
   */
  static async discover({ fs, url }) {
    if (!fs) throw new MissingParameterError('fs')
    const localPath = parseLocalPath(url)
    if (localPath === null) {
      throw new UrlParseError(url)
    }
    const gitdir = await GitRemoteLocal.resolveGitdir({ fs, path: localPath })
    let { refs, symrefs } = await GitRemoteLocal.listRefs({ fs, gitdir })
    // For linked worktrees, discoverGitdir returns the worktree's private gitdir,
    // but branch refs and objects reside in the common directory (identified by
    // commondir). Read shared refs from the common directory while retaining the
    // worktree-specific HEAD.
    if (localPath) {
      const dotgit = join(localPath, '.git')
      const dotgitStat = await fs.lstat(dotgit).catch(() => null)
      if (dotgitStat && dotgitStat.isFile()) {
        // Worktree: .git is a file; read the common gitdir from its content.
        const dotgitContents = await fs.read(dotgit, { encoding: 'utf8' })
        const commonGitdirParam = dotgitContents.trimRight().substr(8) // strip "gitdir: "
        let commonGitdir
        if (/^[a-zA-Z]:/.test(commonGitdirParam)) {
          commonGitdir = commonGitdirParam
        } else {
          commonGitdir = join(dirname(dotgit), commonGitdirParam)
        }
        const commonGitdirLstat = await fs.lstat(commonGitdir).catch(() => null)
        if (commonGitdirLstat && commonGitdirLstat.isDirectory()) {
          const commonRefs = await GitRemoteLocal.listRefs({ fs, gitdir: commonGitdir })
          for (const [ref, oid] of commonRefs.entries()) {
            if (!refs.has(ref)) refs.set(ref, oid)
          }
          // Preserve worktree-specific HEAD in symrefs
          const head = toText(
            await fs.read(join(gitdir, 'HEAD'), { encoding: 'utf8' })
          )
          if (head) {
            const value = head.trim()
            if (value.startsWith('ref: ') && !symrefs.has('HEAD')) {
              symrefs.set('HEAD', value.slice('ref: '.length).trim())
            }
          }
        }
      }
    }
    return {
      refs,
      symrefs,
      capabilities: new Set(),
      auth: {},
      gitdir,
    }
  }

  /**
   * Copies every object reachable from the wanted oids in the source
   * repository that the target repository does not already have.
   * Objects are read through the normal loose/packed readers (so packed
   * sources work) and written loose in the target. Submodule entries in
   * trees are not followed, since their commits live in another repository.
   *
   * @param {Object} args
   * @param {import('../models/FileSystem.js').FileSystem} args.fs - A file system implementation.
   * @param {any} [args.cache] - A cache object.
   * @param {string} args.gitdir - The git directory of the target repository.
   * @param {string} args.sourceGitdir - The git directory of the source repository.
   * @param {string[]} args.wants - The oids to copy objects reachable from.
   * @returns {Promise<void>}
   */
  static async copyObjects({ fs, cache = {}, gitdir, sourceGitdir, wants }) {
    const shallowOids = await GitShallowManager.read({ fs, gitdir: sourceGitdir })
    const seen = new Set()
    const queue = [...wants]
    while (queue.length > 0) {
      const oid = queue.pop()
      if (!oid || seen.has(oid)) continue
      seen.add(oid)
      const { type, object } = await readObject({
        fs,
        cache,
        gitdir: sourceGitdir,
        oid,
      })
      if (!await hasObject({ fs, cache, gitdir, oid })) {
        await writeObject({ fs, gitdir, type, object })
      }
      if (type === 'commit') {
        const { tree, parent } = new GitCommit(object).headers()
        if (tree) queue.push(tree)
        for (const parentOid of parent) {
          if (!shallowOids.has(parentOid)) queue.push(parentOid)
        }
      } else if (type === 'tree') {
        for (const entry of new GitTree(object).entries()) {
          if (entry.type !== 'commit') queue.push(entry.oid)
        }
      } else if (type === 'tag') {
        const { object: target } = new GitAnnotatedTag(object).headers()
        if (target) queue.push(target)
      }
    }
    await GitShallowManager.write({ fs, gitdir, oids: shallowOids })
  }

  /**
   * Local remotes have no pack protocol to connect to; fetching from one
   * uses `discover` plus `copyObjects` instead (see `src/commands/fetch.js`).
   */
  static async connect() {
    throw new InternalError(
      'GitRemoteLocal does not support the pack protocol. Use discover and copyObjects instead.'
    )
  }
}
