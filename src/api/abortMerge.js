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
 * - It throws `NotFoundError` if there is no `MERGE_HEAD` (written by git's merge) and another command that stopped on a conflict left its state (`REBASE_HEAD`, `rebase-merge`, `rebase-apply`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `SQUASH_MSG`). Conflicts left by `git stash pop` or `git checkout -m` leave no such state and can't be told from an isomorphic-git merge.
 * - isomorphic-git's merge writes no `MERGE_HEAD`, only conflicts. So with no `MERGE_HEAD` and no conflicted path, a merge whose conflicts are all resolved can't be told from no merge at all: the staged changes to files of `commit` are then reset, and a file in the index that `commit` does not have is left alone, on disk and in the index. It stops the abort if a file to reset takes the place of one of its folders, or has it in the place of a folder.
 * - It throws `IndexResetError` (`data.reason` `'autostash'`) if git started the merge with `--autostash`: git applies the stash in `MERGE_AUTOSTASH` after the reset, which isomorphic-git cannot do.
 * - A path whose index entry is the same as in `commit` is left alone, with any changes it has on disk.
 * - A conflicted path is reset to `commit`, whatever its file holds. If `commit` does not have it, its file is deleted and its index entries are dropped; a folder in its place is removed like a folder in the way of a file of `commit` (next but one point: it stops the abort if it holds an untracked file), unless `commit` has files in it.
 * - Any other path whose index entry differs from `commit` is reset to `commit` (or deleted, also a new file staged during the merge) if its file on disk is up to date with its index entry, or is missing. Otherwise it throws `IndexResetError` (`'modified'`). "Up to date" compares the content, always (equal stats can hide an edit made in the same second), read as `status` reads it (`core.autocrlf`; a file with CRLF line endings whose LF form matches also counts, if the index entry has the size of that file: git wrote it so, with a `core.autocrlf` of the system config), and the executable bit where the file system and `core.filemode` tell it. For a symlink, a file holding its target (its bytes, unconverted) also counts, where `core.symlinks` is false or the file system has no symlinks. For a submodule, a folder.
 * - A file of `commit` that is in neither the index nor `commit`'s place on disk is written. If an untracked file is in its way (or in the way of one of its folders), it throws `IndexResetError` (`'untracked'`), unless the file is ignored (by a pattern matching the name on disk, in the same case unless `core.ignorecase` is true, and never by a `.gitignore` that is a symlink).
 * - A folder in the way of a file of `commit` is removed if it only holds ignored files and files being deleted (a file of the index is never removed as ignored; in a git folder kept as files, see below, an ignored file is not removed or overwritten either: it may be the data of a repository made there). Otherwise it throws `IndexResetError` (`'untracked'`, or `'modified'` for a file of the index), or (`'nested'`) if it holds a `.git` or a git folder (a folder with `HEAD` and either `objects` and `refs` or a `commondir`, as the git folder of a linked worktree has; such as this repository's, however its path is spelled). A git folder kept as files is not one: its `HEAD` is a file of `commit` or of the index, with that content on disk, and it is not this repository's own. Nor is a folder that only had a `HEAD` and gets its `objects` and `refs` from the abort itself, as it restores the files of `commit`.
 * - On a case-insensitive disk, a file found under another spelling counts as a file being deleted only if the folder listings lead both names to the same file (the exact name first, else the only one equal ignoring case and Unicode form). Never by its stats. The file of a conflicted path that `commit` does not have never counts under another spelling: a file or folder of `commit` that goes there throws `IndexResetError` (`'untracked'`), as with git. A path it keeps that is on disk the same file as a path it changes, or as a file it removes from the way of one, throws `IndexResetError` (`'case'`). Two paths of `commit` that are both written and are one name on disk (a commit made on a case-sensitive disk) are written one after the other, as git does without a warning: the one written last is the file there, and the index keeps both.
 * - Folders left empty by a deletion are removed, also when the file was already gone.
 * - Submodules: only the index entry changes, and the folder is made if it is missing. Nothing inside a folder that holds a `.git`, or inside a git folder (such as this repository's), is written or deleted: such a path throws `IndexResetError` (`'nested'`). The files of a git folder kept as files (see above) are restored like any other. Submodule folders are made after the files, as git makes them.
 * - A symlink is never followed. A path below a symlink is never deleted on disk (only its index entry is dropped). Where the file system can't make symlinks, a symlink is written as a file holding its target, as git does with `core.symlinks` false. A file is always replaced, never written in place (another hard link to it keeps its content). A path outside the sparse checkout that is not on disk only changes in the index.
 * - All the checks run, and every blob to write is read, before anything is written. If one fails, nothing changes. Then come the deletions, the removal of the emptied folders, the writes, and the index. Each removal, and each file replaced, is looked at again right before it: a file changed (also an ignored one, the file of a conflicted path, and a file in the way of its folder, by their content), or a file that appeared, since the checks stops the abort with `IndexResetError` before that removal (nothing is lost; the index is not written and the merge stays).
 * - Finally `MERGE_MSG`, `MERGE_MODE`, `MERGE_LABELS`, `AUTO_MERGE` and `MERGE_RR` are removed (an error there does not fail the abort, as in git), and `MERGE_HEAD` last.
 *
 * Differences from git: a folder in the place of a conflicted path that `commit` does not have is removed if it is empty or only holds ignored files (git makes the same checks, then only warns that it cannot unlink it, and leaves it). A file whose stats changed but whose content did not does not block the abort (git blocks it until `git status` refreshes the index). As in the rest of isomorphic-git, `.gitattributes` (`eol`, `text`, filters), `core.excludesFile` and the system git config are not read, and written files get no line-ending conversion. If a write fails half-way, running it again may refuse, as git does. It refuses, where git would go on: to change a path below a symlink or a file when the index entry of that path is not conflicted, to write a file of `commit` below an ignored file, and to write or delete anything inside a folder that holds a `.git` (a checked-out submodule that took the place of a file stays, and stops the abort) or inside a git folder that is not kept as files.
 *
 * isomorphic-git's `merge` does not stage the files that only the other branch added: when it stops on a conflict they are untracked, and `abortMerge` leaves them.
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
        let keepNewFiles = false
        if (!(await has('MERGE_HEAD'))) {
          for (const file of OTHER_COMMANDS) {
            if (await has(file)) {
              throw new NotFoundError(
                `a merge to abort (MERGE_HEAD missing, and ${file} shows another command in progress)`
              )
            }
          }
          // No conflict either: an isomorphic-git merge with all of them
          // resolved, or no merge at all. A new file in the index may then
          // have nothing to do with a merge: it is never deleted.
          keepNewFiles = index.unmergedPaths.length === 0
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
        // Patterns match in the same case only, unless core.ignorecase is
        // true (as git matches them): a file they would match only ignoring
        // case is then not overwritten as ignored.
        // Asked with the name the disk has (the file that would be lost).
        // A name holding a backslash is never taken as ignored: the ignore
        // rules would split it there.
        // Nor are the rules of a .gitignore that is a symlink used: git does
        // not follow one.
        const isIgnored = async filepath => {
          const real = (await onDisk(filepath)) || filepath
          if (real.includes('\\')) return false
          return GitIgnoreManager.isIgnored({
            fs,
            dir,
            gitdir: updatedGitdir,
            filepath: real,
            ignorecase: ignoreCase,
            followSymlinks: false,
          })
        }

        // 1. Plan: every path of `commit` or of the index that changes.
        // `t` is its entry in `commit`, `i` in the index (the lowest stage
        // of a conflict). No `t`: delete it. Else: write `t`.
        const unmerged = new Set(index.unmergedPaths)
        const gitFolder = join(updatedGitdir)
        const config = await GitConfigManager.get({ fs, gitdir: updatedGitdir })
        const symlinksOff = (await config.get('core.symlinks')) === false
        const ignoreCase = (await config.get('core.ignorecase')) === true
        // What the checks accepted in a folder a file replaces: 'folder',
        // 'deleted' (a file the deletions remove) or 'ignored'.
        const approved = new Map()
        // The files it replaces or removes whatever they hold (an ignored
        // file, the file of a conflicted path, a file in place of a folder),
        // as the checks found them (`snapshot`): a change since then stops
        // the abort.
        const seen = new Map()
        // Folders of the working tree that are repositories, as the checks
        // found them.
        const gitFolders = new Map()
        // Folders that are git folders kept as files (`keptAsFiles`), at the
        // checks.
        const keptFolders = new Set()
        // Folders with a HEAD, but not both objects and refs, at the checks:
        // which of the two each had, and its HEAD as it was (`snapshot`).
        const halfRepositories = new Map()
        // The paths written (step 4), by folded name: one may be in the way
        // of a later one. Every path of a name, the one written last at the
        // end: on a case-sensitive disk two cases of it are two files, on
        // another the last one written is the file there.
        const written = new Map()
        const record = path => {
          const names = written.get(fold(path)) || new Set()
          names.delete(path)
          written.set(fold(path), names.add(path))
        }
        // The paths of the index by folded name.
        const entriesByName = new Map()
        for (const path of index.entriesMap.keys()) {
          const key = fold(path)
          entriesByName.set(key, [...(entriesByName.get(key) || []), path])
        }
        // Folder listings read by `onDisk`, before anything is written.
        const listings = new Map()
        // The files named HEAD in `commit` and in the index, by folded path:
        // each path with its object ids (see `keptAsFiles`). All of them,
        // before any path is looked at on disk.
        const heads = new Map()
        const paths = new Set([...target.keys(), ...index.entriesMap.keys()])
        for (const path of paths) {
          if (!/(^|\/)head$/i.test(path)) continue
          const entry = index.entriesMap.get(path)
          const oids = [target.get(path), entry, ...(entry ? entry.stages : [])]
            .filter(Boolean)
            .map(e => e.oid)
          const key = fold(path)
          heads.set(key, [...(heads.get(key) || []), { path, oids }])
        }
        const plan = new Map()
        for (const path of [...paths].sort(compareStrings)) {
          const t = target.get(path)
          if (!t && keepNewFiles) continue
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
        // A new file it keeps can't stay in the index next to a file of
        // `commit` in the place of one of its folders, nor in the place of a
        // folder of one: the next commit would lose one of the two.
        if (keepNewFiles) {
          const folders = new Set()
          for (const { path } of writes) {
            for (let p = up(path); p !== '.'; p = up(p)) folders.add(p)
          }
          for (const path of index.entriesMap.keys()) {
            if (target.has(path)) continue
            if (folders.has(path)) refuse(path)
            for (let p = up(path); p !== '.'; p = up(p)) {
              if (plan.has(p)) refuse(path)
            }
          }
        }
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
            // For a conflicted path the write removes it whatever it holds:
            // as it is now.
            const lead = t && conflicted && !seen.has(at.lead)
            const st = lead && (await fs.lstat(`${dir}/${at.lead}`))
            if (st) seen.set(at.lead, await snapshot(at.lead, st))
            continue
          }
          const st = at.st
          if (!st) continue
          if (st.isDirectory() && (t || i).mode !== GITLINK) {
            await cleanDir(path)
          }
          if (plain && !(await upToDate(path, i, st))) refuse(path)
          // The file of a conflicted path, and an ignored file in the place
          // of a new one, are replaced or removed as they are now.
          const ignored = !i && !st.isDirectory() && (await isIgnored(path))
          // Not in a git folder kept as files: an ignored file there may be
          // the data of a repository someone made in it. Unless it is the
          // file of a path the plan deletes, under another case of the name.
          if (ignored && !(await removes(path))) {
            for (let p = up(path); p !== '.'; p = up(p)) {
              if (keptFolders.has(p)) refuse(path, 'nested')
            }
          }
          if (!st.isDirectory() && (conflicted || ignored)) {
            seen.set(path, await snapshot(path, st))
          }
          if (!i && !st.isDirectory() && !ignored && !(await removes(path))) {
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
        // Files the deletions removed (folded): one back on disk is someone
        // else's.
        const unlinked = new Map()
        const removed = path => {
          const names = unlinked.get(fold(path)) || new Set()
          unlinked.set(fold(path), names.add(path))
        }
        for (const { path, i, at, conflicted } of deletes) {
          index.delete({ filepath: path })
          // Below a symlink or a file, or a folder of it is missing: index only.
          if (at.st === undefined) continue
          // Looked at again right before: a folder that became a symlink
          // since the checks is never gone through (as git checks it in
          // unlink_entry), and a file changed since then stops the abort
          // (nothing of it is lost; the index is not written).
          const now = at.st ? await probe(path, true) : {}
          // Never in a repository, also one made since the checks.
          if (now.nested) refuse(path, 'nested')
          if (at.st && now.st === undefined) continue
          if (at.st && i.mode === GITLINK) {
            // An empty submodule folder goes; a checked-out one stays.
            await fs.rmdir(`${dir}/${path}`).catch(() => {})
          } else if (at.st && !at.st.isDirectory() && now.st) {
            // A conflicted file goes whatever it held at the checks, if it
            // still holds that; another one only if it is up to date.
            const same = conflicted
              ? await unchanged(path, now.st)
              : await upToDate(path, i, now.st)
            if (!same) refuse(path)
            await fs.rm(`${dir}/${path}`)
            removed(path)
          }
          // Also when the file was already gone, as git does.
          parents.add(up(path))
        }
        // A folder in the place of a conflicted path that `commit` does not
        // have goes too, with the ignored files it holds: the checks went
        // through it as through a folder in the way of a file (`cleanDir`),
        // as git does. (git then only tries to unlink it, warns that it
        // cannot, and leaves it.) Not if `commit` has files in it: then it
        // is a folder of `commit`.
        for (const { path, i, at, conflicted } of deletes) {
          if (!conflicted || !at.st || !at.st.isDirectory()) continue
          if (i.mode === GITLINK) continue
          // Also under another case of its name, where the disk takes the
          // two as one folder.
          const levels = path.split('/').length
          const leads = new Set()
          for (const other of target.keys()) {
            const lead = other.split('/').slice(0, levels).join('/')
            if (lead !== other && fold(lead) === fold(path)) leads.add(lead)
          }
          let ofCommit = leads.has(path)
          // The folders are listed only for another spelling.
          if (!ofCommit && leads.size > 0) {
            listings.clear()
            const real = await onDisk(path)
            for (const lead of leads) {
              ofCommit = ofCommit || (await onDisk(lead)) === real
            }
          }
          const now = !ofCommit && (await probe(path, true))
          if (now && now.nested) refuse(path, 'nested')
          if (!now || !now.st || !now.st.isDirectory()) continue
          await recheck(path)
          await removeFolder(path)
        }
        const depth = path => path.split('/').length
        for (const parent of [...parents].sort((a, b) => depth(b) - depth(a))) {
          // Only through real folders, never a symlink.
          for (
            let path = parent;
            path !== '.' &&
            (await realFolders(path)) &&
            (await fs.readdir(`${dir}/${path}`))?.length === 0;
            path = up(path)
          ) {
            await fs.rmdir(`${dir}/${path}`)
          }
        }

        // 4. Writes, then their index entries.
        for (const { path, t, i, at, conflicted } of writes) {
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
          // A file or symlink in place of a folder: replaced with the folder,
          // as git does, never written through. Only one the checks accepted,
          // or one written just now under another case; anything else there
          // appeared since the checks, and stops the abort.
          const { lead, nested } = await probe(path, true)
          // Never into a repository, also one made since the checks.
          if (nested) refuse(path, 'nested')
          if (lead && lead !== at.lead && !(await wrote(lead))) {
            refuse(lead, 'untracked')
          }
          // A file back where a deletion removed one (also under another
          // case) is someone else's, unless it is one this abort wrote.
          if (lead && unlinked.has(fold(lead)) && !(await wrote(lead))) {
            // The same entry on disk: on a case-sensitive one, another case
            // of the name is another file (one the checks accepted).
            listings.clear()
            if (unlinked.get(fold(lead)).has(await onDisk(lead))) {
              refuse(lead, 'modified')
            }
          }
          // The file the checks accepted in the way of a conflicted path:
          // as it was then.
          if (lead === at.lead && seen.has(lead) && !(await wrote(lead))) {
            const now = await fs.lstat(`${dir}/${lead}`)
            if (!now || !(await unchanged(lead, now))) refuse(lead, 'modified')
          }
          // A file this abort wrote there, under another case of the name:
          // git replaces it with the folder. Only as it was written.
          const own = lead && (await writtenAs(lead))
          if (
            own &&
            !(await asWritten(own, await fs.lstat(`${dir}/${lead}`)))
          ) {
            refuse(lead, 'modified')
          }
          if (lead) await fs.rm(`${dir}/${lead}`)
          const st = await fs.lstat(full)
          // Nothing was there at the checks: only an entry this abort wrote
          // may be there now.
          if (st && at.st === null && !(await wrote(path))) {
            refuse(path, 'untracked')
          }
          // A file the checks accepted in its place is checked again: a
          // change since then stops the abort before the file is replaced.
          // A file of the index that is not conflicted: up to date. Else
          // only the file the checks saw (a conflicted path's, or an ignored
          // one); a file the deletions removed that is back is someone
          // else's.
          // A file this abort wrote there under another case of the name
          // is replaced only as it was written.
          const earlier = st && !st.isDirectory() && (await writtenAs(path))
          if (earlier) {
            if (!(await asWritten(earlier, st))) refuse(path, 'modified')
          } else if (st && !st.isDirectory()) {
            const same =
              i && !conflicted
                ? await upToDate(path, i, st)
                : await unchanged(path, st)
            if (!same) {
              refuse(path, i || seen.has(path) ? 'modified' : 'untracked')
            }
          }
          if (t.mode === GITLINK) {
            if (st && !st.isDirectory()) await fs.rm(full)
            await fs.mkdir(full)
          } else {
            // Only ignored files are left in it, and what this abort wrote
            // there for a path named in another case (git removes that
            // too): checked again, for a file that appeared there since the
            // checks.
            if (st && st.isDirectory()) {
              await recheck(path)
              await removeFolder(path)
            }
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
          record(path)
          for (let p = up(path); p !== '.'; p = up(p)) record(p)
        }

        // What is on disk at `path`, without following a symlink:
        // { st } (null if nothing), { lead } (a file or symlink in
        // place of one of its folders), { nested } (inside a folder that
        // holds a .git), or {} (a folder on the way is missing).
        // `fresh` (once the checks are done): a folder is asked again whether
        // it is a repository, for one made since the checks.
        async function probe(path, fresh = false) {
          let sub = ''
          for (const part of path.split('/').slice(0, -1)) {
            sub = sub ? `${sub}/${part}` : part
            const st = await fs.lstat(`${dir}/${sub}`)
            if (!st) return {}
            if (!st.isDirectory()) return { lead: sub }
            if (await fs.lstat(`${dir}/${sub}/.git`)) return { nested: true }
            // A git folder, such as this repository's, however its path is
            // spelled.
            if (fresh || !gitFolders.has(sub)) {
              gitFolders.set(sub, await isRepository(sub, !fresh))
            }
            if (gitFolders.get(sub)) return { nested: true }
          }
          return { st: await fs.lstat(`${dir}/${path}`) }
        }

        // The path written earlier in this run whose entry on disk is the
        // one at `path`: that path, or another case of it where the folder
        // lists only that one; of several, the one written last (it
        // replaced the others). null if there is none.
        // Read from the disk as it is now, every folder of it (the writes
        // change them).
        async function writtenAs(path) {
          // A file it wrote, or a folder it made for one.
          const names = written.get(fold(path))
          if (!names) return null
          if (names.size === 1 && names.has(path)) return path
          listings.clear()
          const real = await onDisk(path)
          for (const other of [...names].reverse()) {
            if (other === path) return path
            if (real && real === (await onDisk(other))) return other
          }
          return null
        }

        async function wrote(path) {
          return (await writtenAs(path)) !== null
        }

        // Is the file at `path`, which this abort wrote as `own`, still what
        // it wrote? Looked at before it is removed for a later path (the
        // same name in another case): an edit since then is not lost.
        async function asWritten(own, st) {
          const entry = index.entriesMap.get(own)
          return !!entry && !!st && (await upToDate(own, entry, st))
        }

        // Is each folder of `path`, and `path`, a real folder (not a symlink)?
        async function realFolders(path) {
          let sub = ''
          for (const part of path.split('/')) {
            sub = sub ? `${sub}/${part}` : part
            const st = await fs.lstat(`${dir}/${sub}`)
            if (!st || !st.isDirectory()) return false
          }
          return true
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
          if (link) {
            // A symlink's target, read as a link (whatever mode lstat gives).
            // A file for a symlink only where links are written as files:
            // core.symlinks false, or a file system with no symlinks; its
            // bytes are the target, read as they are.
            let object
            if (st.isSymbolicLink()) {
              object = await fs.readlink(`${dir}/${path}`)
            } else if (
              st.isFile() &&
              (symlinksOff || (await noSymlinks(path)))
            ) {
              object = await fs.read(`${dir}/${path}`)
            }
            return (
              !!object &&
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
          // The CRLF form of the entry, where git wrote the file with a
          // core.autocrlf that isomorphic-git cannot read (the system
          // config): the index then has the size of that file (its low 32
          // bits). A file converted later has another size, and is an edit.
          // Text only: binary content is never converted.
          const lf = convertCrlfToLf(object)
          return (
            !link &&
            lf !== object &&
            st.size % 2 ** 32 === i.size &&
            (await oid(lf)) === want.oid
          )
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

        // Is the file the disk has at `path` one the plan deletes? The file
        // of a conflicted path it deletes counts only if `all`, and only
        // under that very name, as git has it (unpack-trees.c: git takes a
        // file in the way as one it removes if an entry of that exact name
        // is being removed, or if an entry of another case has its stats,
        // which a conflicted one never has). So git replaces such a file
        // with a folder of `commit` of the same name (`all`: "restores a
        // folder whose place a conflicted file took"), but takes it as
        // untracked under another case of the name, where a file or a
        // folder of `commit` goes ("Untracked working tree file would be
        // overwritten"), and as not up to date in a folder that a file of
        // `commit` replaces ("Entry not uptodate"). Decided by name, never
        // by stats (Studio Web's file system has no inode): the deleted path
        // leads to the same name on disk as `path`. On a case-insensitive
        // disk that can be another spelling of it.
        async function removes(path, all = false) {
          const real = await onDisk(path)
          for (const d of (real && deletesByName.get(fold(path))) || []) {
            // Only a file the deletions unlink (not a submodule's entry,
            // nor a folder, whose index entry alone goes).
            if (
              d.at.st &&
              !d.at.st.isDirectory() &&
              d.i.mode !== GITLINK &&
              (!d.conflicted || (all && d.path === path)) &&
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

        // What makes a folder a git folder, as git tells one: a HEAD holding
        // a ref or an object id, objects and refs. Or, in place of those
        // two, a commondir: it names the folder that has them, in the git
        // folder of a linked worktree (`git worktree add`). Having one, a
        // file or a symlink, is enough to leave the folder alone: it is
        // never read, nor followed. (A folder of that name is not one.)
        async function gitParts(folder) {
          const head = await fs.lstat(`${folder}/HEAD`)
          if (!head) return { head: false }
          let valid = false
          if (head.isSymbolicLink()) {
            // HEAD may be a symlink to a ref, as git allows (never followed).
            const target = await fs.readlink(`${folder}/HEAD`)
            valid = !!target && /^refs\//.test(target.toString('utf8'))
          } else if (head.isFile()) {
            // HEAD holds a ref (any spaces after "ref:") or an object id, in
            // either case, as git checks it.
            const text = (await fs.read(`${folder}/HEAD`, 'utf8')) || ''
            valid = /^(ref:\s*refs\/|[0-9a-f]{40}([0-9a-f]{24})?\s*$)/i.test(
              text
            )
          }
          if (!valid) return { head: false }
          const [objects, refs, pointer] = await Promise.all(
            ['objects', 'refs', 'commondir'].map(name =>
              fs.lstat(`${folder}/${name}`)
            )
          )
          const shared = !!pointer && !pointer.isDirectory()
          // objects and refs: folders, or symlinks to them (never followed:
          // a symlink there is enough to keep the folder).
          const layout = st => !!st && (st.isDirectory() || st.isSymbolicLink())
          return {
            head: true,
            objects: shared || layout(objects),
            refs: shared || layout(refs),
            shared,
          }
        }

        // Is the folder `sub` of the working tree a repository: a git
        // folder, such as this repository's, however its path is spelled?
        // Not one kept as files (`keptAsFiles`), unless it is this
        // repository's own. Nor a folder that only had a HEAD at the checks
        // and whose objects and refs this abort made since, by restoring
        // the files of `commit` (`completedHere`): git restores them too.
        // `note` (at the checks): a folder that only has the HEAD is
        // remembered.
        async function isRepository(sub, note = false) {
          const parts = await gitParts(`${dir}/${sub}`)
          if (!parts.head) return false
          if (!parts.objects || !parts.refs) {
            if (note) {
              const st = await fs.lstat(`${dir}/${sub}/HEAD`)
              const head = st && (await snapshot(`${sub}/HEAD`, st))
              halfRepositories.set(sub, { parts, head })
            }
            return false
          }
          if ((await keptAsFiles(sub)) && !(await isOwnGitFolder(sub))) {
            if (note) keptFolders.add(sub)
            return false
          }
          return note || !(await completedHere(sub))
        }

        // Did the folder `sub` only have a HEAD at the checks, which it
        // still has as it was, and did this abort make what it lacked: the
        // commondir, which is still as written, or else objects and refs?
        // Anything else there was made by someone else.
        async function completedHere(sub) {
          const was = halfRepositories.get(sub)
          const st = was && was.head && (await fs.lstat(`${dir}/${sub}/HEAD`))
          if (!st) return false
          const now = await snapshot(`${sub}/HEAD`, st)
          if (now.stats !== was.head.stats || now.oid !== was.head.oid) {
            return false
          }
          const pointer = await fs.lstat(`${dir}/${sub}/commondir`)
          if (pointer && !pointer.isDirectory()) {
            const own = await writtenAs(`${sub}/commondir`)
            return !!own && (await asWritten(own, pointer))
          }
          for (const name of ['objects', 'refs']) {
            if (!was.parts[name] && !(await wrote(`${sub}/${name}`))) {
              return false
            }
          }
          return true
        }

        // Is the HEAD of the folder `sub` a file of `commit` or of the index,
        // holding that content on disk? Then the folder is a repository kept
        // as files (test data), and its files are restored like any other.
        // A HEAD someone else wrote there since is not that file.
        async function keptAsFiles(sub) {
          const name = `${sub}/HEAD`
          // Under another case of the name too, if that is the same file on
          // disk (a disk that folds case). Where it is another file, or
          // none, the HEAD on disk is not tracked, whatever it holds.
          const tracked = heads.get(fold(name)) || []
          const oids = []
          let real
          for (const head of tracked) {
            if (head.path !== name) {
              // The disk as it is now: the writes change it.
              if (real === undefined) {
                listings.clear()
                real = await onDisk(name)
              }
              if (!real || real !== (await onDisk(head.path))) continue
            }
            oids.push(...head.oids)
          }
          if (oids.length === 0) return false
          const st = await fs.lstat(`${dir}/${name}`)
          let object = null
          if (st && st.isSymbolicLink()) {
            object = await fs.readlink(`${dir}/${name}`)
          } else if (st && st.isFile()) {
            object = await fs.read(`${dir}/${name}`)
          }
          if (!object) return false
          for (const form of [object, convertCrlfToLf(object)]) {
            const oid = await hashObject({
              gitdir: updatedGitdir,
              type: 'blob',
              object: form,
            })
            if (oids.includes(oid)) return true
          }
          return false
        }

        // Is the folder `sub` this repository's git folder, also under
        // another spelling of its path (another case, a symlink)? Then both
        // lead to the same HEAD and the same index file.
        async function isOwnGitFolder(sub) {
          const folder = `${dir}/${sub}`
          if (join(folder) === gitFolder) return true
          const [head, own, list, ownList] = await Promise.all([
            fs.read(`${folder}/HEAD`),
            fs.read(`${updatedGitdir}/HEAD`),
            fs.lstat(`${folder}/index`),
            fs.lstat(`${updatedGitdir}/index`),
          ])
          if (!head || !own || Buffer.compare(head, own) !== 0) return false
          if (!list || !ownList) return !list && !ownList
          return list.size === ownList.size && list.mtimeMs === ownList.mtimeMs
        }

        // A folder and all it holds (checked by `cleanDir`), each entry by
        // the name its folder lists: a name may hold a backslash.
        // Only what the checks accepted is removed, entry by entry: anything
        // else found while removing stops the abort.
        async function removeFolder(path) {
          for (const name of (await fs.readdir(`${dir}/${path}`)) || []) {
            const sub = `${path}/${name}`
            const st = await fs.lstat(`${dir}/${sub}`)
            const kind = approved.get(sub)
            const own = await writtenAs(sub)
            if (st && st.isDirectory() && (kind === 'folder' || own)) {
              await removeFolder(sub)
            } else if (st && !st.isDirectory() && own) {
              if (!(await asWritten(own, st))) refuse(sub, 'modified')
              await fs.rm(`${dir}/${sub}`)
            } else if (st && !st.isDirectory() && kind === 'ignored') {
              if (!(await unchanged(sub, st))) refuse(sub, 'modified')
              await fs.rm(`${dir}/${sub}`)
            } else {
              refuse(sub, kind === 'deleted' ? 'modified' : 'untracked')
            }
          }
          await fs.rmdir(`${dir}/${path}`)
        }

        // A folder that a file of `commit` replaces may only hold files the
        // plan deletes and ignored files. Never a repository of its own
        // (also one whose .git the folder lists in another case), nor this
        // one's git folder. In a git folder kept as files (`shaped`: it, or
        // a folder above it, is one), only the files the plan deletes: an
        // ignored file there may be the data of a repository someone made
        // in it.
        async function cleanDir(path, shaped = false) {
          if (await fs.lstat(`${dir}/${path}/.git`)) refuse(path, 'nested')
          // Nor the git folder of this repository.
          const folder = join(dir, path)
          if (gitFolder === folder || gitFolder.startsWith(`${folder}/`)) {
            refuse(path, 'nested')
          }
          // Nor any git folder, however its path is spelled: a folder with
          // HEAD, objects and refs, as git tells one.
          if (await isRepository(path)) refuse(path, 'nested')
          const parts = shaped || (await gitParts(`${dir}/${path}`))
          shaped = shaped || (parts.head && parts.objects && parts.refs)
          for (const name of (await fs.readdir(`${dir}/${path}`)) || []) {
            const sub = `${path}/${name}`
            const st = await fs.lstat(`${dir}/${sub}`)
            if (!st) refuse(sub, 'untracked')
            else if (st.isDirectory()) {
              approved.set(sub, 'folder')
              await cleanDir(sub, shaped)
            } else if (await removes(sub)) {
              approved.set(sub, 'deleted')
            } else {
              // A file of the index is never removed as ignored: one it
              // keeps, or a conflicted one, is not up to date.
              const tracked = await indexed(sub)
              if (tracked) refuse(tracked, 'modified')
              if (!(await isIgnored(sub))) refuse(sub, 'untracked')
              if (shaped) refuse(sub, 'nested')
              approved.set(sub, 'ignored')
              seen.set(sub, await snapshot(sub, st))
            }
          }
        }

        // Right before a folder is removed: what it holds now must be what
        // the checks accepted (the ignore rules as they were then). A file
        // the deletions removed that is back, or any new entry, stops the
        // abort.
        async function recheck(path) {
          // A repository may have been made, or repaired, since the checks.
          if (
            (await fs.lstat(`${dir}/${path}/.git`)) ||
            (await isRepository(path))
          ) {
            refuse(path, 'nested')
          }
          for (const name of (await fs.readdir(`${dir}/${path}`)) || []) {
            const sub = `${path}/${name}`
            const st = await fs.lstat(`${dir}/${sub}`)
            const kind = approved.get(sub)
            // What this abort wrote there is compared by `removeFolder`.
            const own = await wrote(sub)
            if (st && st.isDirectory() && (kind === 'folder' || own)) {
              await recheck(sub)
            } else if (st && !st.isDirectory() && own) continue
            else if (kind === 'deleted') refuse(sub, 'modified')
            else if (!st || st.isDirectory() || kind !== 'ignored') {
              refuse(sub, 'untracked')
            } else if (!(await unchanged(sub, st, false))) {
              // By its stats here; `removeFolder` compares the content,
              // right before it removes the file.
              refuse(sub, 'modified')
            }
          }
        }

        // A file as it is: its stats and its content (a symlink's target).
        // The content too: equal stats can hide an edit made in the same
        // second. Not the ctime: some file systems (memfs 3) change it on
        // every read, also on the one made here.
        async function snapshot(path, st, content = true) {
          const full = `${dir}/${path}`
          const stats = `${st.size}:${st.mtimeMs}:${st.ino}`
          let object = null
          if (content && st.isSymbolicLink()) object = await fs.readlink(full)
          else if (content && st.isFile()) object = await fs.read(full)
          const oid =
            object &&
            (await hashObject({ gitdir: updatedGitdir, type: 'blob', object }))
          return { stats, oid }
        }

        // Is the file at `path` as the checks saw it? `content` false: by
        // its stats only.
        async function unchanged(path, st, content = true) {
          const was = seen.get(path)
          if (!was) return false
          const now = await snapshot(path, st, content)
          return now.stats === was.stats && (!content || now.oid === was.oid)
        }
      }
    )

    // The merge is over: forget it, as git does. An error removing the
    // other files does not fail the abort (git ignores it too); MERGE_HEAD
    // goes last, so a failure there leaves a merge to abort again. Only if it
    // is there: not every file system reports a missing file as ENOENT.
    // MERGE_LABELS: written since git 2.98.
    for (const file of [
      'MERGE_MSG',
      'MERGE_MODE',
      'MERGE_LABELS',
      'AUTO_MERGE',
      'MERGE_RR',
    ]) {
      await fs.rm(`${updatedGitdir}/${file}`).catch(() => {})
    }
    if (await has('MERGE_HEAD')) await fs.rm(`${updatedGitdir}/MERGE_HEAD`)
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
