// @ts-check
import '../typedefs.js'

import { TREE } from '../commands/TREE.js'
import { _walk } from '../commands/walk.js'
import { IndexResetError } from '../errors/IndexResetError.js'
import { NotFoundError } from '../errors/NotFoundError.js'
import { ObjectTypeError } from '../errors/ObjectTypeError.js'
import { GitConfigManager } from '../managers/GitConfigManager.js'
import { GitIgnoreManager } from '../managers/GitIgnoreManager.js'
import { GitIndexManager } from '../managers/GitIndexManager.js'
import { FileSystem } from '../models/FileSystem.js'
import { GitWalkerFs } from '../models/GitWalkerFs.js'
import { _readObject } from '../storage/readObject.js'
import { assertParameter } from '../utils/assertParameter.js'
import { compareStrings } from '../utils/compareStrings.js'
import { convertCrlfToLf } from '../utils/convertCrlfToLf.js'
import { discoverGitdir } from '../utils/discoverGitdir.js'
import { hashObject } from '../utils/hashObject.js'
import { join } from '../utils/join.js'
import { writeWorkingTreeEntry } from '../utils/writeWorkingTreeEntry.js'

const GITLINK = 0o160000
const SYMLINK = 0o120000
// The state other commands leave when they stop on a conflict.
const OTHER_COMMANDS = [
  'REBASE_HEAD',
  'rebase-merge',
  'rebase-apply',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'SQUASH_MSG',
]
// The errors of a file system that cannot make symlinks.
const NO_SYMLINKS = ['ENOSYS', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP']
const ZERO_STATS = {
  ctimeSeconds: 0,
  ctimeNanoseconds: 0,
  mtimeSeconds: 0,
  mtimeNanoseconds: 0,
  dev: 0,
  ino: 0,
  uid: 0,
  gid: 0,
  size: 0,
}

/**
 * Abort a merge in progress.
 *
 * Does what `git merge --abort` (`git reset --merge`) does: it resets the index and the working tree to `commit`, path by path.
 *
 * - It throws `NotFoundError` if no merge is in progress: there is no `MERGE_HEAD` (written by git's merge), and either no conflicted path (isomorphic-git's merge writes no `MERGE_HEAD`, only conflicts) or the state of another command that stopped on a conflict (`REBASE_HEAD`, `rebase-merge`, `rebase-apply`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `SQUASH_MSG`). Conflicts left by `git stash pop` or `git checkout -m` leave no such state and can't be told from an isomorphic-git merge; and an isomorphic-git merge whose conflicts are all resolved can no longer be aborted.
 * - It throws `IndexResetError` (`data.reason` `'autostash'`) if git started the merge with `--autostash`: git applies the stash in `MERGE_AUTOSTASH` after the reset, which isomorphic-git cannot do.
 * - A path whose index entry is the same as in `commit` is left alone, with any changes it has on disk.
 * - A conflicted path is reset to `commit`, or deleted if `commit` does not have it, whatever is on disk.
 * - Any other path whose index entry differs from `commit` is reset to `commit` (or deleted, also a new file staged during the merge) if its file on disk is up to date with its index entry, or is missing. Otherwise it throws `IndexResetError` (`'modified'`). "Up to date" compares the content, always (equal stats can hide an edit made in the same second), read as `status` reads it (`core.autocrlf`; a file with CRLF line endings whose LF form matches also counts), and the executable bit where the file system and `core.filemode` tell it. For a symlink, a file holding its target (its bytes, unconverted) also counts, where `core.symlinks` is false or the file system has no symlinks. For a submodule, a folder.
 * - A file of `commit` that is in neither the index nor `commit`'s place on disk is written. If an untracked file is in its way (or in the way of one of its folders), it throws `IndexResetError` (`'untracked'`), unless the file is ignored (by a pattern matching the name on disk, in the same case).
 * - A folder in the way of a file of `commit` is removed if it only holds ignored files and files being deleted (a file of the index is never removed as ignored). Otherwise it throws `IndexResetError` (`'untracked'`, or `'modified'` for a file of the index), or (`'nested'`) if it holds a `.git` or a git folder (a folder with `HEAD`, `objects` and `refs`, such as this repository's, however its path is spelled).
 * - On a case-insensitive disk, a file found under another spelling counts as a file being deleted only if the folder listings lead both names to the same file (the exact name first, else the only one equal ignoring case and Unicode form). Never by its stats. A path it keeps that is on disk the same file as a path it changes, or as a file it removes from the way of one, throws `IndexResetError` (`'case'`).
 * - Folders left empty by a deletion are removed, also when the file was already gone.
 * - Submodules: only the index entry changes, and the folder is made if it is missing. Nothing inside a folder that holds a `.git`, or inside a git folder (such as this repository's), is written or deleted: such a path throws `IndexResetError` (`'nested'`). Submodule folders are made after the files, as git makes them.
 * - A symlink is never followed. A path below a symlink is never deleted on disk (only its index entry is dropped). Where the file system can't make symlinks, a symlink is written as a file holding its target, as git does with `core.symlinks` false. A file is always replaced, never written in place (another hard link to it keeps its content). A path outside the sparse checkout that is not on disk only changes in the index.
 * - All the checks run, and every blob to write is read, before anything is written. If one fails, nothing changes. Then come the deletions, the removal of the emptied folders, the writes, and the index.
 * - Finally `MERGE_MSG`, `MERGE_MODE`, `AUTO_MERGE` and `MERGE_RR` are removed (an error there does not fail the abort, as in git), and `MERGE_HEAD` last.
 *
 * Differences from git: a file whose stats changed but whose content did not does not block the abort (git blocks it until `git status` refreshes the index). As in the rest of isomorphic-git, `.gitattributes` (`eol`, `text`, filters), `core.excludesFile` and the system git config are not read, and written files get no line-ending conversion. If a write fails half-way, running it again may refuse, as git does. It refuses, where git would go on: to change a path below a symlink or a file when the index entry of that path is not conflicted, to write a file of `commit` below an ignored file, and to write or delete anything inside a folder that holds a `.git`.
 *
 * **WARNING:** Running git merge with non-trivial uncommitted changes is discouraged: while possible, it may leave you in a state that is hard to back out of in the case of a conflict.
 * A file you staged before the merge, that is not in `commit`, is deleted, as git does (its content is still in the object store).
 *
 * @param {object} args
 * @param {FsClient} args.fs - a file system implementation
 * @param {string} args.dir - The [working tree](dir-vs-gitdir.md) directory path
 * @param {string} [args.gitdir=join(dir, '.git')] - [required] The [git directory](dir-vs-gitdir.md) path
 * @param {string} [args.commit='HEAD'] - commit to reset the index and worktree to, defaults to HEAD
 * @param {object} [args.cache] - a [cache](cache.md) object
 *
 * @returns {Promise<void>} Resolves successfully once the git index has been updated
 *
 */
export async function abortMerge({
  fs: _fs,
  dir,
  gitdir = join(dir, '.git'),
  commit = 'HEAD',
  cache = {},
}) {
  try {
    assertParameter('fs', _fs)
    assertParameter('dir', dir)
    assertParameter('gitdir', gitdir)

    const fs = new FileSystem(_fs)
    const updatedGitdir = await discoverGitdir({ fsp: fs, dotgit: gitdir })
    const has = file => fs.exists(`${updatedGitdir}/${file}`)

    await GitIndexManager.acquire(
      { fs, gitdir: updatedGitdir, cache },
      async function (index) {
        const refuse = (path, reason) => {
          throw new IndexResetError(path, reason)
        }
        // A merge is in progress: git's merge wrote MERGE_HEAD, or
        // isomorphic-git's merge (which writes none) left conflicts. Not
        // conflicts another command left with its own state.
        if (!(await has('MERGE_HEAD'))) {
          let other
          for (const file of OTHER_COMMANDS) {
            if (!other && (await has(file))) other = file
          }
          if (index.unmergedPaths.length === 0 || other) {
            throw new NotFoundError(
              `a merge to abort (MERGE_HEAD missing${
                other ? `, and ${other} shows another command in progress` : ''
              })`
            )
          }
        }
        // git applies the stash after the reset. isomorphic-git cannot apply
        // a stash git made, so refuse before changing anything.
        if (await has('MERGE_AUTOSTASH')) refuse('MERGE_AUTOSTASH', 'autostash')

        // Every file, symlink and submodule of `commit`.
        const target = new Map()
        await _walk({
          fs,
          cache,
          dir,
          gitdir: updatedGitdir,
          trees: [TREE({ ref: commit })],
          map: async (path, [entry]) => {
            if ((await entry.type()) === 'tree') return
            target.set(path, {
              oid: await entry.oid(),
              mode: await entry.mode(),
            })
          },
        })
        const workdir = new GitWalkerFs({
          fs,
          dir,
          gitdir: updatedGitdir,
          cache,
          refresh: false,
        })
        // Patterns match only in the same case: a file they would match
        // only ignoring case is not overwritten as ignored.
        // Asked with the name the disk has (the file that would be lost).
        // A name holding a backslash is never taken as ignored: the ignore
        // rules would split it there.
        const isIgnored = async filepath => {
          const real = (await onDisk(filepath)) || filepath
          return (
            !real.includes('\\') &&
            GitIgnoreManager.isIgnored({
              fs,
              dir,
              gitdir: updatedGitdir,
              filepath: real,
              ignorecase: false,
            })
          )
        }

        // 1. Plan: every path of `commit` or of the index that changes.
        // `t` is its entry in `commit`, `i` in the index (the lowest stage
        // of a conflict). No `t`: delete it. Else: write `t`.
        const unmerged = new Set(index.unmergedPaths)
        const gitFolder = join(updatedGitdir)
        const config = await GitConfigManager.get({ fs, gitdir: updatedGitdir })
        const symlinksOff = (await config.get('core.symlinks')) === false
        // Folders of the working tree that are git folders.
        const gitFolders = new Map()
        // The paths of the index by folded name.
        const entriesByName = new Map()
        for (const path of index.entriesMap.keys()) {
          const key = fold(path)
          entriesByName.set(key, [...(entriesByName.get(key) || []), path])
        }
        // Folder listings read by `onDisk`, before anything is written.
        const listings = new Map()
        const plan = new Map()
        const paths = new Set([...target.keys(), ...index.entriesMap.keys()])
        for (const path of [...paths].sort(compareStrings)) {
          const t = target.get(path)
          const entry = index.entriesMap.get(path)
          const conflicted = unmerged.has(path)
          const i = entry && (conflicted ? entry.stages.find(Boolean) : entry)
          if (t && i && !conflicted && t.oid === i.oid && t.mode === i.mode) {
            continue
          }
          plan.set(path, { path, t, i, conflicted, at: await probe(path) })
        }
        const deletes = [...plan.values()].filter(e => !e.t)
        const deletesByName = new Map()
        for (const d of deletes) {
          const key = fold(d.path)
          deletesByName.set(key, [...(deletesByName.get(key) || []), d])
        }
        // Submodule folders last, as git makes them: a file of the same name
        // under another case is written first.
        const writes = [...plan.values()]
          .filter(e => e.t)
          .sort((a, b) => (a.t.mode === GITLINK) - (b.t.mode === GITLINK))

        // 2. Checks, before anything is written.
        for (const { path, t, i, conflicted, at } of plan.values()) {
          // Rows that git checks for "up to date": not conflicted, in the index.
          const plain = i && !conflicted
          if (at.nested) refuse(path, 'nested')
          if (at.lead) {
            // A file or symlink in place of one of its folders: git replaces
            // it for a conflicted path, and for a new path only if the plan
            // deletes it.
            if (plain) refuse(path)
            if (!i && !(await removes(at.lead, true))) {
              refuse(at.lead, 'untracked')
            }
            continue
          }
          const st = at.st
          if (!st) continue
          if (st.isDirectory() && (t || i).mode !== GITLINK) {
            await cleanDir(path)
          }
          if (plain && !(await upToDate(path, i, st))) refuse(path)
          if (
            !i &&
            !st.isDirectory() &&
            !(await isIgnored(path)) &&
            !(await removes(path))
          ) {
            refuse(path, 'untracked')
          }
        }
        // A path it keeps (its index entry is as in `commit`) must not be
        // the file on disk of a path it changes, under another case of the
        // name.
        const kept = new Map()
        for (const path of index.entriesMap.keys()) {
          if (!plan.has(path)) {
            const key = fold(path)
            kept.set(key, [...(kept.get(key) || []), path])
          }
        }
        // Also the file or symlink in place of one of its folders, which
        // only a write removes.
        for (const { path, t, at } of plan.values()) {
          const changed = at.st ? path : t && at.lead
          const others = (changed && kept.get(fold(changed))) || []
          const real = others.length > 0 && (await onDisk(changed))
          for (const other of others) {
            if (real && real === (await onDisk(other))) refuse(other, 'case')
          }
        }
        // Every blob to write is read before anything changes.
        const blobs = new Map()
        for (const { path, t, i, at } of writes) {
          if (t.mode === GITLINK || sparse(i, at)) continue
          const { type, object } = await _readObject({
            fs,
            cache,
            gitdir: updatedGitdir,
            oid: t.oid,
          })
          if (type !== 'blob')
            throw new ObjectTypeError(t.oid, type, 'blob', path)
          blobs.set(path, object)
        }

        // 3. Deletions, then the folders they leave empty.
        const parents = new Set()
        for (const { path, i, at } of deletes) {
          index.delete({ filepath: path })
          // Below a symlink or a file, or a folder of it is missing: index only.
          if (at.st === undefined) continue
          if (at.st && i.mode === GITLINK) {
            // An empty submodule folder goes; a checked-out one stays.
            await fs.rmdir(`${dir}/${path}`).catch(() => {})
          } else if (at.st && !at.st.isDirectory()) {
            await fs.rm(`${dir}/${path}`)
          }
          // Also when the file was already gone, as git does.
          parents.add(up(path))
        }
        const depth = path => path.split('/').length
        for (const parent of [...parents].sort((a, b) => depth(b) - depth(a))) {
          for (
            let path = parent;
            path !== '.' && (await fs.readdir(`${dir}/${path}`))?.length === 0;
            path = up(path)
          ) {
            await fs.rmdir(`${dir}/${path}`)
          }
        }

        // 4. Writes, then their index entries.
        for (const { path, t, i, at } of writes) {
          const full = `${dir}/${path}`
          // Outside the sparse checkout and not on disk: only the index.
          if (sparse(i, at)) {
            index.insert({
              filepath: path,
              oid: t.oid,
              stage: 0,
              stats: { ...ZERO_STATS, mode: t.mode },
            })
            continue
          }
          // A file or symlink in place of a folder (one the checks accepted,
          // or one written just now under another case): replace it with
          // the folder, as git does. Never write through it.
          const { lead } = await probe(path)
          if (lead) await fs.rm(`${dir}/${lead}`)
          const st = await fs.lstat(full)
          if (t.mode === GITLINK) {
            if (st && !st.isDirectory()) await fs.rm(full)
            await fs.mkdir(full)
          } else {
            // Only ignored files are left in it (checked above).
            if (st && st.isDirectory()) await removeFolder(full)
            const content = blobs.get(path)
            try {
              await writeWorkingTreeEntry({
                fs,
                dir,
                filepath: path,
                mode: t.mode,
                content,
              })
            } catch (err) {
              // No symlinks here: a file holding the link's target, as git
              // writes it with core.symlinks false. Only once the old entry is
              // gone, so that the write never reaches another hard link.
              if (
                t.mode !== SYMLINK ||
                !NO_SYMLINKS.includes(err.code) ||
                (await fs.lstat(full))
              ) {
                throw err
              }
              await fs.write(full, content)
            }
          }
          const stats = await fs.lstat(full)
          // The mode of `commit`, never the one lstat reports: an existing
          // file keeps its permissions, and Windows has no executable bit.
          stats.mode = t.mode
          index.insert({ filepath: path, oid: t.oid, stage: 0, stats })
        }

        // What is on disk at `path`, without following a symlink:
        // { st } (null if nothing), { lead } (a file or symlink in
        // place of one of its folders), { nested } (inside a folder that
        // holds a .git), or {} (a folder on the way is missing).
        async function probe(path) {
          let sub = ''
          for (const part of path.split('/').slice(0, -1)) {
            sub = sub ? `${sub}/${part}` : part
            const st = await fs.lstat(`${dir}/${sub}`)
            if (!st) return {}
            if (!st.isDirectory()) return { lead: sub }
            if (await fs.lstat(`${dir}/${sub}/.git`)) return { nested: true }
            // A git folder, such as this repository's, however its path is
            // spelled.
            if (!gitFolders.has(sub)) {
              gitFolders.set(sub, await isGitFolder(`${dir}/${sub}`))
            }
            if (gitFolders.get(sub)) return { nested: true }
          }
          return { st: await fs.lstat(`${dir}/${path}`) }
        }

        // Outside the sparse checkout and not on disk: only its index entry
        // changes.
        function sparse(i, at) {
          return !!i && i.flags.skipWorktree && !at.st
        }

        // git's "up to date": the file is the index entry `i`.
        async function upToDate(path, i, st) {
          return !i.flags.intentToAdd && (await same(path, i, st, i))
        }

        // Is the file on disk at `path` `want` (an index entry, or an entry
        // of `commit`)? A submodule: a folder. A symlink: a link, or a file
        // holding its target (core.symlinks false, or no symlinks at all).
        // A file: its content, read as status reads it (core.autocrlf, or a
        // CRLF file whose LF form matches), and its executable bit where the
        // file system and core.filemode tell it. The content is always
        // compared: equal stats can hide an edit made in the same second.
        async function same(path, want, st, i) {
          if (want.mode === GITLINK) return st.isDirectory()
          const link = want.mode === SYMLINK
          if (link && !st.isSymbolicLink()) {
            // A file for a symlink only where links are written as files:
            // core.symlinks false, or a file system with no symlinks. Its
            // bytes are the target, read as they are.
            if (!st.isFile() || !(symlinksOff || (await noSymlinks(path)))) {
              return false
            }
            const object = await fs.read(`${dir}/${path}`)
            return (
              (await hashObject({
                gitdir: updatedGitdir,
                type: 'blob',
                object,
              })) === want.oid
            )
          }
          if (!link && !st.isFile()) return false
          const entry = new workdir.ConstructEntry(path)
          // The index entry of the path: WORKDIR then takes no index lock
          // (held here).
          entry._stage = i || null
          const { trustMode } = await workdir._checkStats(entry, null)
          if (trustMode !== false && !link) {
            const exec = (await entry.mode()) === 0o100755
            if (exec !== (want.mode === 0o100755)) return false
          }
          const object = await entry.content()
          const oid = object =>
            hashObject({ gitdir: updatedGitdir, type: 'blob', object })
          if ((await oid(object)) === want.oid) return true
          // Text only: binary content is never converted.
          const lf = convertCrlfToLf(object)
          return !link && lf !== object && (await oid(lf)) === want.oid
        }

        // Can the file system not tell a symlink from a file at all? Asked
        // by reading `path` (a file) as a link: an error that says links
        // are not supported, not that this one is not a link.
        async function noSymlinks(path) {
          try {
            await fs._readlink(`${dir}/${path}`)
            return false
          } catch (err) {
            return NO_SYMLINKS.includes(err.code)
          }
        }

        // Is the file the disk has at `path` one the plan deletes (counting
        // conflicted ones only if `all`)? Decided by name, never by stats
        // (Studio Web's file system has no inode): the deleted path leads to
        // the same name on disk as `path`. On a case-insensitive disk that
        // can be another spelling of it.
        async function removes(path, all = false) {
          const real = await onDisk(path)
          for (const d of (real && deletesByName.get(fold(path))) || []) {
            if (
              d.at.st &&
              (all || !d.conflicted) &&
              (await onDisk(d.path)) === real
            ) {
              return true
            }
          }
          return false
        }

        // `path` as the disk spells it: each name as its folder lists it, or
        // else the only listed name equal to it ignoring case and Unicode
        // form, if the disk finds a file at `path` itself (it takes the names
        // as one). null if there is none.
        async function onDisk(path) {
          let real = ''
          let aliased = false
          for (const part of path.split('/')) {
            const folder = real ? `${dir}/${real}` : dir
            if (!listings.has(folder)) {
              const names = (await fs.readdir(folder)) || []
              const folded = new Map()
              for (const name of names) {
                const key = fold(name)
                folded.set(key, [...(folded.get(key) || []), name])
              }
              listings.set(folder, { exact: new Set(names), folded })
            }
            const { exact, folded } = listings.get(folder)
            const alike = folded.get(fold(part)) || []
            const name = exact.has(part) ? part : alike.length === 1 && alike[0]
            if (!name) return null
            if (name !== part) aliased = true
            real = real ? `${real}/${name}` : name
          }
          if (aliased && !(await fs.lstat(`${dir}/${path}`))) return null
          return real
        }

        // The path of the index whose file on disk is the one at `path`.
        async function indexed(path) {
          if (index.entriesMap.has(path)) return path
          const real = await onDisk(path)
          for (const other of entriesByName.get(fold(path)) || []) {
            if (real && real === (await onDisk(other))) return other
          }
        }

        async function isGitFolder(folder) {
          const [head, objects, refs] = await Promise.all(
            ['HEAD', 'objects', 'refs'].map(name =>
              fs.lstat(`${folder}/${name}`)
            )
          )
          if (!head || !head.isFile() || !objects || !refs) return false
          if (!objects.isDirectory() || !refs.isDirectory()) return false
          // HEAD holds a ref (any spaces after "ref:") or an object id, as
          // git checks it.
          const text = (await fs.read(`${folder}/HEAD`, 'utf8')) || ''
          return /^(ref:\s*refs\/|[0-9a-f]{40}([0-9a-f]{24})?\s*$)/.test(text)
        }

        // A folder and all it holds (checked by `cleanDir`), each entry by
        // the name its folder lists: a name may hold a backslash.
        async function removeFolder(folder) {
          for (const name of (await fs.readdir(folder)) || []) {
            const entry = `${folder}/${name}`
            const st = await fs.lstat(entry)
            if (st && st.isDirectory()) await removeFolder(entry)
            else await fs.rm(entry)
          }
          await fs.rmdir(folder)
        }

        // A folder that a file of `commit` replaces may only hold files the
        // plan deletes and ignored files. Never a repository of its own
        // (also one whose .git the folder lists in another case), nor this one's git folder.
        async function cleanDir(path) {
          if (await fs.lstat(`${dir}/${path}/.git`)) {
            refuse(`${path}/.git`, 'nested')
          }
          // Nor the git folder of this repository.
          const folder = join(dir, path)
          if (gitFolder === folder || gitFolder.startsWith(`${folder}/`)) {
            refuse(path, 'nested')
          }
          // Nor any git folder, however its path is spelled: a folder with
          // HEAD, objects and refs, as git tells one.
          if (await isGitFolder(`${dir}/${path}`)) refuse(path, 'nested')
          for (const name of (await fs.readdir(`${dir}/${path}`)) || []) {
            const sub = `${path}/${name}`
            const st = await fs.lstat(`${dir}/${sub}`)
            if (!st) refuse(sub, 'untracked')
            else if (st.isDirectory()) await cleanDir(sub)
            else if (!(await removes(sub))) {
              // A file of the index is never removed as ignored: one it
              // keeps, or a conflicted one, is not up to date.
              const tracked = await indexed(sub)
              if (tracked) refuse(tracked, 'modified')
              if (!(await isIgnored(sub))) refuse(sub, 'untracked')
            }
          }
        }
      }
    )

    // The merge is over: forget it, as git does. An error removing the
    // other files does not fail the abort (git ignores it too); MERGE_HEAD
    // goes last, so a failure there leaves a merge to abort again.
    for (const file of ['MERGE_MSG', 'MERGE_MODE', 'AUTO_MERGE', 'MERGE_RR']) {
      await fs.rm(`${updatedGitdir}/${file}`).catch(() => {})
    }
    await fs.rm(`${updatedGitdir}/MERGE_HEAD`)
  } catch (err) {
    err.caller = 'git.abortMerge'
    throw err
  }
}

// A name compared ignoring case and Unicode form: the names a
// case-insensitive disk may take as one. Only a key to find candidates; the
// folder listings decide.
function fold(name) {
  return name.normalize('NFC').toLowerCase()
}

// The folder of a path of the index, whose names are split by '/' only.
function up(path) {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '.' : path.slice(0, cut)
}
