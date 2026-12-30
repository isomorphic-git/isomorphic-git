// @ts-check
import '../typedefs.js'

import { STAGE } from '../commands/STAGE.js'
import { TREE } from '../commands/TREE.js'
import { WORKDIR } from '../commands/WORKDIR.js'
import { _walk } from '../commands/walk.js'
import { CheckoutConflictError } from '../errors/CheckoutConflictError.js'
import { CommitNotFetchedError } from '../errors/CommitNotFetchedError.js'
import { InternalError } from '../errors/InternalError.js'
import { MultipleGitError } from '../errors/MultipleGitError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { GitRefManager } from '../managers/GitRefManager.js'
import { _readObject as readObject } from '../storage/readObject.js'
import { assertNoSymlinkInLeadingPath } from '../utils/assertNoSymlinkInLeadingPath.js'
import { dirname } from '../utils/dirname.js'
import { flat } from '../utils/flat.js'
import { resolveCommit } from '../utils/resolveCommit.js'
import { resolveTree } from '../utils/resolveTree.js'
import { worthWalking } from '../utils/worthWalking.js'

/**
 * @param {object} args
 * @param {import('../models/FileSystem.js').FileSystem} args.fs
 * @param {any} args.cache
 * @param {ProgressCallback} [args.onProgress]
 * @param {PostCheckoutCallback} [args.onPostCheckout]
 * @param {string} args.dir
 * @param {string} args.gitdir
 * @param {string} args.ref
 * @param {string[]} [args.filepaths]
 * @param {string} args.remote
 * @param {boolean} args.noCheckout
 * @param {boolean} [args.noUpdateHead]
 * @param {boolean} [args.dryRun]
 * @param {boolean} [args.force]
 * @param {boolean} [args.track]
 * @param {boolean} [args.restoreFromIndex]
 * @param {boolean} [args.nonBlocking]
 * @param {number} [args.batchSize]
 *
 * @returns {Promise<void>} Resolves successfully when filesystem operations are complete
 *
 */
export async function _checkout({
  fs,
  cache,
  onProgress,
  onPostCheckout,
  dir,
  gitdir,
  remote,
  ref,
  filepaths,
  noCheckout,
  noUpdateHead,
  dryRun,
  force,
  track = true,
  restoreFromIndex = false,
  nonBlocking = false,
  batchSize = 100,
}) {
  // oldOid is defined only if onPostCheckout hook is attached
  let oldOid
  if (onPostCheckout) {
    try {
      oldOid = await GitRefManager.resolve({ fs, gitdir, ref: 'HEAD' })
    } catch (err) {
      oldOid = '0000000000000000000000000000000000000000'
    }
  }

  // Get tree oid
  let oid
  try {
    oid = await GitRefManager.resolve({ fs, gitdir, ref })
    // TODO: Figure out what to do if both 'ref' and 'remote' are specified, ref already exists,
    // and is configured to track a different remote.
  } catch (err) {
    if (ref === 'HEAD' || !(err instanceof NotFoundError)) throw err
    // If `ref` doesn't exist, create a new remote tracking branch
    // Figure out the commit to checkout
    const remoteRef = `${remote}/${ref}`
    oid = await GitRefManager.resolve({
      fs,
      gitdir,
      ref: remoteRef,
    })
    if (track) {
      // Set up remote tracking branch
      const config = await GitConfigManager.get({ fs, gitdir })
      await config.set(`branch.${ref}.remote`, remote)
      await config.set(`branch.${ref}.merge`, `refs/heads/${ref}`)
      await GitConfigManager.save({ fs, gitdir, config })
    }
    // Create a new branch that points at that same commit
    await GitRefManager.writeRef({
      fs,
      gitdir,
      ref: `refs/heads/${ref}`,
      value: oid,
    })
  }

  // If `ref` is an annotated tag, use the commit it points to
  if (!noUpdateHead) {
    try {
      oid = (await resolveCommit({ fs, cache, gitdir, oid })).oid
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw new CommitNotFetchedError(ref, err.data.what)
      }
      throw err
    }
  }

  // Update working dir
  if (!noCheckout) {
    let ops
    // First pass - just analyze files (not directories) and figure out what needs to be done
    try {
      ops = await analyze({
        fs,
        cache,
        onProgress,
        dir,
        gitdir,
        ref,
        force,
        filepaths,
        restoreFromIndex,
      })
    } catch (err) {
      // Throw a more helpful error message for this common mistake.
      // Only reachable with `noUpdateHead`, otherwise the commit was already read above.
      if (err instanceof NotFoundError && err.data.what === oid) {
        throw new CommitNotFetchedError(ref, oid)
      } else {
        throw err
      }
    }

    // Report conflicts
    const conflicts = ops
      .filter(([method]) => method === 'conflict')
      .map(([method, fullpath]) => fullpath)
    if (conflicts.length > 0) {
      throw new CheckoutConflictError(conflicts)
    }

    // Collect errors
    const errors = ops
      .filter(([method]) => method === 'error')
      .map(([method, fullpath]) => fullpath)
    if (errors.length > 0) {
      throw new InternalError(errors.join(', '))
    }

    if (dryRun) {
      // Since the format of 'ops' is in flux, I really would rather folk besides myself not start relying on it
      // return ops

      if (onPostCheckout) {
        await onPostCheckout({
          previousHead: oldOid,
          newHead: oid,
          type: filepaths != null && filepaths.length > 0 ? 'file' : 'branch',
        })
      }
      return
    }

    // Second pass - execute planned changes
    // The cheapest semi-parallel solution without computing a full dependency graph will be
    // to just do ops in 4 dumb phases: delete files, delete dirs, create dirs, write files

    let count = 0
    const total = ops.length
    await GitIndexManager.acquire(
      { fs, gitdir, cache },
      async function (index) {
        await Promise.all(
          ops
            .filter(
              ([method]) =>
                method === 'delete' ||
                method === 'delete-index' ||
                method === 'update-blob-to-tree'
            )
            .map(async function ([method, fullpath]) {
              const filepath = `${dir}/${fullpath}`
              if (method === 'delete') {
                await fs.rm(filepath)
              } else if (method === 'update-blob-to-tree') {
                // Never follow a symlink in any leading path component when removing the old file.
                await assertNoSymlinkInLeadingPath(fs, dir, fullpath)
                const stats = await fs.lstat(filepath)
                if (stats && !stats.isDirectory()) {
                  await fs.rm(filepath)
                }
              }
              index.delete({ filepath: fullpath })
              if (onProgress && method !== 'update-blob-to-tree') {
                await onProgress({
                  phase: 'Updating workdir',
                  loaded: ++count,
                  total,
                })
              }
            })
        )
      }
    )

    // Note: this is cannot be done naively in parallel
    await GitIndexManager.acquire(
      { fs, gitdir, cache },
      async function (index) {
        for (const [method, fullpath] of ops) {
          if (
            method === 'rmdir' ||
            method === 'rmdir-index' ||
            method === 'update-dir-to-blob'
          ) {
            const filepath = `${dir}/${fullpath}`
            try {
              if (method === 'update-dir-to-blob') {
                // The directory is replaced by a blob, so it has to be
                // removed completely, nested directories first. A plain
                // fs.rmdir fails with ENOTEMPTY when nested directories
                // remain.
                await assertNoSymlinkInLeadingPath(fs, dir, fullpath)
                await removeDirectory(fs, filepath)
              } else if (method === 'rmdir') {
                await fs.rmdir(filepath)
              }
              index.delete({ filepath: fullpath })
              if (onProgress && method !== 'update-dir-to-blob') {
                await onProgress({
                  phase: 'Updating workdir',
                  loaded: ++count,
                  total,
                })
              }
            } catch (e) {
              if (method === 'update-dir-to-blob') {
                // A failed removal must stop the checkout: continuing would
                // modify other paths before the blob write fails.
                throw e
              }
              if (e.code === 'ENOTEMPTY') {
                console.log(
                  `Did not delete ${fullpath} because directory is not empty`
                )
              } else {
                throw e
              }
            }
          }
        }
      }
    )

    await Promise.all(
      ops
        .filter(
          ([method]) =>
            method === 'mkdir' ||
            method === 'mkdir-index' ||
            method === 'update-blob-to-tree'
        )
        .map(async function ([_, fullpath]) {
          const filepath = `${dir}/${fullpath}`
          await assertNoSymlinkInLeadingPath(fs, dir, fullpath)
          await fs.mkdir(filepath)
          if (onProgress) {
            await onProgress({
              phase: 'Updating workdir',
              loaded: ++count,
              total,
            })
          }
        })
    )

    const regularWritesByLower = collectRegularWritesByLower(ops)
    const getCollidingRegularPaths = (fullpath, mode) =>
      mode === 0o120000
        ? (regularWritesByLower.get(fullpath.toLowerCase()) || []).filter(
            p => p !== fullpath
          )
        : []

    if (nonBlocking) {
      // Filter eligible operations first
      const eligibleOps = ops.filter(
        ([method]) =>
          method === 'create' ||
          method === 'create-index' ||
          method === 'update' ||
          method === 'mkdir-index' ||
          method === 'update-dir-to-blob'
      )

      // Symlinks are written after every other entry: on a case-insensitive
      // filesystem a symlink `X` and a file `x` are one path, so creating `X`
      // while `x` is being written would redirect that write.
      const fileOps = eligibleOps.filter(([, , , mode]) => mode !== 0o120000)
      const symlinkOps = eligibleOps.filter(([, , , mode]) => mode === 0o120000)

      const config = await GitConfigManager.get({ fs, gitdir })
      const coreSymlinks = (await config.get('core.symlinks')) !== false
      const updateWorkingDirResults = await batchAllSettled(
        'Update Working Dir',
        [...fileOps, ...symlinkOps].map(
          ([method, fullpath, oid, mode, chmod]) =>
            () =>
              updateWorkingDir({ fs, cache, gitdir, dir }, [
                method,
                fullpath,
                oid,
                mode,
                chmod,
                getCollidingRegularPaths(fullpath, mode),
                !coreSymlinks,
              ])
        ),
        onProgress,
        batchSize,
        fileOps.length
      )

      await GitIndexManager.acquire(
        { fs, gitdir, cache, allowUnmerged: true },
        async function (index) {
          await batchAllSettled(
            'Update Index',
            updateWorkingDirResults.map(
              ([fullpath, oid, stats]) =>
                () =>
                  updateIndex({ index, fullpath, oid, stats })
            ),
            onProgress,
            batchSize
          )
        }
      )
    } else {
      const config = await GitConfigManager.get({ fs, gitdir })
      const coreSymlinks = (await config.get('core.symlinks')) !== false
      await GitIndexManager.acquire(
        { fs, gitdir, cache, allowUnmerged: true },
        async function (index) {
          const writes = ops.filter(
            ([method]) =>
              method === 'create' ||
              method === 'create-index' ||
              method === 'update' ||
              method === 'mkdir-index' ||
              method === 'update-dir-to-blob'
          )
          let settled = []
          // Symlinks are written after every other entry: on a case-insensitive
          // filesystem a symlink `X` and a file `x` are one path, so creating `X`
          // while `x` is being written would redirect that write.
          for (const symlinks of [false, true]) {
            settled = settled.concat(
              await Promise.allSettled(
                writes
                  .filter(([, , , mode]) => (mode === 0o120000) === symlinks)
                  .map(async function ([method, fullpath, oid, mode, chmod]) {
                    const filepath = `${dir}/${fullpath}`
                    if (method !== 'create-index' && method !== 'mkdir-index') {
                      // Don't write through a symlinked leading path: a parent component that
                      // is a symlink could otherwise redirect the write outside the working
                      // tree. git applies the same check (it does not follow symlinks here).
                      await assertNoSymlinkInLeadingPath(fs, dir, fullpath)
                      const { object } = await readObject({
                        fs,
                        cache,
                        gitdir,
                        oid,
                      })
                      await writeEntry(fs, filepath, object, {
                        dir,
                        fullpath,
                        method,
                        oid,
                        mode,
                        chmod,
                        collidingRegularPaths: getCollidingRegularPaths(
                          fullpath,
                          mode
                        ),
                        fallbackToRegularFile: !coreSymlinks,
                      })
                    }

                    const stats = await fs.lstat(filepath)
                    // We can't trust the executable bit returned by lstat on Windows,
                    // so we need to preserve this value from the TREE.
                    // TODO: Figure out how git handles this internally.
                    if (mode === 0o100755) {
                      stats.mode = 0o755
                    } else if (mode === 0o120000 && !coreSymlinks) {
                      // When core.symlinks is false, symlink fallback writes a
                      // regular file; keep the tree's 120000 mode in the index.
                      stats.mode = mode
                    } else if (!(stats.mode > 0)) {
                      // A file system without modes cannot say the bit is gone,
                      // or that the file is a symbolic link.
                      stats.mode = mode
                    }
                    // Submodules are present in the git index but use a unique mode different from trees
                    if (method === 'mkdir-index') {
                      stats.mode = 0o160000
                    }
                    index.insert({
                      filepath: fullpath,
                      stats,
                      oid,
                    })
                    if (onProgress) {
                      await onProgress({
                        phase: 'Updating workdir',
                        loaded: ++count,
                        total,
                      })
                    }
                  })
              )
            )
          }
          const rejections = []
          for (const result of settled) {
            if (result.status === 'rejected') {
              rejections.push(result.reason)
              // eslint-disable-next-line no-console
              console.error(
                '[isomorphic-git checkout] task rejected:',
                result.reason?.stack ?? result.reason
              )
            }
          }
          if (rejections.length > 0) {
            throw new MultipleGitError(rejections)
          }
        }
      )
    }

    if (onPostCheckout) {
      await onPostCheckout({
        previousHead: oldOid,
        newHead: oid,
        type: filepaths != null && filepaths.length > 0 ? 'file' : 'branch',
      })
    }
  }

  // Update HEAD
  if (!noUpdateHead) {
    const fullRef = await GitRefManager.expand({ fs, gitdir, ref })
    if (fullRef.startsWith('refs/heads')) {
      await GitRefManager.writeSymbolicRef({
        fs,
        gitdir,
        ref: 'HEAD',
        value: fullRef,
      })
    } else {
      // detached head
      await GitRefManager.writeRef({ fs, gitdir, ref: 'HEAD', value: oid })
    }
  }
}

async function analyze({
  fs,
  cache,
  onProgress,
  dir,
  gitdir,
  ref,
  force,
  filepaths,
  restoreFromIndex,
}) {
  let count = 0
  let configPromise
  let filemode
  let symlinks
  // Shared by the ignore checks, which read the index at most once.
  const ignoreCache = {}
  // Shared by the checks for a file in HEAD, which read each tree once.
  const headTrees = new Map()
  const getConfig = async () => {
    if (!configPromise) {
      configPromise = GitConfigManager.get({ fs, gitdir })
    }
    return configPromise
  }
  const getFilemode = async () => {
    if (filemode === undefined) {
      filemode = Boolean(await (await getConfig()).get('core.filemode'))
    }
    return filemode
  }
  const getSymlinks = async () => {
    if (symlinks === undefined) {
      symlinks = (await (await getConfig()).get('core.symlinks')) !== false
    }
    return symlinks
  }
  const ops = await _walk({
    fs,
    cache,
    dir,
    gitdir,
    trees: [restoreFromIndex ? STAGE() : TREE({ ref }), WORKDIR(), STAGE()],
    map: async function (fullpath, [commit, workdir, stage]) {
      if (fullpath === '.') return
      // match against base paths
      if (filepaths && !filepaths.some(base => worthWalking(fullpath, base))) {
        return null
      }
      // Emit progress event
      if (onProgress) {
        await onProgress({ phase: 'Analyzing workdir', loaded: ++count })
      }

      // This is a kind of silly pattern but it worked so well for me in the past
      // and it makes intuitively demonstrating exhaustiveness so *easy*.
      // This checks for the presence and/or absence of each of the 3 entries,
      // converts that to a 3-bit binary representation, and then handles
      // every possible combination (2^3 or 8 cases) with a lookup table.
      const key = [!!stage, !!commit, !!workdir].map(Number).join('')
      switch (key) {
        // Impossible case.
        case '000':
          return
        // Ignore workdir files that are not tracked and not part of the new commit.
        case '001':
          // OK, make an exception for explicitly named files.
          if (
            !restoreFromIndex &&
            force &&
            filepaths &&
            filepaths.includes(fullpath)
          ) {
            return ['delete', fullpath]
          }
          // Marker to detect untracked children in `reduce`. Filtered out
          // before the ops are returned.
          return ['untracked', fullpath]
        // New entries
        case '010': {
          switch (await commit.type()) {
            case 'tree': {
              return ['mkdir', fullpath]
            }
            case 'blob': {
              return [
                'create',
                fullpath,
                await commit.oid(),
                await commit.mode(),
              ]
            }
            case 'commit': {
              return [
                'mkdir-index',
                fullpath,
                await commit.oid(),
                await commit.mode(),
              ]
            }
            default: {
              return [
                'error',
                `new entry Unhandled type ${await commit.type()}`,
              ]
            }
          }
        }
        // New entries but there is already something in the workdir there.
        case '011': {
          switch (`${await commit.type()}-${await workdir.type()}`) {
            case 'tree-tree': {
              return // noop
            }
            case 'tree-blob':
            case 'blob-tree': {
              return ['conflict', fullpath]
            }
            case 'blob-blob': {
              // Like git, an untracked file that .gitignore ignores may be
              // overwritten. Only checked when it would otherwise conflict,
              // and strictly: the answer is "ignored" only if git agrees.
              // A file in HEAD was only removed from the index (`git rm
              // --cached`), so git still protects it.
              const overwrite = async () =>
                force ||
                ((await GitIgnoreManager.isIgnored({
                  fs,
                  dir,
                  gitdir,
                  filepath: fullpath,
                  strict: true,
                  cache: ignoreCache,
                })) &&
                  !(await mayBeInHead({
                    fs,
                    cache,
                    gitdir,
                    filepath: fullpath,
                    trees: headTrees,
                  })))
              // Is the incoming file different?
              if ((await commit.oid()) !== (await workdir.oid())) {
                if (await overwrite()) {
                  return [
                    'update',
                    fullpath,
                    await commit.oid(),
                    await commit.mode(),
                    // Replace the file, like git. Writing to it would also
                    // change any other file that is a hard link to it.
                    true,
                  ]
                } else {
                  return ['conflict', fullpath]
                }
              } else {
                // Is the incoming file a different mode?
                if ((await commit.mode()) !== (await workdir.mode())) {
                  if (await overwrite()) {
                    return [
                      'update',
                      fullpath,
                      await commit.oid(),
                      await commit.mode(),
                      true,
                    ]
                  } else {
                    return ['conflict', fullpath]
                  }
                } else {
                  return [
                    'create-index',
                    fullpath,
                    await commit.oid(),
                    await commit.mode(),
                  ]
                }
              }
            }
            case 'commit-tree': {
              // TODO: submodule
              // We'll ignore submodule directories for now.
              // Users prefer we not throw an error for lack of submodule support.
              // gitlinks
              return
            }
            case 'commit-blob': {
              // TODO: submodule
              // But... we'll complain if there is a *file* where we would
              // put a submodule if we had submodule support.
              return ['conflict', fullpath]
            }
            default: {
              return ['error', `new entry Unhandled type ${commit.type}`]
            }
          }
        }
        // Something in stage but not in the commit OR the workdir.
        // Note: I verified this behavior against canonical git.
        case '100': {
          return ['delete-index', fullpath]
        }
        // Deleted entries
        // TODO: How to handle if stage type and workdir type mismatch?
        case '101': {
          switch (await stage.type()) {
            case 'tree': {
              if (workdir && (await workdir.type()) !== 'tree') {
                return ['rmdir-index', fullpath, 'workdir-not-tree']
              }
              return ['rmdir-index', fullpath]
            }
            case 'blob': {
              // Git checks that the workdir.oid === stage.oid before deleting file
              if ((await stage.oid()) !== (await workdir.oid())) {
                if (force) {
                  return ['delete', fullpath]
                } else {
                  return ['conflict', fullpath]
                }
              } else {
                return ['delete', fullpath]
              }
            }
            case 'commit': {
              return ['rmdir-index', fullpath]
            }
            default: {
              return [
                'error',
                `delete entry Unhandled type ${await stage.type()}`,
              ]
            }
          }
        }
        /* eslint-disable no-fallthrough */
        // File missing from workdir
        case '110':
        // Possibly modified entries
        case '111': {
          /* eslint-enable no-fallthrough */
          switch (`${await stage.type()}-${await commit.type()}`) {
            case 'tree-tree': {
              return
            }
            case 'blob-blob': {
              // If the file hasn't changed, there is no need to do anything.
              // Existing file modifications in the workdir can be be left as is.
              if (
                (await stage.oid()) === (await commit.oid()) &&
                (await stage.mode()) === (await commit.mode()) &&
                !force
              ) {
                return
              }

              // Check for local changes that would be lost
              if (workdir) {
                // Note: canonical git only compares with the stage. But we're smart enough
                // to compare to the stage AND the incoming commit.
                if (
                  (await workdir.oid()) !== (await stage.oid()) &&
                  (await workdir.oid()) !== (await commit.oid())
                ) {
                  if (force) {
                    return [
                      'update',
                      fullpath,
                      await commit.oid(),
                      await commit.mode(),
                      (await commit.mode()) !== (await workdir.mode()),
                    ]
                  } else {
                    return ['conflict', fullpath]
                  }
                }
              } else if (force) {
                return [
                  'update',
                  fullpath,
                  await commit.oid(),
                  await commit.mode(),
                  (await commit.mode()) !== (await stage.mode()),
                ]
              }
              const commitMode = await commit.mode()
              const stageMode = await stage.mode()
              const workdirMode = workdir ? await workdir.mode() : undefined
              const workdirIsLink =
                workdirMode !== undefined && workdirMode >> 12 === 0b1010
              const commitIsLink = commitMode >> 12 === 0b1010
              const isTypeChange =
                workdirMode !== undefined &&
                workdirIsLink !== commitIsLink &&
                (!commitIsLink || (await getSymlinks()))
              const isFilemodeMismatch =
                workdirMode !== undefined &&
                !workdir._modeUnknown &&
                !workdirIsLink &&
                !commitIsLink &&
                (await getFilemode()) &&
                workdirMode !== commitMode
              // Has file mode changed? (With force, also reset unstaged workdir mode/type edits.)
              if (
                commitMode !== stageMode ||
                (force && (isTypeChange || isFilemodeMismatch))
              ) {
                return [
                  'update',
                  fullpath,
                  await commit.oid(),
                  commitMode,
                  true,
                ]
              }
              // TODO: HANDLE SYMLINKS
              // Has the file content changed?
              if ((await commit.oid()) !== (await stage.oid())) {
                return [
                  'update',
                  fullpath,
                  await commit.oid(),
                  await commit.mode(),
                  false,
                ]
              } else {
                return
              }
            }
            case 'tree-blob': {
              // An ancestor visited only to reach selected descendants must
              // not replace the entire directory, even in a forced checkout.
              if (!isPathWithinSelection(fullpath, filepaths)) {
                return ['conflict', fullpath]
              }
              // The index describes a tree, but the workdir might have been
              // replaced by a symlink (or another non-directory entry).
              if (workdir && (await workdir.type()) !== 'tree') {
                return ['conflict', fullpath]
              }
              return [
                'update-dir-to-blob',
                fullpath,
                await commit.oid(),
                await commit.mode(),
              ]
            }
            case 'blob-tree': {
              // An ancestor visited only to reach selected descendants must
              // not replace the file or drop its index entry unless selected.
              if (!isPathWithinSelection(fullpath, filepaths)) {
                return ['conflict', fullpath]
              }
              // A file replaced by a directory discards workdir modifications,
              // so protect local changes like the blob-blob case does.
              if (workdir && !force) {
                const workdirMode = await workdir.mode()
                const stageMode = await stage.mode()
                if (
                  (await workdir.oid()) !== (await stage.oid()) ||
                  (workdirMode >> 12 === 0b1010) !==
                    (stageMode >> 12 === 0b1010) ||
                  ((await getFilemode()) && workdirMode !== stageMode)
                ) {
                  return ['conflict', fullpath]
                }
              }
              return ['update-blob-to-tree', fullpath]
            }
            case 'commit-commit': {
              return [
                'mkdir-index',
                fullpath,
                await commit.oid(),
                await commit.mode(),
              ]
            }
            default: {
              return [
                'error',
                `update entry Unhandled type ${await stage.type()}-${await commit.type()}`,
              ]
            }
          }
        }
      }
    },
    // Modify the default flat mapping
    reduce: async function (parent, children) {
      children = flat(children)
      if (!parent) {
        return children
      } else if (
        parent &&
        (parent[0] === 'rmdir' || parent[0] === 'update-dir-to-blob')
      ) {
        // Replacing a tracked directory with a file would delete untracked
        // children, so report a conflict unless the checkout is forced.
        if (
          parent[0] === 'update-dir-to-blob' &&
          !force &&
          children.some(
            ([method, , workdirType]) =>
              method === 'untracked' ||
              (method === 'rmdir-index' && workdirType === 'workdir-not-tree')
          )
        ) {
          children.push(['conflict', parent[1]])
          return children
        }
        children.push(parent)
        return children
      } else {
        children.unshift(parent)
        return children
      }
    },
  })
  // Internal markers are not operations.
  return ops.filter(([method]) => method !== 'untracked')
}

/**
 * Returns true if `fullpath` is unselected-free (no `filepaths` filter) or matches/lies under
 * any requested checkout path rather than being traversed solely as an ancestor directory.
 *
 * @param {string} fullpath
 * @param {string[] | undefined} filepaths
 * @returns {boolean}
 */
function isPathWithinSelection(fullpath, filepaths) {
  if (!filepaths) return true
  return filepaths.some(base => {
    const root = base && base.replace(/\/$/, '')
    return (
      !root ||
      root === '.' ||
      fullpath === root ||
      fullpath.startsWith(`${root}/`)
    )
  })
}

/**
 * Remove a directory and everything inside it, deepest directories first.
 *
 * @param {import('../models/FileSystem.js').FileSystem} fs
 * @param {string} dir - absolute path of the directory to remove
 */
async function removeDirectory(fs, dir) {
  // Never read through a symbolic link, including the removal root.
  const root = await fs.lstat(dir)
  if (!root) return
  if (root.isSymbolicLink() || !root.isDirectory()) {
    throw new CheckoutConflictError([dir])
  }
  const entries = await fs.readdir(dir)
  for (const entry of entries) {
    const fullpath = `${dir}/${entry}`
    const stats = await fs.lstat(fullpath)
    if (stats.isDirectory()) {
      await removeDirectory(fs, fullpath)
    } else {
      await fs.rm(fullpath)
    }
  }
  await fs.rmdir(dir)
}

async function updateIndex({ index, fullpath, stats, oid }) {
  try {
    index.insert({
      filepath: fullpath,
      stats,
      oid,
    })
  } catch (e) {
    console.warn(`Error inserting ${fullpath} into index:`, e)
  }
}
async function updateWorkingDir(
  { fs, cache, gitdir, dir },
  [
    method,
    fullpath,
    oid,
    mode,
    chmod,
    collidingRegularPaths,
    fallbackToRegularFile,
  ]
) {
  const filepath = `${dir}/${fullpath}`
  if (method !== 'create-index' && method !== 'mkdir-index') {
    await assertNoSymlinkInLeadingPath(fs, dir, fullpath)
    const { object } = await readObject({ fs, cache, gitdir, oid })
    await writeEntry(fs, filepath, object, {
      dir,
      fullpath,
      method,
      oid,
      mode,
      chmod,
      collidingRegularPaths,
      fallbackToRegularFile,
    })
  }
  const stats = await fs.lstat(filepath)
  if (mode === 0o100755) {
    stats.mode = 0o755
  } else if (mode === 0o120000 && fallbackToRegularFile) {
    stats.mode = mode
  } else if (!(stats.mode > 0)) {
    // A file system without modes cannot say the bit is gone, or that the
    // file is a symbolic link.
    stats.mode = mode
  }
  if (method === 'mkdir-index') {
    stats.mode = 0o160000
  }
  return [fullpath, oid, stats]
}

function collectRegularWritesByLower(ops) {
  const byLower = new Map()
  for (const [method, fullpath, , mode] of ops) {
    if (
      (method === 'create' ||
        method === 'update' ||
        method === 'update-dir-to-blob') &&
      mode !== 0o120000
    ) {
      const lower = fullpath.toLowerCase()
      const list = byLower.get(lower) || []
      list.push(fullpath)
      byLower.set(lower, list)
    }
  }
  return byLower
}

/**
 * Return true if any path in `others` (which has the same case-folded name as
 * `fullpath`) maps to the same on-disk entry on this filesystem.
 */
async function sharesDestinationOnDisk(fs, dir, fullpath, others) {
  const partsA = fullpath.split('/')
  for (const other of others) {
    const partsB = other.split('/')
    if (partsA.length !== partsB.length) continue
    let prefix = dir
    let distinct = true
    for (let i = 0; i < partsA.length; i++) {
      if (partsA[i] !== partsB[i]) {
        const names = await fs.readdir(prefix)
        if (!names.includes(partsA[i]) || !names.includes(partsB[i])) {
          distinct = false
          break
        }
      }
      prefix = `${prefix}/${partsA[i]}`
    }
    if (!distinct) return true
  }
  return false
}

/**
 * Write a blob to the working tree. An old entry that must not be written to or
 * through is moved out of the way first, and put back if the write fails.
 */
async function writeEntry(
  fs,
  filepath,
  object,
  {
    dir,
    fullpath,
    method,
    oid,
    mode,
    chmod,
    collidingRegularPaths,
    fallbackToRegularFile,
  }
) {
  const write = async () => {
    if (mode === 0o100644) {
      // regular file
      await fs.write(filepath, object)
    } else if (mode === 0o100755) {
      // executable file
      await fs.write(filepath, object, { mode: 0o777 })
    } else if (mode === 0o120000) {
      // symlink
      try {
        await fs.writelink(filepath, object)
      } catch (err) {
        if (
          fallbackToRegularFile &&
          (err.code === 'EPERM' ||
            err.code === 'ENOTSUP' ||
            err.code === 'ENOSYS' ||
            err.code === 'EACCES')
        ) {
          const dest = await fs.lstat(filepath)
          if (
            (dest && dest.isSymbolicLink()) ||
            (collidingRegularPaths &&
              collidingRegularPaths.length > 0 &&
              (await sharesDestinationOnDisk(
                fs,
                dir,
                fullpath,
                collidingRegularPaths
              )))
          ) {
            throw err
          }
          await fs.write(filepath, object)
        } else {
          throw err
        }
      }
    } else {
      throw new InternalError(
        `Invalid mode 0o${mode.toString(8)} detected in blob ${oid}`
      )
    }
  }
  const stats = await fs.lstat(filepath)
  if (!stats) return write()

  let restore
  let backup
  if (stats.isSymbolicLink()) {
    // On a case-insensitive filesystem a tracked symlink whose name differs only
    // in case (`X` for `x`) can already sit at the destination of a file. Replace
    // it, so the file is written in its place instead of through it. A new
    // symlink only replaces one that the checkout updates.
    if (mode === 0o120000 && method !== 'update') return write()
    const target = await fs.readlink(filepath)
    restore = () => fs.writelink(filepath, target)
    await fs.rm(filepath)
  } else {
    // Note: the mode option of fs.write only works when creating files, not
    // updating them. Since the `fs` plugin may not expose `chmod`, replacing the
    // file is our only option.
    if (!chmod) return write()
    // On a case-insensitive filesystem, don't remove a regular file written by
    // another case-colliding entry before failing the symlink write with EEXIST.
    if (
      mode === 0o120000 &&
      collidingRegularPaths &&
      collidingRegularPaths.length > 0 &&
      (await sharesDestinationOnDisk(fs, dir, fullpath, collidingRegularPaths))
    ) {
      return write()
    }
    const random = Math.random().toString(36).slice(2)
    backup = `${dirname(filepath)}/.isomorphic-git-${random}`
    if (await fs.rename(filepath, backup)) {
      restore = () => fs.rename(backup, filepath)
    } else {
      backup = undefined
      const content = await fs.read(filepath)
      restore = () => fs.write(filepath, content, { mode: stats.mode & 0o777 })
      await fs.rm(filepath)
    }
  }
  try {
    await write()
    if (backup) await fs.rm(backup)
  } catch (err) {
    try {
      // The failed write may have left a part of the new file.
      await fs.rm(filepath)
      await restore()
    } catch (_) {
      // Report why the write failed, not this.
    }
    throw err
  }
}

/**
 * Whether HEAD has something at `filepath`, or a file where one of its folders
 * would be. Case is ignored: on a case-insensitive filesystem a name in another
 * case is the same file. Also true when HEAD cannot tell: it has no commit yet
 * (as in a clone), or one of its objects is missing. `trees` keeps what was
 * read, so calls that share it read each tree once.
 */
async function mayBeInHead({ fs, cache, gitdir, filepath, trees }) {
  const readTree = oid => {
    if (!trees.has(oid)) {
      trees.set(oid, resolveTree({ fs, cache, gitdir, oid }))
    }
    return trees.get(oid)
  }
  try {
    if (!trees.has('HEAD')) {
      trees.set('HEAD', GitRefManager.resolve({ fs, gitdir, ref: 'HEAD' }))
    }
    // More than one when folders differ only in case.
    let oids = [await trees.get('HEAD')]
    for (const name of filepath.toLowerCase().split('/')) {
      const entries = (await Promise.all(oids.map(readTree)))
        .flatMap(({ tree }) => tree.entries())
        .filter(({ path }) => path.toLowerCase() === name)
      if (entries.length === 0) return false
      if (entries.some(({ type }) => type !== 'tree')) return true
      // Without duplicates, which could double at every level.
      oids = [...new Set(entries.map(({ oid }) => oid))]
    }
    return true
  } catch (err) {
    return true
  }
}

async function batchAllSettled(
  operationName,
  tasks,
  onProgress,
  batchSize,
  // No batch spans this index, so the tasks from it on only start once every
  // task before it has settled.
  startBatchAt = tasks.length
) {
  const results = []
  const rejections = []
  for (let i = 0, end; i < tasks.length; i = end) {
    end = Math.min(
      i + batchSize,
      i < startBatchAt ? startBatchAt : tasks.length
    )
    const batch = tasks.slice(i, end).map(task => task())
    const batchResults = await Promise.allSettled(batch)
    batchResults.forEach(result => {
      if (result.status === 'fulfilled') {
        results.push(result.value)
      } else {
        rejections.push(result.reason)
        // eslint-disable-next-line no-console
        console.error(
          `[isomorphic-git ${operationName}] task rejected:`,
          result.reason?.stack ?? result.reason
        )
      }
    })
    if (onProgress) {
      await onProgress({
        phase: 'Updating workdir',
        loaded: i + batch.length,
        total: tasks.length,
      })
    }
  }

  if (rejections.length > 0) {
    throw new MultipleGitError(rejections)
  }
  return results
}
