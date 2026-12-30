import { STAGE } from '../commands/STAGE.js'
import { TREE } from '../commands/TREE.js'
import { WORKDIR } from '../commands/WORKDIR.js'
import { _walk } from '../commands/walk.js'
import { _writeTree } from '../commands/writeTree.js'
import { InternalError } from '../errors/InternalError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { _readObject } from '../storage/readObject.js'
import { readObjectLoose } from '../storage/readObjectLoose.js'
import { _writeObject } from '../storage/writeObject.js'

import { assertNoSymlinkInLeadingPath } from './assertNoSymlinkInLeadingPath.js'
import { join } from './join.js'
// Re-exported so existing importers (e.g. commands/stash.js) keep working.
import { acquireLock } from './lock.js'
import { posixifyPathBuffer } from './posixifyPathBuffer.js'
import { writeWorkingTreeEntry } from './writeWorkingTreeEntry.js'

export { acquireLock }

const _TreeMap = {
  stage: STAGE,
  workdir: WORKDIR,
}

// make sure filepath, blob type and blob object (from loose objects) plus oid are in sync and valid
async function checkAndWriteBlob(fs, gitdir, dir, filepath, oid = null) {
  const currentFilepath = join(dir, filepath)
  const stats = await fs.lstat(currentFilepath)
  if (!stats) throw new NotFoundError(currentFilepath)
  if (stats.isDirectory())
    throw new InternalError(
      `${currentFilepath}: file expected, but found directory`
    )

  // Look for it in the loose object directory.
  const objContent = oid
    ? await readObjectLoose({ fs, gitdir, oid })
    : undefined
  let retOid = objContent ? oid : undefined
  if (!objContent) {
    await acquireLock(currentFilepath, async () => {
      const object = stats.isSymbolicLink()
        ? await fs.readlink(currentFilepath).then(posixifyPathBuffer)
        : await fs.read(currentFilepath)

      if (object === null) throw new NotFoundError(currentFilepath)

      retOid = await _writeObject({ fs, gitdir, type: 'blob', object })
    })
  }

  return retOid
}

async function processTreeEntries({ fs, dir, gitdir, entries }) {
  // make sure each tree entry has valid oid
  async function processTreeEntry(entry) {
    if (entry.type === 'tree') {
      if (!entry.oid) {
        // Process children entries if the current entry is a tree
        const children = await Promise.all(entry.children.map(processTreeEntry))
        // Write the tree with the processed children
        entry.oid = await _writeTree({
          fs,
          gitdir,
          tree: children,
        })
        entry.mode = 0o40000 // directory
      }
    } else if (entry.type === 'blob') {
      entry.oid = await checkAndWriteBlob(
        fs,
        gitdir,
        dir,
        entry.path,
        entry.oid
      )
      entry.mode = entry.mode || 0o100644 // file
    }

    // remove path from entry.path
    entry.path = entry.path.split('/').pop()
    return entry
  }

  return Promise.all(entries.map(processTreeEntry))
}

export async function writeTreeChanges({
  fs,
  dir,
  gitdir,
  treePair, // [TREE({ ref: 'HEAD' }), 'STAGE'] would be the equivalent of `git write-tree`
}) {
  const isStage = treePair[1] === 'stage'
  const config = await GitConfigManager.get({ fs, gitdir })
  const filemode = (await config.get('core.filemode')) !== false
  const symlinks = (await config.get('core.symlinks')) !== false
  const trees = treePair.map(t => (typeof t === 'string' ? _TreeMap[t]() : t))

  const isRegularFile = mode => mode === 0o100644 || mode === 0o100755

  const changedEntries = []
  // transform WalkerEntry objects into the desired format
  const map = async (filepath, [head, stage]) => {
    if (
      filepath === '.' ||
      (await GitIgnoreManager.isIgnored({ fs, dir, gitdir, filepath }))
    ) {
      return
    }

    if (stage) {
      const type = await stage.type()
      const stageMode = await stage.mode()
      const headMode = head ? await head.mode() : undefined
      const stageOid = await stage.oid()
      const oidChanged =
        head && stageOid !== undefined && (await head.oid()) !== stageOid
      // With core.filemode=false or an unknown workdir mode (e.g. mode 0),
      // preserve tracked regular-file executable bits from the baseline tree.
      // With core.symlinks=false or an unknown workdir mode, preserve tracked
      // 120000 symlink modes when the link-text content is unedited (`!oidChanged`).
      const keepRegularMode =
        (!filemode || stage._modeUnknown) &&
        isRegularFile(headMode) &&
        isRegularFile(stageMode)
      const keepSymlinkAsPlain =
        (!symlinks || stage._modeUnknown) &&
        !oidChanged &&
        headMode === 0o120000 &&
        isRegularFile(stageMode)
      const mode =
        !isStage && (keepRegularMode || keepSymlinkAsPlain)
          ? headMode
          : stageMode
      const modeChanged = head && type === 'blob' && headMode !== mode

      if (!head || oidChanged || modeChanged) {
        changedEntries.push([head, stage])
      }
      return {
        mode,
        path: filepath,
        oid: stageOid,
        type,
      }
    }
  }

  // combine mapped entries with their parent results
  const reduce = async (parent, children) => {
    children = children.filter(Boolean) // Remove undefined entries
    if (!parent) {
      return children.length > 0 ? children : undefined
    } else {
      parent.children = children
      return parent
    }
  }

  // if parent is skipped, skip the children
  const iterate = async (walk, children) => {
    const filtered = []
    for (const child of children) {
      const [head, stage] = child
      if (isStage) {
        if (stage) {
          // for deleted file in work dir, it also needs to be added on stage
          // lstat, not exists: a symlink to a missing file is not a deletion
          if (await fs.lstat(`${dir}/${stage.toString()}`)) {
            filtered.push(child)
          } else {
            changedEntries.push([null, stage]) // record the change (deletion) while stop the iteration
          }
        }
      } else if (head) {
        // for deleted file in workdir, "stage" (workdir in our case) will be undefined
        if (!stage) {
          changedEntries.push([head, null]) // record the change (deletion) while stop the iteration
        } else {
          filtered.push(child) // workdir, tracked only
        }
      }
    }
    return filtered.length ? Promise.all(filtered.map(walk)) : []
  }

  const entries = await _walk({
    fs,
    cache: {},
    dir,
    gitdir,
    trees,
    map,
    reduce,
    iterate,
  })

  if (changedEntries.length === 0 || entries.length === 0) {
    return null // no changes found to stash
  }

  const processedEntries = await processTreeEntries({
    fs,
    dir,
    gitdir,
    entries,
  })

  const treeEntries = processedEntries.filter(Boolean).map(entry => ({
    mode: entry.mode,
    path: entry.path,
    oid: entry.oid,
    type: entry.type,
  }))

  return _writeTree({ fs, gitdir, tree: treeEntries })
}

/**
 * Writes the changes between two commits to the working tree and, with `wasStaged`, to the index.
 *
 * @param {object} args
 * @param {boolean} [args.stageDeletions = false] - with `wasStaged`, remove files the change deletes from the index
 * (cherry-pick); without it their index entries keep the parent's version (stash apply)
 * @param {boolean} [args.applyModes = true] - compare and apply entry modes (false for legacy stashes written without real modes)
 */
export async function applyTreeChanges({
  fs,
  dir,
  gitdir,
  stashCommit,
  parentCommit,
  wasStaged,
  stageDeletions = false,
  applyModes = true,
}) {
  const dirRemoved = []
  const stageUpdated = []
  const symlinks =
    (await (
      await GitConfigManager.get({ fs, gitdir })
    ).get('core.symlinks')) !== false

  // analyze the changes
  const ops = await _walk({
    fs,
    cache: {},
    dir,
    gitdir,
    trees: [TREE({ ref: parentCommit }), TREE({ ref: stashCommit })],
    map: async (filepath, [parent, stash]) => {
      if (
        filepath === '.' ||
        (await GitIgnoreManager.isIgnored({ fs, dir, gitdir, filepath }))
      ) {
        return
      }
      const type = stash ? await stash.type() : await parent.type()
      if (type !== 'tree' && type !== 'blob') {
        return
      }

      // deleted tree or blob
      if (!stash && parent) {
        const method = type === 'tree' ? 'rmdir' : 'rm'
        if (type === 'tree') dirRemoved.push(filepath)
        if (type === 'blob' && wasStaged) {
          stageUpdated.push(
            stageDeletions
              ? { filepath, deleted: true }
              : { filepath, oid: await parent.oid() } // stats is undefined: index.insert keeps the entry with the parent's oid
          )
        }
        return { method, filepath }
      }

      const oid = await stash.oid()
      const oidChanged = !parent || (await parent.oid()) !== oid
      const parentMode =
        parent && (await parent.type()) === 'blob'
          ? await parent.mode()
          : undefined
      const stashMode = await stash.mode()
      const modeChanged =
        applyModes && type === 'blob' && parent && parentMode !== stashMode
      if (oidChanged) {
        // only apply changes if changed from the parent commit or doesn't exist in the parent commit
        if (type === 'tree') {
          return { method: 'mkdir', filepath }
        } else {
          return {
            method: 'write',
            filepath,
            oid,
            mode: stashMode,
            indexMode:
              !applyModes && parentMode !== undefined ? parentMode : stashMode,
          }
        }
      } else if (modeChanged) {
        // Mode-only change: update mode without overwriting later content edits.
        return {
          method: 'chmod',
          filepath,
          oid,
          mode: stashMode,
          parentMode,
        }
      }
    },
  })

  // Snapshot index entries before chmod updates. A mode-only change keeps the
  // entry's oid and stats, so later edits on disk still show as modified.
  const indexedEntries = new Map()
  if (wasStaged && ops.some(op => op.method === 'chmod')) {
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      for (const op of ops) {
        if (op.method === 'chmod') {
          const entry = index.entriesMap.get(op.filepath)
          if (entry && entry.flags.stage === 0) {
            indexedEntries.set(op.filepath, entry)
          }
        }
      }
    })
  }

  // apply the changes to work dir
  await acquireLock(gitdir, async () => {
    for (const op of ops) {
      const currentFilepath = join(dir, op.filepath)
      switch (op.method) {
        case 'rmdir':
          // A symlinked leading directory would point the removal outside the
          // working tree, the same way it would for mkdir and write below.
          await assertNoSymlinkInLeadingPath(fs, dir, op.filepath)
          await fs.rmdir(currentFilepath)
          break
        case 'mkdir':
          // Don't mkdir through a symlinked leading path: a parent component that
          // is a symlink could otherwise redirect the directory creation outside
          // the working tree. git applies the same check (it does not follow
          // symlinks here) — see checkout.
          await assertNoSymlinkInLeadingPath(fs, dir, op.filepath)
          await fs.mkdir(currentFilepath)
          break
        case 'rm':
          await assertNoSymlinkInLeadingPath(fs, dir, op.filepath)
          await fs.rm(currentFilepath)
          break
        case 'write':
          // only writes if file is not in the removedDirs
          if (
            !dirRemoved.some(removedDir =>
              currentFilepath.startsWith(removedDir)
            )
          ) {
            const { object } = await _readObject({
              fs,
              cache: {},
              gitdir,
              oid: op.oid,
            })
            // writeWorkingTreeEntry checks the leading path and replaces the
            // destination instead of updating it. It uses lstat, so a
            // destination that is itself a symlink is removed rather than
            // written through; fs.exists follows symlinks, so a symlink to a
            // missing file would otherwise escape the working tree.
            await writeWorkingTreeEntry({
              fs,
              dir,
              filepath: op.filepath,
              mode: op.mode,
              content: object,
              fallbackToRegularFile: !symlinks,
            })
            if (wasStaged) {
              // The working tree commit may rewrite this file within the same
              // timestamp tick. Stats taken here could then match the later
              // content and hide it, so leave them empty to force a comparison.
              stageUpdated.push({
                filepath: op.filepath,
                oid: op.oid,
                stats: {
                  ctime: new Date(0),
                  mtime: new Date(0),
                  dev: 0,
                  ino: 0,
                  mode: op.indexMode,
                  uid: 0,
                  gid: 0,
                  size: 0,
                },
              })
            }
          }
          break
        case 'chmod':
          if (
            !dirRemoved.some(removedDir =>
              currentFilepath.startsWith(removedDir)
            )
          ) {
            await assertNoSymlinkInLeadingPath(fs, dir, op.filepath)
            const lstats = await fs.lstat(currentFilepath)
            if (!lstats || lstats.isDirectory()) break
            const isSymlink = lstats.isSymbolicLink()
            const currentContent = isSymlink
              ? await fs.readlink(currentFilepath).then(posixifyPathBuffer)
              : await fs.read(currentFilepath)
            if (currentContent === null) break
            const isTypeChange =
              op.mode === 0o120000 || op.parentMode === 0o120000
            if (isTypeChange) {
              const { object: baseObject } = await _readObject({
                fs,
                cache: {},
                gitdir,
                oid: op.oid,
              })
              const curBuf = Buffer.from(currentContent)
              const baseBuf = Buffer.from(baseObject)
              const matchesBase =
                curBuf.length === baseBuf.length &&
                curBuf.every((byte, i) => byte === baseBuf[i])
              if (!matchesBase) {
                break
              }
            }
            if (!isTypeChange && isSymlink) {
              break
            }
            await writeWorkingTreeEntry({
              fs,
              dir,
              filepath: op.filepath,
              mode: op.mode,
              content: currentContent,
              fallbackToRegularFile: !symlinks,
            })
            const indexed = indexedEntries.get(op.filepath)
            if (indexed && indexed.oid === op.oid) {
              stageUpdated.push({
                filepath: op.filepath,
                oid: op.oid,
                stats: { ...indexed, mode: op.mode },
              })
            }
          }
          break
      }
    }
  })

  // update the stage
  await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
    stageUpdated.forEach(({ filepath, stats, oid, deleted }) => {
      if (deleted) index.delete({ filepath })
      else index.insert({ filepath, stats, oid })
    })
  })
}
