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
import { basename } from '../utils/basename.js'
import { dirname } from '../utils/dirname.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { join } from '../utils/join.js'
import { acquireLock } from '../utils/lock.js'
import { parseLocalPath } from '../utils/parseLocalPath.js'

import { GitRefManager } from './GitRefManager.js'
import { GitShallowManager } from './GitShallowManager.js'

function toText(content) {
  if (content === null || content === undefined) return null
  return Buffer.isBuffer(content) ? content.toString('utf8') : String(content)
}

// Stat following symlinks (via the FileSystem wrapper's `_stat`, as in
// `discoverGitdir`), falling back to `lstat` for fs implementations that
// do not expose it. Returns null when the path does not exist.
async function statFollowing(fs, filepath) {
  try {
    if (fs && typeof fs._stat === 'function') {
      return await fs._stat(filepath)
    }
  } catch (_) {
    return null
  }
  try {
    return await fs.lstat(filepath)
  } catch (_) {
    return null
  }
}

function isAbsoluteGitdir(param) {
  return param.startsWith('/') || /^[a-zA-Z]:/.test(param)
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
    // A `.git` file (worktree/submodule pointer) or `.git` directory passed
    // directly, e.g. `url: '/repo/sub/.git'`. Pass the file itself to
    // `discoverGitdir` rather than looking for `.git` inside it.
    const candidateStat = await statFollowing(fs, candidate)
    if (candidateStat && candidateStat.isFile()) {
      let isPointerFile = basename(candidate) === '.git'
      if (!isPointerFile) {
        let text = null
        try {
          text = toText(await fs.read(candidate, { encoding: 'utf8' }))
        } catch (_) {
          text = null
        }
        isPointerFile = !!text && text.startsWith('gitdir:')
      }
      if (isPointerFile) {
        return discoverGitdir({ fsp: fs, dotgit: candidate })
      }
    }
    if (
      candidateStat &&
      candidateStat.isDirectory() &&
      basename(candidate) === '.git'
    ) {
      return discoverGitdir({ fsp: fs, dotgit: candidate })
    }
    // A `.git` directory or file contained in a working tree. Prefer `.git`
    // over `HEAD` to avoid identifying a repository from `HEAD` alone (e.g.
    // a working tree with a tracked root file named `HEAD`). Use a
    // symlink-following stat so a `.git` symlink to a git directory (or to a
    // pointer file) is recognized; `lstat` alone reports neither file nor
    // directory for a symlink.
    const dotgit = join(candidate, '.git')
    const dotgitStat = await statFollowing(fs, dotgit)
    if (dotgitStat && (dotgitStat.isDirectory() || dotgitStat.isFile())) {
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
    let gitdir = await GitRemoteLocal.resolveGitdir({ fs, path: localPath })
    const { refs, symrefs } = await GitRemoteLocal.listRefs({ fs, gitdir })
    // When the source is reached through a `.git` pointer file (a submodule
    // or a linked worktree), `resolveGitdir` returns the directory the file
    // points at. For a linked worktree that is the private gitdir, while
    // branch refs and objects reside in the common directory named by its
    // `commondir` file. Read shared refs from there while retaining the
    // worktree-specific HEAD, and report the common directory as the
    // gitdir so objects can be read from it.
    let normalizedPath = localPath
    if (normalizedPath.length > 1) {
      normalizedPath = normalizedPath.replace(/\/+$/, '')
      if (normalizedPath.length === 0) normalizedPath = '/'
    }
    let dotgitFile = null
    const candidateStat = await statFollowing(fs, normalizedPath)
    if (candidateStat && candidateStat.isFile()) {
      dotgitFile = normalizedPath
    } else {
      const dotgit = join(normalizedPath, '.git')
      const dotgitStat = await statFollowing(fs, dotgit)
      if (dotgitStat && dotgitStat.isFile()) {
        dotgitFile = dotgit
      }
    }
    if (dotgitFile) {
      let contents = null
      try {
        contents = toText(await fs.read(dotgitFile, { encoding: 'utf8' }))
      } catch (_) {
        contents = null
      }
      if (contents && contents.startsWith('gitdir:')) {
        const targetParam = contents.trimRight().substr(8).trim() // strip "gitdir: "
        // Absolute (POSIX `/...` or drive-letter) gitdir paths are retained
        // as-is; `join` would not reset on a leading `/`. Relative paths
        // (submodules use `../.git/modules/sub`) resolve against the
        // directory containing the `.git` file.
        const targetGitdir = isAbsoluteGitdir(targetParam)
          ? targetParam
          : join(dirname(dotgitFile), targetParam)
        let commonGitdir = targetGitdir
        const commondir = toText(
          await fs.read(join(targetGitdir, 'commondir'), {
            encoding: 'utf8',
          })
        )
        if (commondir && commondir.trim()) {
          const commondirParam = commondir.trim()
          commonGitdir = isAbsoluteGitdir(commondirParam)
            ? commondirParam
            : join(targetGitdir, commondirParam)
        }
        const commonStat = await statFollowing(fs, commonGitdir)
        if (commonStat && commonStat.isDirectory()) {
          const { refs: commonRefs, symrefs: commonSymrefs } =
            await GitRemoteLocal.listRefs({ fs, gitdir: commonGitdir })
          for (const [ref, oid] of commonRefs.entries()) {
            if (ref !== 'HEAD' && !refs.has(ref)) refs.set(ref, oid)
          }
          for (const [ref, target] of commonSymrefs.entries()) {
            if (ref !== 'HEAD' && !symrefs.has(ref)) symrefs.set(ref, target)
          }
          // Preserve the worktree-specific HEAD from the private gitdir
          // (already in `symrefs` from the initial listing); resolve its
          // oid now that the common refs are merged in.
          if (symrefs.has('HEAD') && !refs.has('HEAD')) {
            const oid = GitRemoteLocal._resolveRefName(
              symrefs.get('HEAD'),
              refs,
              symrefs
            )
            if (oid) refs.set('HEAD', oid)
          }
          gitdir = commonGitdir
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
    const sourceShallow = await GitShallowManager.read({
      fs,
      gitdir: sourceGitdir,
    })
    const shallowFilepath = join(gitdir, 'shallow')

    // Process objects (outside lock).
    const seen = new Set()
    const commitParents = new Map()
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
      if (!(await hasObject({ fs, cache, gitdir, oid }))) {
        await writeObject({ fs, gitdir, type, object })
      }
      if (type === 'commit') {
        const { tree, parent } = new GitCommit(object).headers()
        commitParents.set(oid, parent)
        if (tree) queue.push(tree)
        // A shallow commit's parents are absent from the source, so do not
        // queue them. A parent that is itself shallow is still copied.
        if (!sourceShallow.has(oid)) {
          for (const parentOid of parent) {
            queue.push(parentOid)
          }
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

    // Merge shallow boundaries and write (inside lock for atomicity).
    // Holding one acquireLock on the shallow file path from the target read
    // through the write prevents concurrent local fetches from racing: two
    // fetches that both read an empty set will each apply their additions under
    // the lock, and the second write will merge with the first fetch's changes
    // instead of overwriting them.
    await acquireLock(shallowFilepath, async function () {
      // Re-read the current target shallow boundaries directly (do not use
      // GitShallowManager.read inside this lock, as acquireLock is not
      // reentrant and the nested call would wait forever).
      const currentOids = new Set()
      try {
        const text = await fs.read(shallowFilepath, { encoding: 'utf8' })
        if (text && text.trim() !== '') {
          text
            .trim()
            .split('\n')
            .forEach(oid => currentOids.add(oid))
        }
      } catch (_) {
        // no file -> empty set
      }

      // Merge: start with current boundaries, add source boundaries seen,
      // remove boundaries whose parents were completed by this fetch.
      const oids = new Set(currentOids)
      for (const oid of sourceShallow) {
        if (seen.has(oid)) oids.add(oid)
      }
      for (const oid of [...oids]) {
        let parents = commitParents.get(oid)
        if (!parents) {
          try {
            const { type, object } = await readObject({
              fs,
              cache,
              gitdir,
              oid,
            })
            if (type !== 'commit') continue
            parents = new GitCommit(object).headers().parent
          } catch (_) {
            continue
          }
        }
        if (parents.every(parentOid => seen.has(parentOid))) {
          oids.delete(oid)
        }
      }

      // Write the result directly (do not use GitShallowManager.write inside
      // this lock, as acquireLock is not reentrant).
      if (oids.size > 0) {
        const text = [...oids].join('\n') + '\n'
        await fs.write(shallowFilepath, text, { encoding: 'utf8' })
      } else {
        await fs.rm(shallowFilepath)
      }
    })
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
