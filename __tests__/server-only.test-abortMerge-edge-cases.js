/* eslint-env node, jasmine, jest */
import nodefs, { promises as fsp } from 'fs'
import * as os from 'os'
import { basename, dirname, join } from 'path'

import * as git from 'isomorphic-git'
import { GitIndexManager } from 'isomorphic-git/internal-apis'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { caseInsensitive } from './__helpers__/caseInsensitive.js'

// abortMerge in the edge cases reviews found: other commands' conflicts,
// file systems without symlinks or modes (Studio Web's), Unicode names,
// coarse file times, a missing object, and what it does when a step fails.
// Each test states what `git merge --abort` does. (node-only: some use the
// disk directly.)

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }

// Windows refuses symlinks without Developer Mode or admin rights.
const canSymlink = (() => {
  const probe = nodefs.mkdtempSync(join(os.tmpdir(), 'symlink-probe-'))
  try {
    nodefs.symlinkSync('target', join(probe, 'link'))
    return true
  } catch (e) {
    return false
  } finally {
    nodefs.rmSync(probe, { recursive: true, force: true })
  }
})()
const itSymlink = canSymlink ? it : xit
const fail = (code, message = code) =>
  Object.assign(new Error(`${code}: ${message}`), { code })

// Like Studio Web's file system, rooted at `root` and used with dir '/':
// files report mode 0 and inode 0, lstat is stat, and there are no
// symlinks, chmod or rename.
function studioWebFs(root, hooks = {}) {
  const norm = p =>
    String(p)
      .split('/')
      .filter(s => s !== '' && s !== '.')
      .join('/')
  const real = p => (norm(p) ? `${root}/${norm(p)}` : root)
  const stat = async p => {
    const st = await fsp.stat(real(p))
    const dir = st.isDirectory()
    const m = dir ? 0 : Math.floor(st.mtimeMs)
    return {
      mode: dir ? 0o40000 : 0,
      size: dir ? 0 : st.size,
      mtimeMs: m,
      ctimeMs: m,
      ino: 0,
      dev: 0,
      uid: 0,
      gid: 0,
      isFile: () => !dir,
      isDirectory: () => dir,
      isSymbolicLink: () => false,
    }
  }
  return {
    async readFile(p, opts) {
      const b = await fsp.readFile(real(p))
      const enc = typeof opts === 'string' ? opts : opts && opts.encoding
      return enc === 'utf8' ? b.toString('utf8') : new Uint8Array(b)
    },
    async writeFile(p, data) {
      if (hooks.writeFile) await hooks.writeFile(norm(p))
      await fsp.writeFile(real(p), data)
    },
    async unlink(p) {
      if (hooks.unlink) await hooks.unlink(norm(p))
      const st = await fsp.lstat(real(p))
      if (st.isDirectory()) await fsp.rmdir(real(p))
      else await fsp.unlink(real(p))
    },
    readdir: p => fsp.readdir(real(p)),
    mkdir: p => fsp.mkdir(real(p), { recursive: true }),
    async rmdir(p, o) {
      if (o && o.recursive) await fsp.rm(real(p), { recursive: true })
      else await fsp.rmdir(real(p))
    },
    async rm(p, o) {
      return this.rmdir(p, o)
    },
    stat,
    lstat: stat,
    async readlink(p) {
      throw fail('ENOSYS', p)
    },
    async symlink(t, p) {
      throw fail('ENOSYS', p)
    },
  }
}

// A repository laid out as Studio Web lays it out: its git folder is
// `.git-studioweb`, reached through a `.git` file.
async function studioWebRepo(name) {
  const { fs, dir } = await makeFixture(name)
  const gitdir = join(dir, '.git-studioweb')
  await git.init({ fs, dir, gitdir, defaultBranch: 'main' })
  await fs.write(join(dir, '.git'), 'gitdir: .git-studioweb\n')
  const write = (p, c) => fs.write(join(dir, p), c)
  const read = p => fsp.readFile(join(dir, p), 'utf8').catch(() => null)
  const commitFiles = async (files, message) => {
    for (const [p, c] of Object.entries(files)) {
      await write(p, c)
      await git.add({ fs, dir, gitdir, filepath: p })
    }
    return git.commit({ fs, dir, gitdir, message, author })
  }
  const blob = c => git.writeBlob({ fs, gitdir, blob: Buffer.from(c) })
  return { fs, dir, gitdir, write, read, commitFiles, blob }
}

// c.txt conflicts between main and other; isomorphic-git's merge leaves the
// conflict and no MERGE_HEAD.
async function conflictRepo(name) {
  const r = await studioWebRepo(name)
  const { fs, dir, gitdir } = r
  await r.commitFiles({ 'c.txt': '1\n2\n3\n', 'u.txt': 'u\n' }, 'base')
  await git.branch({ fs, dir, gitdir, ref: 'other', checkout: true })
  await r.commitFiles({ 'c.txt': '1\nother\n3\n', 'o.txt': 'o\n' }, 'other')
  await git.checkout({ fs, dir, gitdir, ref: 'main' })
  await r.commitFiles({ 'c.txt': '1\nmain\n3\n' }, 'main')
  await git
    .merge({
      fs,
      dir,
      gitdir,
      ours: 'main',
      theirs: 'other',
      abortOnConflict: false,
      author,
    })
    .then(
      () => {
        throw new Error('the merge was expected to stop on a conflict')
      },
      err => {
        if (err.code !== git.Errors.MergeConflictError.code) throw err
      }
    )
  const unmerged = await GitIndexManager.acquire(
    { fs, gitdir, cache: {} },
    async index => index.unmergedPaths
  )
  expect(unmerged).toEqual(['c.txt'])
  return r
}

// A plain repository: dir and gitdir apart. `files` are committed as the
// base, then `merge` stages what the merge left; MERGE_HEAD is written.
async function mergeRepo(name, files, merge) {
  const { fs, dir, gitdir } = await makeFixture(name)
  await git.init({ fs, dir, gitdir })
  for (const [p, c] of Object.entries(files)) {
    await fs.write(join(dir, p), c)
    await git.add({ fs, dir, gitdir, filepath: p, force: true })
  }
  const head = await git.commit({ fs, dir, gitdir, message: 'base', author })
  if (merge) await merge({ fs, dir, gitdir })
  await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)
  return { fs, dir, gitdir, head }
}

const abort = args =>
  git.abortMerge(args).then(
    () => null,
    e => e
  )

// Names holding U+0301 (NFD) are stored under an ASCII escape, so the NFC
// and NFD spellings of a name are two files, as on ext4 or NTFS.
function normalizationSensitive(fs) {
  const enc = p => (typeof p === 'string' ? p.replace(/\u0301/g, '%U0301%') : p)
  const dec = n => n.replace(/%U0301%/g, '\u0301')
  for (const command of [
    '_lstat',
    '_stat',
    '_readFile',
    '_writeFile',
    '_unlink',
    '_rmdir',
    '_mkdir',
    '_rm',
    '_readlink',
    '_symlink',
  ]) {
    const original = fs[command]
    if (!original) continue
    fs[command] = async (filepath, ...args) => original(enc(filepath), ...args)
  }
  const readdir = fs._readdir
  fs._readdir = async (filepath, ...args) =>
    (await readdir(enc(filepath), ...args)).map(dec)
}

// File times in whole seconds, as on HFS+, FAT or many network shares.
function wholeSecondTimes(fs) {
  for (const command of ['_lstat', '_stat']) {
    const original = fs[command]
    fs[command] = async (...args) => {
      const st = await original(...args)
      return {
        isFile: () => st.isFile(),
        isDirectory: () => st.isDirectory(),
        isSymbolicLink: () => st.isSymbolicLink(),
        ino: st.ino,
        dev: st.dev,
        mode: st.mode,
        uid: st.uid,
        gid: st.gid,
        size: st.size,
        mtimeMs: Math.floor(st.mtimeMs / 1000) * 1000,
        ctimeMs: Math.floor(st.ctimeMs / 1000) * 1000,
      }
    }
  }
}

// File times an edit does not change, and no inode: the edit lands in the
// same tick of a coarse clock, so only the size or the content shows it.
function frozenTimes(fs) {
  for (const command of ['_lstat', '_stat']) {
    const original = fs[command]
    fs[command] = async (...args) => {
      const st = await original(...args)
      return {
        isFile: () => st.isFile(),
        isDirectory: () => st.isDirectory(),
        isSymbolicLink: () => st.isSymbolicLink(),
        ino: 0,
        dev: st.dev,
        mode: st.mode,
        uid: st.uid,
        gid: st.gid,
        size: st.size,
        mtimeMs: 0,
        ctimeMs: 0,
      }
    }
  }
}

// The ctime of every file changes on every read, as in memfs 3.
function ctimeChangesOnRead(fs) {
  let reads = 0
  const readFile = fs._readFile
  fs._readFile = async (...args) => {
    reads++
    return readFile(...args)
  }
  for (const command of ['_lstat', '_stat']) {
    const original = fs[command]
    fs[command] = async (...args) => {
      const st = await original(...args)
      st.ctimeMs += reads * 1000
      return st
    }
  }
}

// A missing file is not reported as ENOENT, as in React Native on iOS.
function missingFilesWithoutENOENT(fs) {
  for (const command of ['_lstat', '_stat', '_readFile', '_unlink']) {
    const original = fs[command]
    fs[command] = async (...args) => {
      try {
        return await original(...args)
      } catch (err) {
        if (err.code === 'ENOENT') err.code = 'ENSCOCOAERRORDOMAIN4'
        throw err
      }
    }
  }
}

describe('abortMerge edge cases', () => {
  it('aborts a merge whose conflicts are all resolved, although it left no MERGE_HEAD', async () => {
    const r = await conflictRepo('test-abortMerge-edge-resolved')
    const { fs, dir, gitdir } = r
    await r.write('c.txt', 'resolved\n')
    await git.add({ fs, dir, gitdir, filepath: 'c.txt' })

    expect(await abort({ fs, dir, gitdir })).toBe(null)
    expect(await r.read('c.txt')).toBe('1\nmain\n3\n')
    expect(await git.status({ fs, dir, gitdir, filepath: 'c.txt' })).toBe(
      'unmodified'
    )
  })

  it('stops, with no MERGE_HEAD and no conflict, if a new file it keeps and a file of HEAD are a file and a folder of the same name', async () => {
    const swaps = [
      ['x', 'x/y/z'],
      ['x/y/z', 'x'],
    ]
    for (const [head, added] of swaps) {
      for (const onDisk of [true, false]) {
        const r = await studioWebRepo('test-abortMerge-edge-kept-swap')
        const { fs, dir, gitdir } = r
        await r.commitFiles({ [head]: 'head\n', 'k.txt': 'k\n' }, 'base')
        await git.remove({ fs, dir, gitdir, filepath: head })
        await fsp.rm(join(dir, 'x'), { recursive: true })
        await r.write(added, 'added\n')
        await git.add({ fs, dir, gitdir, filepath: added })
        await r.write('k.txt', 'staged\n')
        await git.add({ fs, dir, gitdir, filepath: 'k.txt' })
        if (!onDisk) await fsp.rm(join(dir, 'x'), { recursive: true })

        const error = await abort({ fs, dir, gitdir })
        expect(error).toBeInstanceOf(git.Errors.IndexResetError)
        expect(error.data).toEqual({ filepath: added, reason: 'modified' })
        // Nothing changed.
        expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
          'k.txt',
          added,
        ])
        expect(await r.read('k.txt')).toBe('staged\n')
        expect(await fs.read(join(dir, head), 'utf8')).toBe(null)
        expect(await fs.read(join(dir, added), 'utf8')).toBe(
          onDisk ? 'added\n' : null
        )
      }
    }
  })

  it('resets a conflicted file, and removes a folder with an ignored file, where reading a file changes its ctime', async () => {
    const r = await conflictRepo('test-abortMerge-edge-ctime')
    const { fs, dir, gitdir } = r
    // u.txt is a folder now, which only holds an ignored file.
    await r.write('.gitignore', '*.log\n')
    await git.remove({ fs, dir, gitdir, filepath: 'u.txt' })
    await fs.rm(join(dir, 'u.txt'))
    await r.write('u.txt/x.log', 'log\n')
    ctimeChangesOnRead(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)
    expect(await r.read('c.txt')).toBe('1\nmain\n3\n')
    expect(await r.read('u.txt')).toBe('u\n')
  })

  it('does not fail on the missing MERGE_HEAD where a missing file is not reported as ENOENT', async () => {
    const r = await conflictRepo('test-abortMerge-edge-not-enoent')
    const { fs, dir, gitdir } = r
    missingFilesWithoutENOENT(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)
    expect(await r.read('c.txt')).toBe('1\nmain\n3\n')
  })

  // git: "There is no merge to abort (MERGE_HEAD missing)."
  it('refuses during a rebase that stopped on a conflict', async () => {
    const r = await conflictRepo('test-abortMerge-edge-rebase')
    const other = await git.resolveRef({
      fs: r.fs,
      gitdir: r.gitdir,
      ref: 'other',
    })
    await r.fs.write(join(r.gitdir, 'REBASE_HEAD'), `${other}\n`)
    await r.fs.mkdir(join(r.gitdir, 'rebase-merge'))
    const before = await r.read('c.txt')
    expect(before).toContain('<<<<<<<')

    const error = await abort({ fs: studioWebFs(r.dir), dir: '/' })

    expect(error.code).toBe(git.Errors.NotFoundError.code)
    expect(error.message).toContain('REBASE_HEAD')
    expect(await r.read('c.txt')).toBe(before)
  })

  it('refuses after a squash merge that stopped on a conflict', async () => {
    const r = await conflictRepo('test-abortMerge-edge-squash')
    await r.fs.write(join(r.gitdir, 'SQUASH_MSG'), 'Squashed commit\n')

    const error = await abort({ fs: studioWebFs(r.dir), dir: '/' })

    expect(error.code).toBe(git.Errors.NotFoundError.code)
  })

  it('names the cherry-pick in progress when it refuses', async () => {
    const r = await conflictRepo('test-abortMerge-edge-cherry-pick')
    await r.fs.write(join(r.gitdir, 'CHERRY_PICK_HEAD'), `${'0'.repeat(40)}\n`)

    const error = await abort({ fs: r.fs, dir: r.dir, gitdir: r.gitdir })

    expect(error.code).toBe(git.Errors.NotFoundError.code)
    expect(error.message).toContain('CHERRY_PICK_HEAD')
    expect(error.message).not.toContain('no conflict')
  })

  it('deletes a symlink the merge added when links are plain files', async () => {
    const r = await studioWebRepo('test-abortMerge-edge-link-as-file')
    const { fs, dir, gitdir } = r
    await git.setConfig({ fs, gitdir, path: 'core.symlinks', value: false })
    const head = await r.commitFiles({ 'a.txt': 'a' }, 'base')
    await git.updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'link',
      oid: await r.blob('a.txt'),
      mode: 0o120000,
      add: true,
    })
    await r.write('link', 'a.txt')
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)

    expect(await abort({ fs: studioWebFs(dir), dir: '/' })).toBe(null)
    expect(await r.read('link')).toBe(null)
  })

  it('restores a symlink as a file holding its target where the file system has no symlinks', async () => {
    const r = await studioWebRepo('test-abortMerge-edge-no-symlinks')
    const { fs, dir, gitdir } = r
    await r.commitFiles({ 'c.txt': 'head\n' }, 'base')
    await git.updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'link',
      oid: await r.blob('c.txt'),
      mode: 0o120000,
      add: true,
    })
    const head = await git.commit({ fs, dir, gitdir, message: 'link', author })
    // The merge deleted link and changed c.txt, both staged.
    await git.updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'link',
      remove: true,
      force: true,
    })
    await r.write('c.txt', 'theirs\n')
    await git.add({ fs, dir, gitdir, filepath: 'c.txt' })
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)

    expect(await abort({ fs: studioWebFs(dir), dir: '/' })).toBe(null)
    expect(await r.read('c.txt')).toBe('head\n')
    expect(await r.read('link')).toBe('c.txt')
    const mode = await GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async index => index.entriesMap.get('link').mode
    )
    expect(mode).toBe(0o120000)
    expect(nodefs.existsSync(join(gitdir, 'MERGE_HEAD'))).toBe(false)
  })

  it('never writes through another hard link to a file it rewrites', async () => {
    if (process.platform === 'win32') return
    const r = await studioWebRepo('test-abortMerge-edge-hard-link')
    const { fs, dir, gitdir } = r
    const head = await r.commitFiles({ 'a.txt': 'head\n' }, 'base')
    await r.write('a.txt', 'theirs\n')
    await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)
    // Another hard link to the file, outside the working tree.
    const outside = `${dir}-outside.txt`
    nodefs.linkSync(join(dir, 'a.txt'), outside)

    await git.abortMerge({ fs: studioWebFs(dir), dir: '/' })

    expect(await r.read('a.txt')).toBe('head\n')
    expect(nodefs.readFileSync(outside, 'utf8')).toBe('theirs\n')
    nodefs.unlinkSync(outside)
  })

  // Git for Windows sets core.autocrlf true in its system config, which
  // isomorphic-git cannot read; native git's merge wrote the file with CRLF.
  it('accepts a staged file native git wrote with CRLF line endings', async () => {
    const r = await studioWebRepo('test-abortMerge-edge-crlf')
    const { fs, dir, gitdir } = r
    const head = await r.commitFiles({ 'a.txt': 'a\nb\n' }, 'base')
    await r.write('a.txt', 'a\nTHEIRS\n')
    await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
    await r.write('a.txt', 'a\r\nTHEIRS\r\n')
    // git records the stats of the file it wrote.
    const stats = await fs.lstat(join(dir, 'a.txt'))
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      const { oid } = index.entriesMap.get('a.txt')
      index.insert({ filepath: 'a.txt', oid, stage: 0, stats })
    })
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)

    expect(await abort({ fs: studioWebFs(dir), dir: '/' })).toBe(null)
    expect(await r.read('a.txt')).toBe('a\nb\n')
  })

  // git: "error: Entry 'a.txt' not uptodate. Cannot merge."
  it('refuses to lose a staged file the user converted to CRLF line endings', async () => {
    const r = await studioWebRepo('test-abortMerge-edge-crlf-edit')
    const { fs, dir, gitdir } = r
    const head = await r.commitFiles({ 'a.txt': 'a\nb\n' }, 'base')
    await r.write('a.txt', 'a\nTHEIRS\n')
    await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
    // The index has the stats of the LF file; this is an edit.
    await r.write('a.txt', 'a\r\nTHEIRS\r\n')
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)

    const error = await abort({ fs: studioWebFs(dir), dir: '/' })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'a.txt', reason: 'modified' })
    expect(await r.read('a.txt')).toBe('a\r\nTHEIRS\r\n')
  })

  it('does not fail a finished abort when a merge file other than MERGE_HEAD cannot be removed', async () => {
    const r = await studioWebRepo('test-abortMerge-edge-auto-merge')
    const { fs, gitdir, dir } = r
    const head = await r.commitFiles({ 'a.txt': 'a\n' }, 'base')
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)
    await fs.write(join(gitdir, 'AUTO_MERGE'), `${head}\n`)
    await fs.write(join(gitdir, 'MERGE_RR'), '')
    const sw = studioWebFs(dir, {
      unlink: async p => {
        if (p.endsWith('AUTO_MERGE')) {
          throw Object.assign(new Error('SecurityError'), {
            name: 'SecurityError',
          })
        }
      },
    })

    expect(await abort({ fs: sw, dir: '/' })).toBe(null)
    expect(nodefs.existsSync(join(gitdir, 'MERGE_RR'))).toBe(false)
    expect(nodefs.existsSync(join(gitdir, 'MERGE_HEAD'))).toBe(false)
  })

  it('removes MERGE_HEAD last, so an abort whose clean-up failed can be run again', async () => {
    const r = await studioWebRepo('test-abortMerge-edge-merge-head-last')
    const { fs, gitdir, dir } = r
    const head = await r.commitFiles({ 'a.txt': 'a\n' }, 'base')
    await r.write('a.txt', 'theirs\n')
    await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)
    await fs.write(join(gitdir, 'MERGE_MSG'), 'Merge\n')
    let failing = true
    const sw = studioWebFs(dir, {
      unlink: async p => {
        if (failing && p.endsWith('MERGE_HEAD')) throw fail('EBUSY', p)
      },
    })

    const error = await abort({ fs: sw, dir: '/' })
    expect(error.code).toBe('EBUSY')
    expect(nodefs.existsSync(join(gitdir, 'MERGE_MSG'))).toBe(false)
    expect(nodefs.existsSync(join(gitdir, 'MERGE_HEAD'))).toBe(true)
    failing = false

    expect(await abort({ fs: sw, dir: '/' })).toBe(null)
    expect(nodefs.existsSync(join(gitdir, 'MERGE_HEAD'))).toBe(false)
    expect(await r.read('a.txt')).toBe('a\n')
  })

  it('refuses to overwrite an untracked file whose name differs from a deleted one only in Unicode form', async () => {
    const nfc = 'caf\u00e9.txt'
    const nfd = 'cafe\u0301.txt'
    const { fs, dir, gitdir } = await makeFixture('test-abortMerge-edge-nfd')
    normalizationSensitive(fs)
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/${nfc}`, 'base\n')
    await git.add({ fs, dir, gitdir, filepath: nfc })
    await git.commit({ fs, dir, gitdir, message: 'base', author })
    // The merge renamed the file to its NFD spelling, staged; the user then
    // wrote a file of their own under the NFC name.
    await git.remove({ fs, dir, gitdir, filepath: nfc })
    await fs.rm(`${dir}/${nfc}`)
    await fs.write(`${dir}/${nfd}`, 'base\n')
    await git.add({ fs, dir, gitdir, filepath: nfd })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
    await fs.write(`${dir}/${nfc}`, 'mine\n')

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('untracked')
    expect(await fs.read(`${dir}/${nfc}`, 'utf8')).toBe('mine\n')
  })

  it('refuses to lose a same-size edit made in the same second as the merge', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-abortMerge-edge-racy')
    wholeSecondTimes(fs)
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/t.txt`, 't\n')
    await git.add({ fs, dir, gitdir, filepath: 't.txt' })
    await git.commit({ fs, dir, gitdir, message: 'base', author })
    // Start right after a second boundary, so the rest fits in one second.
    for (;;) {
      nodefs.writeFileSync(`${dir}/probe`, 'x')
      if (nodefs.statSync(`${dir}/probe`).mtimeMs % 1000 < 100) break
    }
    nodefs.unlinkSync(`${dir}/probe`)
    await fs.write(`${dir}/t.txt`, 'theirs\n')
    await git.add({ fs, dir, gitdir, filepath: 't.txt' })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
    await fs.write(`${dir}/t.txt`, 'MINE!!\n')

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(await fs.read(`${dir}/t.txt`, 'utf8')).toBe('MINE!!\n')
  })

  it('does not advise staging the changes it refuses to lose', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-message',
      { 't.txt': 't\n' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/t.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 't.txt' })
      }
    )
    await fs.write(`${dir}/t.txt`, 'my edit\n')

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('modified')
    expect(error.message).not.toContain('stage')
  })

  it('splits paths only on slashes when it removes emptied folders', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-backslash'
    )
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/sub/k.txt`, 'k\n')
    await git.add({ fs, dir, gitdir, filepath: 'sub/k.txt' })
    await git.commit({ fs, dir, gitdir, message: 'base', author })
    // The merge added "\x", a legal name outside Windows.
    await fs.write(`${dir}/\\x`, 'x\n')
    const oid = await git.writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('x\n'),
    })
    await git.updateIndex({ fs, dir, gitdir, filepath: '\\x', oid, add: true })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
    await fs.rmdir(`${dir}/sub`, { recursive: true })

    expect(await abort({ fs, dir, gitdir })).toBe(null)
    expect(nodefs.existsSync(dir)).toBe(true)
    expect(nodefs.existsSync(`${dir}/\\x`)).toBe(false)
  })

  it('refuses to overwrite an untracked file that a .gitignore pattern matches only in another case', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-ignore-case',
      { '.gitignore': 'notes.txt\n', 'Notes.txt': 'head\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'Notes.txt' })
        await fs.rm(`${dir}/Notes.txt`)
      }
    )
    await fs.write(`${dir}/Notes.txt`, 'mine\n')
    // As git sets it on a case-sensitive disk.
    await git.setConfig({ fs, gitdir, path: 'core.ignorecase', value: false })

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('untracked')
    expect(await fs.read(`${dir}/Notes.txt`, 'utf8')).toBe('mine\n')
  })

  // git matches ignore patterns in any case where core.ignorecase is true
  // (a case-insensitive disk).
  it('overwrites an untracked file that a .gitignore pattern matches in another case, where core.ignorecase is true', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-ignore-case-on',
      { '.gitignore': 'notes.txt\n', 'Notes.txt': 'head\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'Notes.txt' })
        await fs.rm(`${dir}/Notes.txt`)
      }
    )
    await fs.write(`${dir}/Notes.txt`, 'mine\n')
    await git.setConfig({ fs, gitdir, path: 'core.ignorecase', value: true })

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/Notes.txt`, 'utf8')).toBe('head\n')
  })

  it('reports a conflicted file in a folder that a file of HEAD replaces as not up to date', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-conflict-in-folder',
      { x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with a folder, and left x/a conflicted.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/a`, 'theirs\n')
        const base = await git.writeBlob({
          fs,
          dir,
          gitdir,
          blob: Buffer.from('base\n'),
        })
        const theirs = await git.writeBlob({
          fs,
          dir,
          gitdir,
          blob: Buffer.from('theirs\n'),
        })
        await GitIndexManager.acquire(
          { fs, gitdir, cache: {} },
          async index => {
            index.insert({ filepath: 'x/a', oid: base, stage: 1 })
            index.insert({ filepath: 'x/a', oid: theirs, stage: 3 })
          }
        )
      }
    )

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/a', reason: 'modified' })
  })

  it('refuses to delete, through another case of its name, a file whose index entry it keeps', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-kept-alias',
      { foo: 'f\n' },
      async ({ fs, dir, gitdir }) => {
        // The index also has Foo, staged with the bytes on disk at foo.
        const oid = await git.writeBlob({
          fs,
          dir,
          gitdir,
          blob: Buffer.from('f\n'),
        })
        await git.updateIndex({
          fs,
          dir,
          gitdir,
          filepath: 'Foo',
          oid,
          add: true,
        })
      }
    )
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'foo', reason: 'case' })
    expect(await fs.read(`${dir}/foo`, 'utf8')).toBe('f\n')
  })

  it('updates only the index for a path outside the sparse checkout', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-sparse',
      { 's.txt': 'head\n', 'a.txt': 'a\n' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/s.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 's.txt' })
        await fs.rm(`${dir}/s.txt`)
        await GitIndexManager.acquire(
          { fs, gitdir, cache: {} },
          async index => {
            index.entriesMap.get('s.txt').flags.skipWorktree = true
            index._dirty = true
          }
        )
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.exists(`${dir}/s.txt`)).toBe(false)
    const entry = await GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async index => index.entriesMap.get('s.txt')
    )
    const { blob } = await git.readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: 's.txt',
    })
    expect(Buffer.from(blob).toString()).toBe('head\n')
    expect(entry.oid).toBe(
      await git.writeBlob({ fs, gitdir, blob: Buffer.from('head\n') })
    )
    expect(entry.flags.skipWorktree).toBe(true)
  })

  it('reads every blob it writes before it deletes anything', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-missing-blob',
      { x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/y, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: 'x/y' })
      }
    )
    // The blob of x in HEAD is missing.
    const { oid } = await git.readBlob({ fs, gitdir, oid: head, filepath: 'x' })
    await fs.rm(`${gitdir}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.NotFoundError.code)
    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
  })

  it('refuses to overwrite a file of the user where the index has a submodule', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-file-over-gitlink',
      { sub: 'head\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge staged a submodule at sub; the user wrote a file there.
        await git.updateIndex({
          fs,
          dir,
          gitdir,
          filepath: 'sub',
          remove: true,
          force: true,
        })
        await git.updateIndex({
          fs,
          dir,
          gitdir,
          filepath: 'sub',
          oid: '1'.repeat(40),
          mode: 0o160000,
          add: true,
        })
        await fs.write(`${dir}/sub`, 'mine\n')
      }
    )

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.filepath).toBe('sub')
    expect(await fs.read(`${dir}/sub`, 'utf8')).toBe('mine\n')
  })

  it('refuses to remove a folder whose .git it lists in another case', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-dotgit-case',
      { '.gitignore': '.GIT/\n', d: 'd\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced d with d/y, staged; another repository's
        // folder sits in d as .GIT.
        await git.remove({ fs, dir, gitdir, filepath: 'd' })
        await fs.rm(`${dir}/d`)
        await fs.write(`${dir}/d/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: 'd/y' })
        await fs.write(`${dir}/d/.GIT/HEAD`, 'ref: refs/heads/main\n')
      }
    )
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('nested')
    expect(await fs.exists(`${dir}/d/.GIT/HEAD`)).toBe(true)
  })

  it('asks the ignore rules about the name the disk has', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-ignore-disk-name',
      { '.gitignore': '/Notes.txt\n', 'Notes.txt': 'head\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'Notes.txt' })
        await fs.rm(`${dir}/Notes.txt`)
      }
    )
    // The user's own file, which the pattern does not match.
    await fs.write(`${dir}/notes.txt`, 'mine\n')
    await git.setConfig({ fs, gitdir, path: 'core.ignorecase', value: false })
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('untracked')
    expect(await fs.read(`${dir}/notes.txt`, 'utf8')).toBe('mine\n')
  })

  it('refuses to remove a kept file that is in the way of a folder under another case', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-kept-lead'
    )
    await git.init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system with D and d/f.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const d = await git.writeTree({
      fs,
      gitdir,
      tree: [
        { mode: '100644', path: 'f', oid: await blob('f\n'), type: 'blob' },
      ],
    })
    const D = await blob('D\n')
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '100644', path: 'D', oid: D, type: 'blob' },
          { mode: '040000', path: 'd', oid: d, type: 'tree' },
        ],
      }),
    })
    // The index keeps D, with unstaged edits on disk; d/f is conflicted.
    await fs.write(`${dir}/D`, 'D\n')
    await git.add({ fs, dir, gitdir, filepath: 'D' })
    await fs.write(`${dir}/D`, 'edited\n')
    const ours = await blob('ours\n')
    const theirs = await blob('theirs\n')
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      index.insert({ filepath: 'd/f', oid: ours, stage: 2 })
      index.insert({ filepath: 'd/f', oid: theirs, stage: 3 })
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'D', reason: 'case' })
    expect(await fs.read(`${dir}/D`, 'utf8')).toBe('edited\n')
  })

  it('does not take an edit of a binary file for a line-ending change', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-binary-crlf',
      { 'b.bin': 'x' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/b.bin`, Buffer.from([0, 10]))
        await git.add({ fs, dir, gitdir, filepath: 'b.bin' })
      }
    )
    await fs.write(`${dir}/b.bin`, Buffer.from([0, 13, 10]))

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('modified')
    expect([...(await fs.read(`${dir}/b.bin`))]).toEqual([0, 13, 10])
  })

  it('refuses to remove a folder that holds the git folder of the repository', async () => {
    const { fs, dir } = await makeFixture('test-abortMerge-edge-gitdir-inside')
    const gitdir = `${dir}/d/meta`
    await git.init({ fs, dir, gitdir })
    // HEAD has a file d; the merge replaced it with d/y, staged. The git
    // folder sits in d, ignored.
    await fs.write(`${dir}/.gitignore`, 'meta/\n')
    await fs.write(`${dir}/d/y`, 'y\n')
    await git.add({ fs, dir, gitdir, filepath: ['.gitignore', 'd/y'] })
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          {
            mode: '100644',
            path: '.gitignore',
            oid: await blob('meta/\n'),
            type: 'blob',
          },
          { mode: '100644', path: 'd', oid: await blob('d\n'), type: 'blob' },
        ],
      }),
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('nested')
    expect(await fs.exists(`${gitdir}/HEAD`)).toBe(true)
  })

  it('takes a backslash in a name as part of the name when it checks ignore rules', async () => {
    if (process.platform === 'win32') return
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-backslash-ignore',
      { x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: 'x/y' })
      }
    )
    // An untracked file of the user's whose name ends in "\.git".
    await fs.write(`${dir}/x/notes\\.git`, 'mine\n')

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('untracked')
    expect(await fs.read(`${dir}/x/notes\\.git`, 'utf8')).toBe('mine\n')
  })

  it('refuses to delete, through another case of its name, a kept file with a non-ASCII name', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-kept-alias-unicode',
      { '\u00e9.txt': 'e\n' },
      async ({ fs, dir, gitdir }) => {
        // The index also has \u00c9.txt, staged with the bytes on disk.
        const oid = await git.writeBlob({
          fs,
          gitdir,
          blob: Buffer.from('e\n'),
        })
        await git.updateIndex({
          fs,
          dir,
          gitdir,
          filepath: '\u00c9.txt',
          oid,
          add: true,
        })
      }
    )
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: '\u00e9.txt', reason: 'case' })
    expect(await fs.read(`${dir}/\u00e9.txt`, 'utf8')).toBe('e\n')
  })

  it('drops a conflict below a kept file named in another case, without removing the file', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-kept-lead-index-only',
      { D: 'D\n' },
      async ({ fs, dir, gitdir }) => {
        // A conflict at d/f, a path HEAD does not have.
        const blob = text =>
          git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
        const ours = await blob('ours\n')
        const theirs = await blob('theirs\n')
        await GitIndexManager.acquire(
          { fs, gitdir, cache: {} },
          async index => {
            index.insert({ filepath: 'd/f', oid: ours, stage: 2 })
            index.insert({ filepath: 'd/f', oid: theirs, stage: 3 })
          }
        )
      }
    )
    await fs.write(`${dir}/D`, 'edited\n')
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/D`, 'utf8')).toBe('edited\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['D'])
  })

  it('does not read the blob of a path outside the sparse checkout that it only changes in the index', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-sparse-missing-blob',
      { 's.txt': 'head\n', 'a.txt': 'a\n' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/s.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 's.txt' })
        await fs.rm(`${dir}/s.txt`)
        await GitIndexManager.acquire(
          { fs, gitdir, cache: {} },
          async index => {
            index.entriesMap.get('s.txt').flags.skipWorktree = true
            index._dirty = true
          }
        )
      }
    )
    // HEAD's blob of s.txt is missing.
    const { oid } = await git.readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: 's.txt',
    })
    await fs.rm(`${gitdir}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    const entry = await GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async index => index.entriesMap.get('s.txt')
    )
    expect(entry.oid).toBe(oid)
    expect(entry.flags.skipWorktree).toBe(true)
    expect(await fs.exists(`${dir}/s.txt`)).toBe(false)
  })

  it('refuses to remove a folder that holds the git folder, however the git folder is spelled', async () => {
    const { fs, dir } = await makeFixture(
      'test-abortMerge-edge-gitdir-spelling'
    )
    await git.init({ fs, dir, gitdir: `${dir}/d/meta` })
    await fs.write(`${dir}/.gitignore`, 'd/\n')
    const blob = text =>
      git.writeBlob({ fs, gitdir: `${dir}/d/meta`, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir: `${dir}/d/meta`,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir: `${dir}/d/meta`,
        tree: [
          {
            mode: '100644',
            path: '.gitignore',
            oid: await blob('d/\n'),
            type: 'blob',
          },
          { mode: '100644', path: 'd', oid: await blob('d\n'), type: 'blob' },
        ],
      }),
    })
    await git.add({ fs, dir, gitdir: `${dir}/d/meta`, filepath: '.gitignore' })
    await fs.write(`${dir}/d/meta/MERGE_HEAD`, `${head}\n`)
    // The git folder given by another spelling of its path: relative to
    // the current folder.
    const cwd = process.cwd()
    let error = null
    try {
      process.chdir(dirname(dir))
      await git.abortMerge({ fs, dir, gitdir: `${basename(dir)}/d/meta` })
    } catch (e) {
      error = e
    } finally {
      process.chdir(cwd)
    }

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'd/meta', reason: 'nested' })
    expect(await fs.exists(`${dir}/d/meta/HEAD`)).toBe(true)
  })

  it('refuses to remove, as ignored, a file whose index entry it keeps', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-kept-ignored'
    )
    await git.init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system with D and d/f; d/f is
    // also matched by .gitignore.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const f = await blob('f\n')
    const ignore = await blob('/d/f\n')
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '100644', path: '.gitignore', oid: ignore, type: 'blob' },
          { mode: '100644', path: 'D', oid: await blob('D\n'), type: 'blob' },
          {
            mode: '040000',
            path: 'd',
            oid: await git.writeTree({
              fs,
              gitdir,
              tree: [{ mode: '100644', path: 'f', oid: f, type: 'blob' }],
            }),
            type: 'tree',
          },
        ],
      }),
    })
    // The index keeps .gitignore and d/f; the merge deleted D. d/f has an
    // unstaged edit.
    await fs.write(`${dir}/.gitignore`, '/d/f\n')
    await fs.write(`${dir}/d/f`, 'f\n')
    await git.add({
      fs,
      dir,
      gitdir,
      filepath: ['.gitignore', 'd/f'],
      force: true,
    })
    await fs.write(`${dir}/d/f`, 'edited\n')
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'd/f', reason: 'modified' })
    expect(await fs.read(`${dir}/d/f`, 'utf8')).toBe('edited\n')
  })

  it('takes time in proportion to the files it checks, not to their square', async () => {
    // The merge replaced x with a folder of `count` files, staged; abort
    // restores x. Returns the seconds the abort took.
    const time = async count => {
      const { fs, dir, gitdir } = await mergeRepo(
        `test-abortMerge-edge-many-files-${count}`,
        { x: 'x\n' },
        async ({ fs, dir, gitdir }) => {
          await git.remove({ fs, dir, gitdir, filepath: 'x' })
          await fs.rm(`${dir}/x`)
          const oid = await git.writeBlob({
            fs,
            gitdir,
            blob: Buffer.from('n\n'),
          })
          nodefs.mkdirSync(`${dir}/x`)
          for (let n = 0; n < count; n++) {
            nodefs.writeFileSync(`${dir}/x/f${n}`, 'n\n')
          }
          await GitIndexManager.acquire(
            { fs, gitdir, cache: {} },
            async index => {
              for (let n = 0; n < count; n++) {
                index.insert({
                  filepath: `x/f${n}`,
                  oid,
                  stats: nodefs.statSync(`${dir}/x/f${n}`),
                })
              }
            }
          )
        }
      )
      const start = Date.now()
      expect(await abort({ fs, dir, gitdir })).toBe(null)
      const seconds = (Date.now() - start) / 1000
      expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['x'])
      return seconds
    }
    await time(500) // warm up
    const small = await time(1500)
    const large = await time(6000)
    // 4 times the files: about 4 times the time, not 16.
    expect(large / small).toBeLessThan(9)
  })

  it('deletes a staged file whose name another kept path, gone from disk, differs from only in case', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-kept-gone-alias',
      { foo: 'f\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge staged Foo; the user deleted foo, which the index keeps.
        await fs.write(`${dir}/Foo`, 'F\n')
        await git.add({ fs, dir, gitdir, filepath: 'Foo' })
      }
    )
    // Only where foo and Foo are two files: where they are one, writing Foo
    // replaced the bytes of foo.
    if ((await fs.read(`${dir}/foo`, 'utf8')) === 'F\n') return
    await fs.rm(`${dir}/foo`)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.exists(`${dir}/Foo`)).toBe(false)
    expect(await fs.exists(`${dir}/foo`)).toBe(false)
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['foo'])
  })

  it('never writes a symlink as a file over a file it could not remove', async () => {
    if (process.platform === 'win32') return
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-link-unlink-denied'
    )
    await git.init({ fs, dir, gitdir })
    // HEAD has the symlink l; the merge staged a file l instead.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '120000', path: 'l', oid: await blob('a'), type: 'blob' },
        ],
      }),
    })
    await fs.write(`${dir}/l`, 'x\n')
    await git.add({ fs, dir, gitdir, filepath: 'l' })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    // Another hard link to l outside the working tree; the disk refuses to
    // remove l, and has no symlinks.
    const outside = `${dir}-outside.txt`
    nodefs.linkSync(`${dir}/l`, outside)
    const unlink = fs._unlink
    fs._unlink = async (p, ...args) => {
      if (p.endsWith('/l')) throw fail('EPERM', p)
      return unlink(p, ...args)
    }
    fs._symlink = async p => {
      throw fail('ENOSYS', p)
    }

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe('EPERM')
    expect(nodefs.readFileSync(outside, 'utf8')).toBe('x\n')
    expect(nodefs.readFileSync(`${dir}/l`, 'utf8')).toBe('x\n')
    nodefs.unlinkSync(outside)
  })

  itSymlink(
    'refuses to lose a symlink the user replaced with a file, where links are symlinks',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-edge-link-replaced-by-file'
      )
      await git.init({ fs, dir, gitdir })
      // isomorphic-git's init writes core.symlinks false; git's default is
      // true.
      await git.setConfig({ fs, gitdir, path: 'core.symlinks', value: true })
      // HEAD has the symlink l to a; the merge staged l as a symlink to
      // target; the user replaced it with a file holding "target".
      const blob = text =>
        git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
      const head = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'base',
        author,
        tree: await git.writeTree({
          fs,
          gitdir,
          tree: [
            { mode: '120000', path: 'l', oid: await blob('a'), type: 'blob' },
          ],
        }),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'l',
        oid: await blob('target'),
        mode: 0o120000,
        add: true,
      })
      await fs.write(`${dir}/l`, 'target')
      await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

      const error = await abort({ fs, dir, gitdir })

      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'l', reason: 'modified' })
      expect((await fsp.lstat(`${dir}/l`)).isFile()).toBe(true)
    }
  )

  it('makes a submodule folder after a file named in another case, as git does', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-case-submodule-last'
    )
    await git.init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system, with a submodule Sub
    // and a file sub; neither is in the index or on disk.
    const blob = await git.writeBlob({ fs, gitdir, blob: Buffer.from('s\n') })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '160000', path: 'Sub', oid: '1'.repeat(40), type: 'commit' },
          { mode: '100644', path: 'sub', oid: blob, type: 'blob' },
        ],
      }),
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect((await fs.lstat(`${dir}/Sub`)).isDirectory()).toBe(true)
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['Sub', 'sub'])
  })

  it('refuses to delete a file of the git folder of the repository', async () => {
    const { fs, dir } = await makeFixture('test-abortMerge-edge-gitdir-file')
    const gitdir = `${dir}/meta`
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
    const head = await git.commit({ fs, dir, gitdir, message: 'base', author })
    // The index also has meta/config, as it is on disk; HEAD does not.
    const config = await fs.read(`${gitdir}/config`)
    const oid = await git.writeBlob({ fs, gitdir, blob: config })
    await git.updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'meta/config',
      oid,
      add: true,
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'meta/config', reason: 'nested' })
    expect(await fs.exists(`${gitdir}/config`)).toBe(true)
  })

  it('takes a symlink held as a file, where the file system has no symlinks, as unchanged in a later abort', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-link-file-again'
    )
    await git.init({ fs, dir, gitdir })
    await git.setConfig({ fs, gitdir, path: 'core.symlinks', value: true })
    // HEAD has the symlink l to a; the merge staged l as a link to b, and
    // the disk, which has no symlinks, holds it as a file.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '120000', path: 'l', oid: await blob('a'), type: 'blob' },
        ],
      }),
    })
    await git.updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'l',
      oid: await blob('b'),
      mode: 0o120000,
      add: true,
    })
    await fs.write(`${dir}/l`, 'b')
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    fs._readlink = async p => {
      throw fail('ENOSYS', p)
    }
    fs._symlink = async p => {
      throw fail('ENOSYS', p)
    }

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/l`, 'utf8')).toBe('a')
  })

  it('compares a symlink held as a file by its bytes, without line-ending conversion', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-link-file-crlf'
    )
    await git.init({ fs, dir, gitdir })
    await git.setConfig({ fs, gitdir, path: 'core.autocrlf', value: true })
    // core.symlinks is false: links are files. The merge staged l as a link
    // to "target\n"; the file holds "target\r\n", another target.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '120000', path: 'l', oid: await blob('a'), type: 'blob' },
        ],
      }),
    })
    await git.updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'l',
      oid: await blob('target\n'),
      mode: 0o120000,
      add: true,
    })
    await fs.write(`${dir}/l`, 'target\r\n')
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'l', reason: 'modified' })
    expect(await fs.read(`${dir}/l`, 'utf8')).toBe('target\r\n')
  })

  it('removes a folder in the way by the names its folders list, also ones holding a backslash', async () => {
    if (process.platform === 'win32') return
    const { dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-remove-backslash'
    )
    // A file system with a one-argument rmdir and no rm: isomorphic-git
    // removes folders itself there.
    const client = {
      readFile: fsp.readFile.bind(fsp),
      writeFile: fsp.writeFile.bind(fsp),
      unlink: fsp.unlink.bind(fsp),
      readdir: fsp.readdir.bind(fsp),
      mkdir: fsp.mkdir.bind(fsp),
      rmdir: p => fsp.rmdir(p),
      stat: fsp.stat.bind(fsp),
      lstat: fsp.lstat.bind(fsp),
      readlink: fsp.readlink.bind(fsp),
      symlink: fsp.symlink.bind(fsp),
      chmod: fsp.chmod.bind(fsp),
    }
    await git.init({ fs: client, dir, gitdir })
    await fsp.writeFile(`${dir}/x`, 'x\n')
    await git.add({ fs: client, dir, gitdir, filepath: 'x' })
    const head = await git.commit({
      fs: client,
      dir,
      gitdir,
      message: 'base',
      author,
    })
    // The merge replaced x with x/y, staged; an empty folder "q\z" sits in x.
    await git.remove({ fs: client, dir, gitdir, filepath: 'x' })
    await fsp.rm(`${dir}/x`)
    await fsp.mkdir(`${dir}/x/q\\z`, { recursive: true })
    await fsp.writeFile(`${dir}/x/y`, 'y\n')
    await git.add({ fs: client, dir, gitdir, filepath: 'x/y' })
    await fsp.writeFile(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    expect(await abort({ fs: client, dir, gitdir })).toBe(null)

    expect(await fsp.readFile(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await git.listFiles({ fs: client, dir, gitdir })).toEqual(['x'])
  })

  it('takes a folder for a git folder only if its HEAD holds a ref or an object id', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-not-git-folder',
      { 'assets/logo': 'L\n' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/assets/logo`, 'M\n')
        await git.add({ fs, dir, gitdir, filepath: 'assets/logo' })
      }
    )
    // An ordinary folder that happens to hold a file HEAD and folders
    // objects and refs.
    await fs.write(`${dir}/assets/HEAD`, 'not a ref\n')
    await fs.mkdir(`${dir}/assets/objects`)
    await fs.mkdir(`${dir}/assets/refs`)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/assets/logo`, 'utf8')).toBe('L\n')
  })

  it('refuses, before deleting anything, a file of HEAD whose object is not a blob', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-not-blob'
    )
    await git.init({ fs, dir, gitdir })
    // HEAD has a file x whose object is a tree; the merge replaced x with
    // x/y, staged.
    const inner = await git.writeTree({ fs, gitdir, tree: [] })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [{ mode: '100644', path: 'x', oid: inner, type: 'blob' }],
      }),
    })
    await fs.write(`${dir}/x/y`, 'y\n')
    await git.add({ fs, dir, gitdir, filepath: 'x/y' })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.ObjectTypeError.code)
    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('y\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['x/y'])
  })

  it('takes a folder for a git folder for every HEAD spelling git accepts', async () => {
    for (const spelling of [
      'ref: refs/heads/main\n',
      'ref:  refs/heads/main\n',
      'ref:refs/heads/main\n',
      `${'a'.repeat(40)}\n`,
      `${'A'.repeat(40)}\n`,
    ]) {
      const { fs, dir, gitdir } = await mergeRepo(
        'test-abortMerge-edge-head-spellings',
        { '.gitignore': 'repo/\n', d: 'd\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge replaced d with d/y, staged; a bare repository sits in
          // d, ignored.
          await git.remove({ fs, dir, gitdir, filepath: 'd' })
          await fs.rm(`${dir}/d`)
          await fs.write(`${dir}/d/y`, 'y\n')
          await git.add({ fs, dir, gitdir, filepath: 'd/y' })
          await fs.write(`${dir}/d/repo/HEAD`, spelling)
          await fs.mkdir(`${dir}/d/repo/objects`)
          await fs.mkdir(`${dir}/d/repo/refs`)
        }
      )

      const error = await abort({ fs, dir, gitdir })

      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'd/repo', reason: 'nested' })
      expect(await fs.read(`${dir}/d/repo/HEAD`, 'utf8')).toBe(spelling)
    }
  })

  itSymlink(
    'does not take a file as ignored by the rules of a .gitignore that is a symlink',
    async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        'test-abortMerge-edge-gitignore-symlink',
        { notes: 'head\n' },
        async ({ fs, dir, gitdir }) => {
          await git.remove({ fs, dir, gitdir, filepath: 'notes' })
          await fs.rm(`${dir}/notes`)
        }
      )
      // The user's own notes; the only rule for it is in a .gitignore that
      // is a symlink to a file outside the working tree.
      await fs.write(`${dir}/notes`, 'mine\n')
      const rules = `${dir}-rules`
      nodefs.writeFileSync(rules, '/notes\n')
      nodefs.symlinkSync(rules, `${dir}/.gitignore`)

      const error = await abort({ fs, dir, gitdir })

      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'notes', reason: 'untracked' })
      expect(await fs.read(`${dir}/notes`, 'utf8')).toBe('mine\n')
      nodefs.unlinkSync(rules)
    }
  )

  it('refuses to restore a file below a file of the user where the index only has a submodule conflict', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-gitlink-conflict-lead'
    )
    await git.init({ fs, dir, gitdir })
    // HEAD has sub/f; the index has only a submodule conflict at sub; the
    // user wrote a file sub.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          {
            mode: '040000',
            path: 'sub',
            oid: await git.writeTree({
              fs,
              gitdir,
              tree: [
                {
                  mode: '100644',
                  path: 'f',
                  oid: await blob('f\n'),
                  type: 'blob',
                },
              ],
            }),
            type: 'tree',
          },
        ],
      }),
    })
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      index.insert({ filepath: 'sub', oid: '1'.repeat(40), stage: 2, stats })
      index.insert({ filepath: 'sub', oid: '2'.repeat(40), stage: 3, stats })
    })
    await fs.write(`${dir}/sub`, 'mine\n')
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'sub', reason: 'untracked' })
    expect(await fs.read(`${dir}/sub`, 'utf8')).toBe('mine\n')
  })

  itSymlink(
    'reads a symlink as a link also where lstat reports no mode',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-edge-link-no-mode'
      )
      await git.init({ fs, dir, gitdir })
      // HEAD has the symlink l to a; the merge staged l as a link to b. On
      // disk, l links to other.txt, a file that holds "b".
      const blob = text =>
        git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
      const head = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'base',
        author,
        tree: await git.writeTree({
          fs,
          gitdir,
          tree: [
            { mode: '120000', path: 'l', oid: await blob('a'), type: 'blob' },
          ],
        }),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'l',
        oid: await blob('b'),
        mode: 0o120000,
        add: true,
      })
      await fs.write(`${dir}/other.txt`, 'b')
      nodefs.symlinkSync('other.txt', `${dir}/l`)
      await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
      // A file system whose lstat gives a symlink no mode.
      const lstat = fs._lstat
      fs._lstat = async (...args) => {
        const st = await lstat(...args)
        if (!st.isSymbolicLink()) return st
        return {
          isFile: () => false,
          isDirectory: () => false,
          isSymbolicLink: () => true,
          ino: st.ino,
          dev: st.dev,
          mode: 0,
          uid: st.uid,
          gid: st.gid,
          size: st.size,
          mtimeMs: st.mtimeMs,
          ctimeMs: st.ctimeMs,
        }
      }

      const error = await abort({ fs, dir, gitdir })

      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'l', reason: 'modified' })
      expect(nodefs.readlinkSync(`${dir}/l`)).toBe('other.txt')
    }
  )

  itSymlink(
    'takes a folder for a git folder also when its objects folder is a symlink',
    async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        'test-abortMerge-edge-git-folder-symlinked-objects',
        { '.gitignore': 'repo/\n', d: 'd\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge replaced d with d/y, staged; a bare repository whose
          // objects folder is a symlink sits in d, ignored.
          await git.remove({ fs, dir, gitdir, filepath: 'd' })
          await fs.rm(`${dir}/d`)
          await fs.write(`${dir}/d/y`, 'y\n')
          await git.add({ fs, dir, gitdir, filepath: 'd/y' })
          await fs.write(`${dir}/d/repo/HEAD`, 'ref: refs/heads/main\n')
          await fs.mkdir(`${dir}/d/repo/refs`)
          nodefs.mkdirSync(`${dir}-objects`, { recursive: true })
          nodefs.symlinkSync(`${dir}-objects`, `${dir}/d/repo/objects`)
        }
      )

      const error = await abort({ fs, dir, gitdir })

      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'd/repo', reason: 'nested' })
      expect(await fs.exists(`${dir}/d/repo/HEAD`)).toBe(true)
      nodefs.rmSync(`${dir}-objects`, { recursive: true, force: true })
    }
  )

  itSymlink(
    'still uses the exclude rules when a .gitignore is a symlink',
    async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        'test-abortMerge-edge-exclude-with-symlinked-gitignore',
        { notes: 'head\n' },
        async ({ fs, dir, gitdir }) => {
          await git.remove({ fs, dir, gitdir, filepath: 'notes' })
          await fs.rm(`${dir}/notes`)
        }
      )
      // notes is excluded in .git/info/exclude; .gitignore is a symlink.
      await fs.write(`${gitdir}/info/exclude`, '/notes\n')
      const rules = `${dir}-rules`
      nodefs.writeFileSync(rules, '*.tmp\n')
      nodefs.symlinkSync(rules, `${dir}/.gitignore`)
      await fs.write(`${dir}/notes`, 'ignored copy\n')

      expect(await abort({ fs, dir, gitdir })).toBe(null)

      expect(await fs.read(`${dir}/notes`, 'utf8')).toBe('head\n')
      nodefs.unlinkSync(rules)
    }
  )

  itSymlink(
    'takes a folder for a git folder also when its HEAD is a symlink to a ref',
    async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        'test-abortMerge-edge-git-folder-symlinked-head',
        { '.gitignore': 'repo/\n', d: 'd\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge replaced d with d/y, staged; a bare repository whose
          // HEAD is a symlink to refs/heads/main sits in d, ignored.
          await git.remove({ fs, dir, gitdir, filepath: 'd' })
          await fs.rm(`${dir}/d`)
          await fs.write(`${dir}/d/y`, 'y\n')
          await git.add({ fs, dir, gitdir, filepath: 'd/y' })
          await fs.write(`${dir}/d/repo/refs/heads/main`, `${'a'.repeat(40)}\n`)
          await fs.mkdir(`${dir}/d/repo/objects`)
          nodefs.symlinkSync('refs/heads/main', `${dir}/d/repo/HEAD`)
        }
      )

      const error = await abort({ fs, dir, gitdir })

      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'd/repo', reason: 'nested' })
      expect(nodefs.readlinkSync(`${dir}/d/repo/HEAD`)).toBe('refs/heads/main')
    }
  )

  itSymlink(
    'does not delete through a folder that became a symlink after the checks',
    async () => {
      const { fs, dir, gitdir, head } = await mergeRepo(
        'test-abortMerge-edge-folder-swapped-for-link',
        { 'u.txt': 'u\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge added n/a.txt and changed u.txt, both staged.
          await fs.write(`${dir}/n/a.txt`, 'a\n')
          await fs.write(`${dir}/u.txt`, 'theirs\n')
          await git.add({ fs, dir, gitdir, filepath: ['n/a.txt', 'u.txt'] })
        }
      )
      // Outside the working tree, a file that the swap below exposes.
      const outside = `${dir}-outside`
      nodefs.mkdirSync(outside, { recursive: true })
      nodefs.writeFileSync(`${outside}/a.txt`, 'a\n')
      // After the checks, when abort reads the blob of u.txt to write it,
      // another writer replaces the folder n with a symlink to outside.
      const { oid } = await git.readBlob({
        fs,
        gitdir,
        oid: head,
        filepath: 'u.txt',
      })
      const object = `${oid.slice(0, 2)}/${oid.slice(2)}`
      const readFile = fs._readFile
      let swapped = false
      fs._readFile = async (filepath, ...args) => {
        if (!swapped && filepath.endsWith(object)) {
          swapped = true
          nodefs.rmSync(`${dir}/n`, { recursive: true, force: true })
          nodefs.symlinkSync(outside, `${dir}/n`)
        }
        return readFile(filepath, ...args)
      }

      expect(await abort({ fs, dir, gitdir })).toBe(null)

      expect(swapped).toBe(true)
      expect(nodefs.readFileSync(`${outside}/a.txt`, 'utf8')).toBe('a\n')
      expect(await fs.read(`${dir}/u.txt`, 'utf8')).toBe('u\n')
      nodefs.rmSync(outside, { recursive: true, force: true })
    }
  )

  // Runs `change` when abort reads the blob of u.txt in HEAD: after its
  // checks, before it deletes anything.
  async function afterChecks(fs, gitdir, head, change) {
    const { oid } = await git.readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: 'u.txt',
    })
    const object = `${oid.slice(0, 2)}/${oid.slice(2)}`
    const readFile = fs._readFile
    let done = false
    fs._readFile = async (filepath, ...args) => {
      if (!done && filepath.endsWith(object)) {
        done = true
        change()
      }
      return readFile(filepath, ...args)
    }
    return () => done
  }

  it('stops, losing nothing, when a staged new file is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-late-edit',
      { 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge added n.txt and changed u.txt, both staged.
        await fs.write(`${dir}/n.txt`, 'n\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['n.txt', 'u.txt'] })
      }
    )
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/n.txt`, 'late edit\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'n.txt', reason: 'modified' })
    expect(await fs.read(`${dir}/n.txt`, 'utf8')).toBe('late edit\n')
    // The index was not written: the merge is still there to abort.
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['n.txt', 'u.txt'])
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  itSymlink(
    'removes emptied folders only through real folders, never a symlink',
    async () => {
      const { fs, dir, gitdir, head } = await mergeRepo(
        'test-abortMerge-edge-cleanup-through-link',
        { 'u.txt': 'u\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge added n/d/a, staged, then it was deleted from disk;
          // the empty folder n/d stays. The merge also changed u.txt.
          await fs.write(`${dir}/n/d/a`, 'a\n')
          await fs.write(`${dir}/u.txt`, 'theirs\n')
          await git.add({ fs, dir, gitdir, filepath: ['n/d/a', 'u.txt'] })
          await fs.rm(`${dir}/n/d/a`)
        }
      )
      // Outside the working tree, an empty folder d that the swap below
      // exposes.
      const outside = `${dir}-outside`
      nodefs.mkdirSync(`${outside}/d`, { recursive: true })
      const changed = await afterChecks(fs, gitdir, head, () => {
        nodefs.rmSync(`${dir}/n`, { recursive: true, force: true })
        nodefs.symlinkSync(outside, `${dir}/n`)
      })

      expect(await abort({ fs, dir, gitdir })).toBe(null)

      expect(changed()).toBe(true)
      expect(nodefs.existsSync(`${outside}/d`)).toBe(true)
      nodefs.rmSync(outside, { recursive: true, force: true })
    }
  )

  it('stops, losing nothing, when a staged file in the way of a file of HEAD is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-late-edit-lead',
      { 'x/y': 'y\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced the folder x with a file x, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'x/y' })
        nodefs.rmSync(`${dir}/x`, { recursive: true })
        await fs.write(`${dir}/x`, 'x\n')
        await git.add({ fs, dir, gitdir, filepath: 'x' })
      }
    )
    // After the checks, when abort reads the blob of x/y to write it, the
    // user edits x.
    const { oid } = await git.readBlob({
      fs,
      gitdir,
      oid: head,
      filepath: 'x/y',
    })
    const object = `${oid.slice(0, 2)}/${oid.slice(2)}`
    const readFile = fs._readFile
    let edited = false
    fs._readFile = async (filepath, ...args) => {
      if (!edited && filepath.endsWith(object)) {
        edited = true
        nodefs.writeFileSync(`${dir}/x`, 'late edit\n')
      }
      return readFile(filepath, ...args)
    }

    const error = await abort({ fs, dir, gitdir })

    expect(edited).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x', reason: 'modified' })
    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('late edit\n')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when a file appears after the checks in the way of a folder it restores', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-new-lead',
      { 'n/a': 'a\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted n/a and changed u.txt, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'n/a' })
        nodefs.rmSync(`${dir}/n`, { recursive: true })
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'u.txt' })
      }
    )
    // After the checks, another writer creates a file n.
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/n`, 'appeared\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'n', reason: 'untracked' })
    expect(await fs.read(`${dir}/n`, 'utf8')).toBe('appeared\n')
  })

  it('stops, losing nothing, when a staged file in a folder it replaces is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-late-edit-in-folder',
      { x: 'x\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/y and changed u.txt, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['x/y', 'u.txt'] })
      }
    )
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/x/y`, 'late edit\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/y', reason: 'modified' })
    expect(await fs.read(`${dir}/x/y`, 'utf8')).toBe('late edit\n')
  })

  it('stops, losing nothing, when a file appears after the checks in a folder it replaces', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-new-file-in-folder',
      { x: 'x\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['x/y', 'u.txt'] })
      }
    )
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/x/new`, 'appeared\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/new', reason: 'untracked' })
    expect(await fs.read(`${dir}/x/new`, 'utf8')).toBe('appeared\n')
  })

  it('stops, losing nothing, when a staged file named in another case than a folder it restores is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-late-edit-alias',
      { 'x/y': 'y\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced the folder x with a file X, and changed u.txt.
        await git.remove({ fs, dir, gitdir, filepath: 'x/y' })
        nodefs.rmSync(`${dir}/x`, { recursive: true })
        await fs.write(`${dir}/X`, 'X\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['X', 'u.txt'] })
      }
    )
    caseInsensitive(fs)
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/X`, 'late edit\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'X', reason: 'modified' })
    expect(nodefs.readFileSync(`${dir}/X`, 'utf8')).toBe('late edit\n')
  })

  it('removes a folder by the ignore rules the checks used, also when the abort restores .gitignore', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-ignore-rules-change',
      { '.gitignore': '', x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge staged a .gitignore that ignores x/note, and replaced x
        // with x/y; the ignored x/note is on disk.
        await fs.write(`${dir}/.gitignore`, '/x/note\n')
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: ['.gitignore', 'x/y'] })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
    expect(await fs.read(`${dir}/.gitignore`, 'utf8')).toBe('')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
      '.gitignore',
      'x',
    ])
  })

  it('stops, losing nothing, when a file it deleted is back before it removes its folder', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-deleted-file-back',
      { '.gitignore': '/x/note\n', x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/d/a, staged; the ignored x/note keeps
        // the folder x.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/d/a`, 'a\n')
        await git.add({ fs, dir, gitdir, filepath: 'x/d/a' })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )
    // Once the deletions remove the emptied folder x/d, another writer
    // puts x/d/a back with other content.
    const rmdir = fs._rmdir
    let back = false
    fs._rmdir = async (filepath, ...args) => {
      const result = await rmdir(filepath, ...args)
      if (!back && filepath === `${dir}/x/d`) {
        back = true
        nodefs.mkdirSync(`${dir}/x/d`)
        nodefs.writeFileSync(`${dir}/x/d/a`, 'new\n')
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(back).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/d/a', reason: 'modified' })
    expect(await fs.read(`${dir}/x/d/a`, 'utf8')).toBe('new\n')
  })

  it('stops, losing nothing, when a file appears in the way of a path under another case of one it just wrote', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-written-other-case'
    )
    // Only where D and d are two names.
    await fs.write(`${dir}/Probe`, 'p')
    const folds = await fs.exists(`${dir}/probe`)
    await fs.rm(`${dir}/Probe`)
    if (folds) return
    await git.init({ fs, dir, gitdir })
    // HEAD has D and d/x; the merge deleted both.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '100644', path: 'D', oid: await blob('D\n'), type: 'blob' },
          {
            mode: '040000',
            path: 'd',
            oid: await git.writeTree({
              fs,
              gitdir,
              tree: [
                {
                  mode: '100644',
                  path: 'x',
                  oid: await blob('x\n'),
                  type: 'blob',
                },
              ],
            }),
            type: 'tree',
          },
        ],
      }),
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    // Once D is written, another writer creates a file d.
    const writeFile = fs._writeFile
    let appeared = false
    fs._writeFile = async (filepath, ...args) => {
      const result = await writeFile(filepath, ...args)
      if (!appeared && filepath === `${dir}/D`) {
        appeared = true
        nodefs.writeFileSync(`${dir}/d`, 'mine\n')
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(appeared).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'd', reason: 'untracked' })
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mine\n')
  })

  it('restores a file and a folder whose names differ only in case on the way, as git does', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-case-file-and-folder'
    )
    await git.init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system with D/x and d/x/f;
    // neither is in the index or on disk.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const tree = entries => git.writeTree({ fs, gitdir, tree: entries })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await tree([
        {
          mode: '040000',
          path: 'D',
          oid: await tree([
            { mode: '100644', path: 'x', oid: await blob('x'), type: 'blob' },
          ]),
          type: 'tree',
        },
        {
          mode: '040000',
          path: 'd',
          oid: await tree([
            {
              mode: '040000',
              path: 'x',
              oid: await tree([
                {
                  mode: '100644',
                  path: 'f',
                  oid: await blob('f'),
                  type: 'blob',
                },
              ]),
              type: 'tree',
            },
          ]),
          type: 'tree',
        },
      ]),
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    // git ends the same way: d/x/f written over D/x, both in the index.
    expect(await fs.read(`${dir}/d/x/f`, 'utf8')).toBe('f')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['D/x', 'd/x/f'])
  })

  it('stops, losing nothing, when a repository in a folder it replaces is repaired after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-repo-repaired',
      { '.gitignore': 'repo/\n', d: 'd\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced d with d/y and changed u.txt; an ignored folder
        // that is not yet a repository (its HEAD holds junk) sits in d.
        await git.remove({ fs, dir, gitdir, filepath: 'd' })
        await fs.rm(`${dir}/d`)
        await fs.write(`${dir}/d/y`, 'y\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['d/y', 'u.txt'] })
        await fs.write(`${dir}/d/repo/HEAD`, 'junk\n')
        await fs.mkdir(`${dir}/d/repo/objects`)
        await fs.mkdir(`${dir}/d/repo/refs`)
      }
    )
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/d/repo/HEAD`, 'ref: refs/heads/main\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'd/repo', reason: 'nested' })
    expect(await fs.read(`${dir}/d/repo/HEAD`, 'utf8')).toBe(
      'ref: refs/heads/main\n'
    )
  })

  it('stops, losing nothing, when a file is back where it deleted one in the way of a folder', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-lead-back',
      { 'x/y': 'y\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced the folder x with a file x, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'x/y' })
        nodefs.rmSync(`${dir}/x`, { recursive: true })
        await fs.write(`${dir}/x`, 'x\n')
        await git.add({ fs, dir, gitdir, filepath: 'x' })
      }
    )
    // Once the deletions remove x, another writer puts a file x back.
    const unlink = fs._unlink
    let back = false
    fs._unlink = async (filepath, ...args) => {
      const result = await unlink(filepath, ...args)
      if (!back && filepath === `${dir}/x`) {
        back = true
        nodefs.writeFileSync(`${dir}/x`, 'mine\n')
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(back).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x', reason: 'modified' })
    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('mine\n')
  })

  it('restores a file and a folder named in another case where it deleted a staged file, as git does', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-case-file-folder-staged'
    )
    await git.init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system with A/x and a/x/f;
    // the merge staged a file a/x instead.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const tree = entries => git.writeTree({ fs, gitdir, tree: entries })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await tree([
        {
          mode: '040000',
          path: 'A',
          oid: await tree([
            { mode: '100644', path: 'x', oid: await blob('x'), type: 'blob' },
          ]),
          type: 'tree',
        },
        {
          mode: '040000',
          path: 'a',
          oid: await tree([
            {
              mode: '040000',
              path: 'x',
              oid: await tree([
                {
                  mode: '100644',
                  path: 'f',
                  oid: await blob('f'),
                  type: 'blob',
                },
              ]),
              type: 'tree',
            },
          ]),
          type: 'tree',
        },
      ]),
    })
    await fs.write(`${dir}/a/x`, 'm')
    await git.add({ fs, dir, gitdir, filepath: 'a/x' })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/a/x/f`, 'utf8')).toBe('f')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['A/x', 'a/x/f'])
  })

  // A repository whose HEAD has `files` (a commit made on a case-sensitive
  // file system); the merge deleted them all, staged, and none is on disk.
  // A string is a file, an object a folder, null a submodule, an array a
  // symlink to its item. `folds`: the disk takes names in two cases as one.
  async function goneRepo(name, files, folds = true) {
    const { fs, dir, gitdir } = await makeFixture(name)
    await git.init({ fs, dir, gitdir })
    const write = async entries => {
      const tree = []
      for (const [path, value] of Object.entries(entries)) {
        const link = Array.isArray(value)
        const folder = !link && value !== null && typeof value === 'object'
        let oid = '1'.repeat(40)
        if (folder) oid = await write(value)
        else if (value !== null) {
          const blob = Buffer.from(link ? value[0] : value)
          oid = await git.writeBlob({ fs, gitdir, blob })
        }
        /** @type {'blob' | 'tree' | 'commit'} */
        const type = folder ? 'tree' : value === null ? 'commit' : 'blob'
        const mode = { tree: '040000', commit: '160000', blob: '100644' }[type]
        tree.push({ mode: link ? '120000' : mode, path, oid, type })
      }
      return git.writeTree({ fs, gitdir, tree })
    }
    const tree = await write(files)
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree,
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    if (folds) caseInsensitive(fs)
    return { fs, dir, gitdir }
  }

  // Runs `change` once the abort has written the file at `filepath`.
  function afterWrite(fs, filepath, change) {
    const writeFile = fs._writeFile
    let done = false
    fs._writeFile = async (path, ...args) => {
      const result = await writeFile(path, ...args)
      if (!done && path === filepath) {
        done = true
        change()
      }
      return result
    }
    return () => done
  }

  // git: the file written last takes the place of the folder written first.
  it('restores a folder and a file named in another case, the folder first, as git does', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-case-folder-file',
      { a: { X: { f: 'f' }, x: 'x' } }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/a/x`, 'utf8')).toBe('x')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['a/X/f', 'a/x'])
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(false)
  })

  it('restores two files and a folder that are one name in three cases, the last one written taking the place, as git does', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-case-three-names',
      { A: { x: 'one' }, a: { X: 'two', x: { f: 'three' } } }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/a/x/f`, 'utf8')).toBe('three')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
      'A/x',
      'a/X',
      'a/x/f',
    ])
  })

  it('stops, losing nothing, when a file it wrote is edited before a file named as it in another case replaces it', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-case-file-file-edit',
      { F: 'one', f: 'two' }
    )
    const edited = afterWrite(fs, `${dir}/F`, () =>
      nodefs.writeFileSync(`${dir}/F`, 'EDIT')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(edited()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'f', reason: 'modified' })
    expect(await fs.read(`${dir}/F`, 'utf8')).toBe('EDIT')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('restores two files named in two cases, the last one written taking the place, as git does', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-case-file-file',
      { F: 'one', f: 'two' }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/f`, 'utf8')).toBe('two')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['F', 'f'])
  })

  it('stops, losing nothing, when a file it wrote is edited before a file named as its folder in another case replaces the folder', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-case-folder-file-edit',
      { a: { X: { f: 'f' }, x: 'x' } }
    )
    const edited = afterWrite(fs, `${dir}/a/X/f`, () =>
      nodefs.writeFileSync(`${dir}/a/X/f`, 'EDIT')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(edited()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'a/x/f', reason: 'modified' })
    expect(await fs.read(`${dir}/a/X/f`, 'utf8')).toBe('EDIT')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when a file it wrote is edited before a folder named as it in another case replaces it', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-case-file-folder-edit',
      { A: { x: 'x' }, a: { x: { f: 'f' } } }
    )
    const edited = afterWrite(fs, `${dir}/A/x`, () =>
      nodefs.writeFileSync(`${dir}/A/x`, 'EDIT')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(edited()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'a/x', reason: 'modified' })
    expect(await fs.read(`${dir}/A/x`, 'utf8')).toBe('EDIT')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when a file appears after the checks where a file of HEAD goes', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-destination-appears',
      { 'n.txt': 'n\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted n.txt and changed u.txt, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'n.txt' })
        await fs.rm(`${dir}/n.txt`)
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'u.txt' })
      }
    )
    // After the checks, another writer creates n.txt.
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/n.txt`, 'mine\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'n.txt', reason: 'untracked' })
    expect(await fs.read(`${dir}/n.txt`, 'utf8')).toBe('mine\n')
  })

  it('stops, losing nothing, when a file is back under another case where it deleted one in the way of a folder', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-lead-back-alias',
      { 'x/y': 'y\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced the folder x with a file X, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'x/y' })
        nodefs.rmSync(`${dir}/x`, { recursive: true })
        await fs.write(`${dir}/X`, 'X\n')
        await git.add({ fs, dir, gitdir, filepath: 'X' })
      }
    )
    caseInsensitive(fs)
    // Once the deletions remove X, another writer puts a file X back.
    const unlink = fs._unlink
    let back = false
    fs._unlink = async (filepath, ...args) => {
      const result = await unlink(filepath, ...args)
      if (!back && /[/\\]X$/.test(filepath)) {
        back = true
        nodefs.writeFileSync(`${dir}/X`, 'mine\n')
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(back).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x', reason: 'modified' })
    expect(nodefs.readFileSync(`${dir}/X`, 'utf8')).toBe('mine\n')
  })

  it('restores a submodule whose folder a file below it, named in another case, already made', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-case-submodule-folder-made'
    )
    await git.init({ fs, dir, gitdir })
    // A commit made on a case-sensitive file system with a submodule Sub
    // and a file sub/f; neither is in the index or on disk.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const tree = entries => git.writeTree({ fs, gitdir, tree: entries })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await tree([
        { mode: '160000', path: 'Sub', oid: '1'.repeat(40), type: 'commit' },
        {
          mode: '040000',
          path: 'sub',
          oid: await tree([
            { mode: '100644', path: 'f', oid: await blob('f'), type: 'blob' },
          ]),
          type: 'tree',
        },
      ]),
    })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/sub/f`, 'utf8')).toBe('f')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['Sub', 'sub/f'])
  })

  it('removes an untracked file in the way of a conflicted path where it deleted a staged file of another case', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-lead-other-case-deleted'
    )
    // Only where D and d are two names.
    await fs.write(`${dir}/Probe`, 'p')
    const folds = await fs.exists(`${dir}/probe`)
    await fs.rm(`${dir}/Probe`)
    if (folds) return
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/D/f`, 'f\n')
    await git.add({ fs, dir, gitdir, filepath: 'D/f' })
    const head = await git.commit({ fs, dir, gitdir, message: 'base', author })
    // D/f is conflicted; the merge staged a new file d; an untracked file D
    // took the place of the folder D.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const ours = await blob('ours\n')
    const theirs = await blob('theirs\n')
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      index.delete({ filepath: 'D/f' })
      index.insert({ filepath: 'D/f', oid: ours, stage: 2 })
      index.insert({ filepath: 'D/f', oid: theirs, stage: 3 })
    })
    nodefs.rmSync(`${dir}/D`, { recursive: true })
    await fs.write(`${dir}/D`, 'untracked\n')
    await fs.write(`${dir}/d`, 'd\n')
    await git.add({ fs, dir, gitdir, filepath: 'd' })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    // As git does: the conflicted D/f is restored over the file in its way.
    expect(await fs.read(`${dir}/D/f`, 'utf8')).toBe('f\n')
    expect(await fs.exists(`${dir}/d`)).toBe(false)
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['D/f'])
  })

  it('stops, losing nothing, when a file appears in a folder it replaces while it removes the folder', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-file-appears-while-removing',
      { '.gitignore': '/x/note\n', x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/y, staged; the ignored x/note keeps x.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: 'x/y' })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )
    // Once the blobs are read, the second listing of x is the last check
    // before x is removed: right after it, another writer adds x/new.
    const { oid } = await git.readBlob({ fs, gitdir, oid: head, filepath: 'x' })
    const object = `${oid.slice(0, 2)}/${oid.slice(2)}`
    const readFile = fs._readFile
    const readdir = fs._readdir
    let armed = false
    let listings = 0
    let appeared = false
    fs._readFile = async (filepath, ...args) => {
      if (filepath.endsWith(object)) armed = true
      return readFile(filepath, ...args)
    }
    fs._readdir = async (filepath, ...args) => {
      const names = await readdir(filepath, ...args)
      if (armed && filepath === `${dir}/x` && ++listings === 2) {
        appeared = true
        nodefs.writeFileSync(`${dir}/x/new`, 'appeared\n')
      }
      return names
    }

    const error = await abort({ fs, dir, gitdir })

    expect(appeared).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/new', reason: 'untracked' })
    expect(await fs.read(`${dir}/x/new`, 'utf8')).toBe('appeared\n')
  })

  it('stops, losing nothing, when a file it deleted is back although it also deleted another of the same name in another case', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-deleted-both-cases'
    )
    // Only where D and d are two names.
    await fs.write(`${dir}/Probe`, 'p')
    const folds = await fs.exists(`${dir}/probe`)
    await fs.rm(`${dir}/Probe`)
    if (folds) return
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/D/f`, 'f\n')
    await git.add({ fs, dir, gitdir, filepath: 'D/f' })
    const head = await git.commit({ fs, dir, gitdir, message: 'base', author })
    // The merge replaced the folder D with a file D, and added a file d.
    await git.remove({ fs, dir, gitdir, filepath: 'D/f' })
    nodefs.rmSync(`${dir}/D`, { recursive: true })
    await fs.write(`${dir}/D`, 'D\n')
    await fs.write(`${dir}/d`, 'd\n')
    await git.add({ fs, dir, gitdir, filepath: ['D', 'd'] })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    // Once the deletions remove D, another writer puts a file D back.
    const unlink = fs._unlink
    let back = false
    fs._unlink = async (filepath, ...args) => {
      const result = await unlink(filepath, ...args)
      if (!back && filepath === `${dir}/D`) {
        back = true
        nodefs.writeFileSync(`${dir}/D`, 'mine\n')
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(back).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'D', reason: 'modified' })
    expect(await fs.read(`${dir}/D`, 'utf8')).toBe('mine\n')
  })

  it('stops, losing nothing, when a staged file it replaces is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-late-edit-overwrite',
      { 't.txt': 't\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge changed t.txt and u.txt, staged.
        await fs.write(`${dir}/t.txt`, 'theirs\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['t.txt', 'u.txt'] })
      }
    )
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/t.txt`, 'late edit\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 't.txt', reason: 'modified' })
    expect(await fs.read(`${dir}/t.txt`, 'utf8')).toBe('late edit\n')
  })

  it('stops, losing nothing, when an ignored file in a folder it replaces is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-ignored-edited',
      { '.gitignore': '/x/note\n', x: 'x\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/y and changed u.txt; x/note is ignored.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['x/y', 'u.txt'] })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/x/note`, 'a longer late edit\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/note', reason: 'modified' })
    expect(await fs.read(`${dir}/x/note`, 'utf8')).toBe('a longer late edit\n')
  })

  it('stops, losing nothing, when a folder becomes a repository after the checks before a file is deleted in it', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-repo-made-for-delete',
      { 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted u.txt and added a/f, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'u.txt' })
        await fs.rm(`${dir}/u.txt`)
        await fs.write(`${dir}/a/f`, 'f\n')
        await git.add({ fs, dir, gitdir, filepath: 'a/f' })
      }
    )
    await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/a/.git`, 'gitdir: elsewhere\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'a/f', reason: 'nested' })
    expect(await fs.read(`${dir}/a/f`, 'utf8')).toBe('f\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['a/f'])
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  // A repository with a .git, and a bare one (HEAD, objects and refs).
  const repositories = {
    'a repository': folder =>
      nodefs.writeFileSync(`${folder}/.git`, 'gitdir: elsewhere\n'),
    'a bare repository': folder => {
      nodefs.writeFileSync(`${folder}/HEAD`, 'ref: refs/heads/main\n')
      nodefs.mkdirSync(`${folder}/objects`)
      nodefs.mkdirSync(`${folder}/refs`)
    },
  }
  for (const [kind, makeRepository] of Object.entries(repositories)) {
    it(`stops, losing nothing, when a folder becomes ${kind} after the checks before a submodule is restored in it`, async () => {
      await lateRepository(kind, makeRepository)
    })
  }
  async function lateRepository(kind, makeRepository) {
    const { fs, dir, gitdir, head } = await makeFixture(
      `test-abortMerge-edge-repo-made-for-gitlink-${kind.split(' ').length}`
    ).then(async ({ fs, dir, gitdir }) => {
      await git.init({ fs, dir, gitdir })
      // HEAD has the submodule a/sub and u.txt; the merge deleted a/sub
      // and changed u.txt.
      const blob = text =>
        git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
      const u = await blob('u\n')
      const head = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'base',
        author,
        tree: await git.writeTree({
          fs,
          gitdir,
          tree: [
            {
              mode: '040000',
              path: 'a',
              oid: await git.writeTree({
                fs,
                gitdir,
                tree: [
                  {
                    mode: '160000',
                    path: 'sub',
                    oid: '1'.repeat(40),
                    type: 'commit',
                  },
                ],
              }),
              type: 'tree',
            },
            { mode: '100644', path: 'u.txt', oid: u, type: 'blob' },
          ],
        }),
      })
      await fs.write(`${dir}/u.txt`, 'theirs\n')
      await git.add({ fs, dir, gitdir, filepath: 'u.txt' })
      await fs.mkdir(`${dir}/a`)
      await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
      return { fs, dir, gitdir, head }
    })
    // After the checks, another program makes a a repository.
    const changed = await afterChecks(fs, gitdir, head, () =>
      makeRepository(`${dir}/a`)
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'a/sub', reason: 'nested' })
    expect(await fs.exists(`${dir}/a/sub`)).toBe(false)
  }

  it('stops, losing nothing, when an ignored file in a folder it replaces gets an edit its stats do not show', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-ignored-edited-same-size',
      { '.gitignore': '/x/note\n', x: 'x\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/y and changed u.txt; x/note is ignored.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: ['x/y', 'u.txt'] })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )
    frozenTimes(fs)
    // The same size, in the same tick of the clock.
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/x/note`, 'EDIT\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/note', reason: 'modified' })
    expect(await fs.read(`${dir}/x/note`, 'utf8')).toBe('EDIT\n')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when an ignored file in a folder it replaces is edited while it removes the folder', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-ignored-edited-while-removing',
      { '.gitignore': '/x/note\n', x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced x with x/y, staged; the ignored x/note keeps x.
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: 'x/y' })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )
    frozenTimes(fs)
    // Once the blobs are read, the second listing of x is the one that
    // removes it, after the last check of the whole folder: right after it,
    // another writer edits x/note (the same size, in the same tick).
    const { oid } = await git.readBlob({ fs, gitdir, oid: head, filepath: 'x' })
    const object = `${oid.slice(0, 2)}/${oid.slice(2)}`
    const readFile = fs._readFile
    const readdir = fs._readdir
    let armed = false
    let listings = 0
    let edited = false
    fs._readFile = async (filepath, ...args) => {
      if (filepath.endsWith(object)) armed = true
      return readFile(filepath, ...args)
    }
    fs._readdir = async (filepath, ...args) => {
      const names = await readdir(filepath, ...args)
      if (armed && filepath === `${dir}/x` && ++listings === 2) {
        edited = true
        nodefs.writeFileSync(`${dir}/x/note`, 'EDIT\n')
      }
      return names
    }

    const error = await abort({ fs, dir, gitdir })

    expect(edited).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'x/note', reason: 'modified' })
    expect(await fs.read(`${dir}/x/note`, 'utf8')).toBe('EDIT\n')
  })

  for (const [kind, makeRepository] of Object.entries(repositories)) {
    it(`does not delete a staged file in a folder that becomes ${kind} after the checks`, async () => {
      const { fs, dir, gitdir, head } = await mergeRepo(
        `test-abortMerge-edge-repo-made-for-delete-${kind.split(' ').length}`,
        { 'u.txt': 'u\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge added a/n.txt and changed u.txt, both staged.
          await fs.write(`${dir}/a/n.txt`, 'n\n')
          await fs.write(`${dir}/u.txt`, 'theirs\n')
          await git.add({ fs, dir, gitdir, filepath: ['a/n.txt', 'u.txt'] })
        }
      )
      const changed = await afterChecks(fs, gitdir, head, () =>
        makeRepository(`${dir}/a`)
      )

      await abort({ fs, dir, gitdir })

      expect(changed()).toBe(true)
      // Nothing inside a repository is deleted.
      expect(await fs.read(`${dir}/a/n.txt`, 'utf8')).toBe('n\n')
    })
  }

  // HEAD holds r, a repository kept as files (HEAD, objects, refs), and
  // r/z; the merge deleted `gone`, staged.
  const layout = {
    'r/HEAD': 'ref: refs/heads/main\n',
    'r/objects/a': 'a\n',
    'r/refs/a': 'a\n',
    'r/z': 'z\n',
  }
  const restoredLayouts = {
    'all of it, into an empty folder': {
      gone: Object.keys(layout),
      keep: true,
    },
    'all of it, with its folder': { gone: Object.keys(layout) },
    'its objects and refs': { gone: ['r/objects/a', 'r/refs/a', 'r/z'] },
  }
  for (const [what, { gone, keep }] of Object.entries(restoredLayouts)) {
    it(`restores a folder of HEAD that holds the files of a git folder: ${what}`, async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        `test-abortMerge-edge-restores-git-layout-${gone.length}-${!!keep}`,
        layout,
        async ({ fs, dir, gitdir }) => {
          for (const filepath of gone) {
            await git.remove({ fs, dir, gitdir, filepath })
            await fs.rm(`${dir}/${filepath}`)
          }
          for (const folder of ['r/objects', 'r/refs']) {
            nodefs.rmSync(`${dir}/${folder}`, { recursive: true })
          }
          if (gone.includes('r/HEAD')) {
            nodefs.rmSync(`${dir}/r`, { recursive: true, force: true })
            if (keep) nodefs.mkdirSync(`${dir}/r`)
          }
        }
      )

      expect(await abort({ fs, dir, gitdir })).toBe(null)

      for (const [filepath, content] of Object.entries(layout)) {
        expect(await fs.read(`${dir}/${filepath}`, 'utf8')).toBe(content)
      }
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual(
        Object.keys(layout)
      )
      expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(false)
    })
  }

  it('removes an ignored file in a folder it replaces, where the stats of files never change', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-ignored-frozen-times',
      { '.gitignore': '/x/note\n', x: 'x\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'x' })
        await fs.rm(`${dir}/x`)
        await fs.write(`${dir}/x/y`, 'y\n')
        await git.add({ fs, dir, gitdir, filepath: 'x/y' })
        await fs.write(`${dir}/x/note`, 'note\n')
      }
    )
    frozenTimes(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/x`, 'utf8')).toBe('x\n')
  })

  // n.txt is in HEAD; the merge deleted it, and an ignored file took its
  // place.
  const ignoredInPlace = name =>
    mergeRepo(
      name,
      { '.gitignore': '/n.txt\n', 'n.txt': 'n\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'n.txt' })
        await fs.write(`${dir}/n.txt`, 'mine\n')
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'u.txt' })
      }
    )

  it('replaces an ignored file in the place of a file of HEAD, as git does', async () => {
    const { fs, dir, gitdir } = await ignoredInPlace(
      'test-abortMerge-edge-ignored-in-place'
    )
    frozenTimes(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/n.txt`, 'utf8')).toBe('n\n')
    expect(await fs.read(`${dir}/u.txt`, 'utf8')).toBe('u\n')
  })

  it('stops, losing nothing, when an ignored file in the place of a file of HEAD is edited after the checks', async () => {
    const { fs, dir, gitdir, head } = await ignoredInPlace(
      'test-abortMerge-edge-ignored-in-place-edited'
    )
    frozenTimes(fs)
    // The same size, in the same tick of the clock.
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/n.txt`, 'EDIT\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'n.txt', reason: 'modified' })
    expect(await fs.read(`${dir}/n.txt`, 'utf8')).toBe('EDIT\n')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when a staged file in the place of a submodule is edited after the checks', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-abortMerge-edge-gitlink-over-edited-file'
    )
    await git.init({ fs, dir, gitdir })
    // HEAD has the submodule sub and u.txt; the merge replaced sub with a
    // file and changed u.txt, both staged.
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const head = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      tree: await git.writeTree({
        fs,
        gitdir,
        tree: [
          { mode: '160000', path: 'sub', oid: '1'.repeat(40), type: 'commit' },
          {
            mode: '100644',
            path: 'u.txt',
            oid: await blob('u\n'),
            type: 'blob',
          },
        ],
      }),
    })
    await fs.write(`${dir}/sub`, 'file\n')
    await fs.write(`${dir}/u.txt`, 'theirs\n')
    await git.add({ fs, dir, gitdir, filepath: ['sub', 'u.txt'] })
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    const changed = await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/sub`, 'late edit\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'sub', reason: 'modified' })
    expect(await fs.read(`${dir}/sub`, 'utf8')).toBe('late edit\n')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when a file is back where it deleted, under another case, the file in the place of a file of HEAD', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-destination-back-alias',
      { 'foo.txt': 'foo\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge renamed foo.txt to FOO.txt, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'foo.txt' })
        await fs.rm(`${dir}/foo.txt`)
        await fs.write(`${dir}/FOO.txt`, 'FOO\n')
        await git.add({ fs, dir, gitdir, filepath: 'FOO.txt' })
      }
    )
    caseInsensitive(fs)
    // Once the deletions remove FOO.txt, another writer makes foo.txt.
    const unlink = fs._unlink
    let back = false
    fs._unlink = async (filepath, ...args) => {
      const result = await unlink(filepath, ...args)
      if (!back && /[/\\]FOO\.txt$/.test(filepath)) {
        back = true
        nodefs.writeFileSync(`${dir}/foo.txt`, 'mine\n')
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(back).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'foo.txt', reason: 'untracked' })
    expect(nodefs.readFileSync(`${dir}/foo.txt`, 'utf8')).toBe('mine\n')
  })

  // Leaves `filepath` conflicted: ours and theirs, and the base if `base`.
  async function conflictAt({ fs, gitdir }, filepath, base) {
    const blob = text => git.writeBlob({ fs, gitdir, blob: Buffer.from(text) })
    const stages = [base && (await blob(base)), await blob('ours\n')]
    stages.push(await blob('theirs\n'))
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      index.delete({ filepath })
      stages.forEach((oid, at) => {
        if (oid) index.insert({ filepath, oid, stage: at + 1 })
      })
    })
  }

  // git makes the same checks, then: "warning: unable to unlink 'n'", and
  // it leaves the folder.
  const foldersInPlace = {
    'an empty folder': [],
    'a folder that holds only an ignored file': ['n/x.log'],
    'a folder that holds only ignored files, in folders': [
      'n/a/x.log',
      'n/b/c/y.log',
    ],
  }
  for (const [what, held] of Object.entries(foldersInPlace)) {
    it(`removes ${what} in the place of a conflicted path that HEAD does not have`, async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        `test-abortMerge-edge-conflict-gone-folder-${held.length}`,
        { '.gitignore': '*.log\n', 'u.txt': 'u\n' },
        async ({ fs, dir, gitdir }) => {
          // The merge left n conflicted (both added it); then the user put
          // a folder there.
          await conflictAt({ fs, gitdir }, 'n')
          await fs.mkdir(`${dir}/n`)
          for (const filepath of held) {
            await fs.write(`${dir}/${filepath}`, 'log\n')
          }
        }
      )

      expect(await abort({ fs, dir, gitdir })).toBe(null)

      expect(await fs.exists(`${dir}/n`)).toBe(false)
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
        '.gitignore',
        'u.txt',
      ])
      expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(false)
    })
  }

  it('keeps a folder of HEAD in the place of a conflicted path that HEAD does not have, with the ignored file in it', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-conflict-gone-folder-of-head',
      { '.gitignore': '*.log\n', 'n/k': 'k\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted n/k, staged, and left n conflicted (both added
        // it); then the user put a folder there.
        await git.remove({ fs, dir, gitdir, filepath: 'n/k' })
        await fs.rm(`${dir}/n/k`)
        await conflictAt({ fs, gitdir }, 'n')
        await fs.write(`${dir}/n/x.log`, 'log\n')
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/n/k`, 'utf8')).toBe('k\n')
    expect(await fs.read(`${dir}/n/x.log`, 'utf8')).toBe('log\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
      '.gitignore',
      'n/k',
    ])
  })

  it('keeps a folder of HEAD in the place of a conflicted path named in another case, with the ignored file in it', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-conflict-gone-folder-of-head-case',
      { '.gitignore': '*.log\n', 'N/k': 'k\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted N/k, staged, and left n conflicted (both added
        // it); then the user put a folder there.
        await git.remove({ fs, dir, gitdir, filepath: 'N/k' })
        await fs.rm(`${dir}/N/k`)
        await fs.rmdir(`${dir}/N`)
        await conflictAt({ fs, gitdir }, 'n')
        await fs.write(`${dir}/n/x.log`, 'log\n')
      }
    )
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(nodefs.readdirSync(`${dir}/n`).sort()).toEqual(['k', 'x.log'])
    expect(await fs.read(`${dir}/n/x.log`, 'utf8')).toBe('log\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
      '.gitignore',
      'N/k',
    ])
  })

  it('keeps a folder of HEAD in the place of a conflicted path without listing the folder above it', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-conflict-gone-folder-of-head-unlistable',
      { 'n/k': 'k\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'n/k' })
        await fs.rm(`${dir}/n/k`)
        await conflictAt({ fs, gitdir }, 'n')
      }
    )
    const readdir = fs._readdir
    fs._readdir = async (p, ...args) => {
      if (p === dir) throw fail('EACCES', p)
      return readdir(p, ...args)
    }

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/n/k`, 'utf8')).toBe('k\n')
  })

  it('stops, losing nothing, when a file appears after the checks in a folder in the place of a conflicted path that HEAD does not have', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-conflict-gone-folder-late',
      { '.gitignore': '*.log\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'u.txt' })
        await fs.rm(`${dir}/u.txt`)
        await conflictAt({ fs, gitdir }, 'n')
        await fs.write(`${dir}/n/x.log`, 'log\n')
      }
    )
    await afterChecks(fs, gitdir, head, () =>
      nodefs.writeFileSync(`${dir}/n/late`, 'late\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'n/late', reason: 'untracked' })
    expect(await fs.read(`${dir}/n/late`, 'utf8')).toBe('late\n')
    expect(await fs.read(`${dir}/n/x.log`, 'utf8')).toBe('log\n')
  })

  // git: "Untracked working tree file 'Notes.txt' would be overwritten by
  // merge."
  it('refuses a file of HEAD where the disk has, under another case of its name, the file of a conflicted path it deletes, as git does', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-conflict-gone-other-case',
      { 'Notes.txt': 'head\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted Notes.txt, staged, and left notes.txt
        // conflicted (both added it).
        await git.remove({ fs, dir, gitdir, filepath: 'Notes.txt' })
        await fs.rm(`${dir}/Notes.txt`)
        await conflictAt({ fs, gitdir }, 'notes.txt')
        await fs.write(`${dir}/notes.txt`, 'mark\n')
      }
    )
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'Notes.txt', reason: 'untracked' })
    expect(await fs.read(`${dir}/notes.txt`, 'utf8')).toBe('mark\n')
  })

  // git: "Untracked working tree file 'D' would be overwritten by merge."
  // (It replaces the file when the conflicted path is named d, like the
  // folder: "restores a folder whose place a conflicted file took".)
  it('refuses a folder of HEAD where the disk has, under another case of its name, the file of a conflicted path it deletes, as git does', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-conflict-gone-other-case-folder',
      { 'D/f': 'head\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted D/f, staged, and left d conflicted (both
        // added it).
        await git.remove({ fs, dir, gitdir, filepath: 'D/f' })
        await fs.rm(`${dir}/D/f`)
        await fs.rmdir(`${dir}/D`)
        await conflictAt({ fs, gitdir }, 'd')
        await fs.write(`${dir}/d`, 'mark\n')
      }
    )
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'D', reason: 'untracked' })
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mark\n')
  })

  // git restores these: a folder with HEAD, objects and refs is a
  // repository to it only through a .git.
  it('restores a file the merge changed in a folder of HEAD that holds the files of a git folder', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-git-layout-changed',
      layout,
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/r/z`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'r/z' })
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z\n')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(false)
  })

  it('resets a conflicted file in a folder of HEAD that holds the files of a git folder', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-git-layout-conflict',
      layout,
      async ({ fs, dir, gitdir }) => {
        await conflictAt({ fs, gitdir }, 'r/z', 'z\n')
        await fs.write(`${dir}/r/z`, '<<<<<<<\n')
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual(
      Object.keys(layout)
    )
  })

  it('restores a folder kept as files whose tree has HEAD under two cases', async () => {
    const files = { ...layout, 'r/head': 'ref: refs/heads/other\n' }
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-git-layout-two-heads',
      files,
      async ({ fs, dir, gitdir }) => {
        // The merge deleted the folder, staged.
        for (const filepath of Object.keys(files)) {
          await git.remove({ fs, dir, gitdir, filepath })
        }
        nodefs.rmSync(`${dir}/r`, { recursive: true, force: true })
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z\n')
    expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(false)
  })

  it('restores a file that sorts before HEAD in a folder of HEAD that holds the files of a git folder', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-git-layout-before-head',
      { ...layout, 'r/A': 'a\n' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/r/A`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'r/A' })
      }
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/A`, 'utf8')).toBe('a\n')
  })

  // On a case-sensitive disk r/head and r/HEAD are two files: the HEAD of
  // the repository made in r is not tracked, whatever it holds. Where the
  // disk folds case they are one file, and r is a repository kept as files.
  it('takes a HEAD as tracked under another case of its name only where that is the same file on disk', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-git-layout-other-head',
      { 'r/head': 'ref: refs/heads/main\n', 'r/z': 'z\n' },
      async ({ fs, dir, gitdir }) => {
        await fs.write(`${dir}/r/z`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'r/z' })
      }
    )
    const folds = nodefs.existsSync(`${dir}/r/HEAD`)
    // Someone made r a repository, with the same HEAD content.
    repositories['a bare repository'](`${dir}/r`)

    const error = await abort({ fs, dir, gitdir })

    if (folds) {
      expect(error).toBe(null)
      expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z\n')
    } else {
      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual({ filepath: 'r/z', reason: 'nested' })
      expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('theirs\n')
    }
  })

  it('refuses a path in the git folder of the repository named in another case, also when the index has its HEAD', async () => {
    const { fs, dir } = await makeFixture('test-abortMerge-edge-gitdir-alias')
    const gitdir = `${dir}/meta`
    await git.init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a\n')
    await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
    const head = await git.commit({ fs, dir, gitdir, message: 'base', author })
    // The index also has META/HEAD and META/config, as they are on disk:
    // the git folder under another case of its name. HEAD has neither.
    for (const name of ['HEAD', 'config']) {
      const blob = await fs.read(`${gitdir}/${name}`)
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: `META/${name}`,
        oid: await git.writeBlob({ fs, gitdir, blob }),
        add: true,
      })
    }
    await fs.write(`${gitdir}/MERGE_HEAD`, `${head}\n`)
    caseInsensitive(fs)

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('nested')
    expect(await fs.exists(`${gitdir}/config`)).toBe(true)
    expect(await fs.exists(`${gitdir}/HEAD`)).toBe(true)
  })

  it('stops, losing nothing, when a HEAD it restored is replaced and its folder made a repository before it restores the next file', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-restored-head-replaced',
      { 'r/HEAD': 'some text\n', 'r/z': 'z\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted both, staged.
        for (const filepath of ['r/HEAD', 'r/z']) {
          await git.remove({ fs, dir, gitdir, filepath })
        }
        nodefs.rmSync(`${dir}/r`, { recursive: true })
      }
    )
    // Once r/HEAD is restored, another program makes r a repository.
    const writeFile = fs._writeFile
    let made = false
    fs._writeFile = async (filepath, ...args) => {
      const result = await writeFile(filepath, ...args)
      if (!made && filepath === `${dir}/r/HEAD`) {
        made = true
        repositories['a bare repository'](`${dir}/r`)
      }
      return result
    }

    const error = await abort({ fs, dir, gitdir })

    expect(made).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r/z', reason: 'nested' })
    expect(await fs.exists(`${dir}/r/z`)).toBe(false)
  })

  // The folder r holds a HEAD of the user; nothing else is on disk.
  const userHead = dir => {
    nodefs.mkdirSync(`${dir}/r`)
    nodefs.writeFileSync(`${dir}/r/HEAD`, 'ref: refs/heads/main\n')
  }

  it('restores a file next to a HEAD of the user where the objects it restores are a submodule outside the sparse checkout', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-plan-sparse-gitlink',
      { r: { objects: null, z: 'z' } },
      false
    )
    userHead(dir)
    nodefs.mkdirSync(`${dir}/r/refs`)
    // The merge staged another commit for the submodule, which is outside
    // the sparse checkout and not on disk.
    const stats = {
      ctimeSeconds: 0,
      ctimeNanoseconds: 0,
      mtimeSeconds: 0,
      mtimeNanoseconds: 0,
      dev: 0,
      ino: 0,
      mode: 0o160000,
      uid: 0,
      gid: 0,
      size: 0,
    }
    await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
      index.insert({ filepath: 'r/objects', oid: '2'.repeat(40), stats })
      index.entriesMap.get('r/objects').flags.skipWorktree = true
      index._dirty = true
    })

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z')
    expect(await fs.exists(`${dir}/r/objects`)).toBe(false)
  })

  // git restores these. The folder only looks like a repository once the
  // abort itself has written the files of HEAD in it.
  const completedLayouts = {
    'files in its objects and refs': {
      r: { objects: { a: 'a' }, refs: { a: 'a' }, z: 'z' },
    },
    'files in its Objects and Refs': {
      r: { Objects: { a: 'a' }, Refs: { a: 'a' }, z: 'z' },
    },
    'submodules named objects, refs and sub': {
      r: { objects: null, refs: null, sub: null, z: 'z' },
    },
    'symlinks named objects and refs': {
      r: { objects: ['x'], refs: ['x'], z: 'z' },
    },
  }
  for (const [what, files] of Object.entries(completedLayouts)) {
    for (const links of [true, false]) {
      it(`restores ${what} next to a HEAD of the user, and the files after them, as git does${
        links ? '' : ', on a disk with no symlinks'
      }`, async () => {
        const { fs, dir, gitdir } = await goneRepo(
          `test-abortMerge-edge-completed-${what.length}-${links}`,
          files,
          false
        )
        userHead(dir)
        if (!links) {
          fs._readlink = fs._symlink = async p => {
            throw fail('ENOSYS', p)
          }
        }

        expect(await abort({ fs, dir, gitdir })).toBe(null)

        expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z')
        expect(await fs.read(`${dir}/r/HEAD`, 'utf8')).toBe(
          'ref: refs/heads/main\n'
        )
        expect(nodefs.readdirSync(`${dir}/r`).length).toBe(
          Object.keys(files.r).length + 1
        )
        expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(false)
      })
    }
  }

  it('refuses a folder that a file of HEAD replaces when someone gives it objects and refs before the checks reach it', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-completed-before-checks',
      { r: 'file\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge replaced the file r with a folder holding r/x, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'r' })
        await fs.rm(`${dir}/r`)
        await fs.write(`${dir}/r/x`, 'x\n')
        await git.add({ fs, dir, gitdir, filepath: 'r/x' })
      }
    )
    nodefs.writeFileSync(`${dir}/r/HEAD`, 'ref: refs/heads/main\n')
    // Once the abort has looked at r/x (the last path it plans).
    const lstat = fs._lstat
    let made = false
    fs._lstat = async (p, ...args) => {
      const st = await lstat(p, ...args)
      if (!made && p === `${dir}/r/x`) {
        made = true
        nodefs.mkdirSync(`${dir}/r/objects`)
        nodefs.mkdirSync(`${dir}/r/refs`)
      }
      return st
    }

    const error = await abort({ fs, dir, gitdir })

    expect(made).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r', reason: 'nested' })
    expect(await fs.read(`${dir}/r/x`, 'utf8')).toBe('x\n')
  })

  // The merge replaced the file r with a folder holding the files of a git
  // folder, staged: `tracked`. `extra`: what else is in it, ignored.
  async function shapedFolder(name, extra) {
    const repo = await mergeRepo(
      name,
      { '.gitignore': 'r/objects/\nr/refs/\n', r: 'file\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'r' })
        await fs.rm(`${dir}/r`)
        for (const [filepath, text] of Object.entries(layout)) {
          await fs.write(`${dir}/${filepath}`, text)
          await git.add({ fs, dir, gitdir, filepath, force: true })
        }
      }
    )
    for (const filepath of extra) {
      await repo.fs.write(`${repo.dir}/${filepath}`, 'data\n')
    }
    return repo
  }

  it('replaces a folder that holds only the staged files of a git folder with the file of HEAD', async () => {
    const { fs, dir, gitdir } = await shapedFolder(
      'test-abortMerge-edge-shaped-folder-tracked',
      []
    )

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r`, 'utf8')).toBe('file\n')
  })

  it('refuses to remove ignored files from a folder that holds the files of a git folder: they may be the data of a repository', async () => {
    const { fs, dir, gitdir } = await shapedFolder(
      'test-abortMerge-edge-shaped-folder-ignored',
      ['r/objects/pack', 'r/refs/heads/main']
    )

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r/objects/pack', reason: 'nested' })
    expect(await fs.read(`${dir}/r/objects/pack`, 'utf8')).toBe('data\n')
    expect(await fs.read(`${dir}/r/refs/heads/main`, 'utf8')).toBe('data\n')
    expect(await fs.read(`${dir}/r/HEAD`, 'utf8')).toBe(layout['r/HEAD'])
  })

  it('refuses to overwrite an ignored file in a folder that holds the files of a git folder: it may be the data of a repository', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-shaped-folder-ignored-in-place',
      {
        '.gitignore': 'r/refs/heads/\n',
        ...layout,
        'r/refs/heads/main': 'tracked\n',
      },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted r/refs/heads/main, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'r/refs/heads/main' })
        await fs.rm(`${dir}/r/refs/heads/main`)
      }
    )
    // A repository made in r wrote its own branch there.
    await fs.write(`${dir}/r/refs/heads/main`, 'data\n')

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({
      filepath: 'r/refs/heads/main',
      reason: 'nested',
    })
    expect(await fs.read(`${dir}/r/refs/heads/main`, 'utf8')).toBe('data\n')
  })

  it('replaces an ignored file in a folder that holds the files of a git folder when it is the file of a path it deletes, under another case', async () => {
    const { fs, dir, gitdir } = await mergeRepo(
      'test-abortMerge-edge-shaped-folder-ignored-alias',
      {
        '.gitignore': 'r/refs/heads/\n',
        ...layout,
        'r/refs/heads/Main': 'tracked\n',
      },
      async ({ fs, dir, gitdir }) => {
        // The merge renamed r/refs/heads/Main to main, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'r/refs/heads/Main' })
        await fs.rm(`${dir}/r/refs/heads/Main`)
        await fs.write(`${dir}/r/refs/heads/main`, 'renamed\n')
        await git.add({
          fs,
          dir,
          gitdir,
          filepath: 'r/refs/heads/main',
          force: true,
        })
      }
    )
    caseInsensitive(fs)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(nodefs.readdirSync(`${dir}/r/refs/heads`)).toEqual(['Main'])
    expect(await fs.read(`${dir}/r/refs/heads/Main`, 'utf8')).toBe('tracked\n')
  })

  // w is the git folder of a linked worktree (`git worktree add`): a HEAD
  // and a commondir, which names the folder with the objects and refs.
  // Having a commondir is enough: it is never read, nor followed.
  const commonDirs = {
    'a relative path': dir =>
      nodefs.writeFileSync(`${dir}/w/commondir`, '../shared\n'),
    'an absolute path': dir =>
      nodefs.writeFileSync(`${dir}/w/commondir`, `${dir}/shared\r\n`),
    'a path with a backslash that ends in a space': dir =>
      nodefs.writeFileSync(`${dir}/w/commondir`, '../sh\\ared \n'),
    'the name of a folder that is not there': dir =>
      nodefs.writeFileSync(`${dir}/w/commondir`, '../nowhere\n'),
  }
  const commonDirLinks = {
    'a symlink to a file': dir => {
      nodefs.writeFileSync(`${dir}/w/pointer`, '../shared\n')
      nodefs.symlinkSync('pointer', `${dir}/w/commondir`)
    },
    'a symlink to itself': dir =>
      nodefs.symlinkSync('commondir', `${dir}/w/commondir`),
  }
  const linkedWorktrees = [
    ...Object.entries(commonDirs).map(([how, make]) => ({
      run: it,
      how,
      make,
    })),
    ...Object.entries(commonDirLinks).map(([how, make]) => ({
      run: itSymlink,
      how,
      make,
    })),
  ]
  for (const { run, how, make } of linkedWorktrees) {
    run(
      `refuses to overwrite an ignored file in the git folder of a linked worktree, whose commondir is ${how}`,
      async () => {
        const { fs, dir, gitdir } = await linkedWorktree(how, make)

        const error = await abort({ fs, dir, gitdir })

        expect(error.code).toBe(git.Errors.IndexResetError.code)
        expect(error.data).toEqual({
          filepath: 'w/ORIG_HEAD',
          reason: 'nested',
        })
        expect(await fs.read(`${dir}/w/ORIG_HEAD`, 'utf8')).toBe('data\n')
      }
    )
  }

  // HEAD has w/ORIG_HEAD, which the merge deleted, staged. Then someone
  // made w the git folder of a linked worktree, with its own ORIG_HEAD
  // (ignored).
  async function linkedWorktree(name, makeCommondir) {
    const repo = await mergeRepo(
      `test-abortMerge-edge-linked-worktree-${name.split(' ').join('-')}`,
      { '.gitignore': 'w/ORIG_HEAD\nw/pointer\n', 'w/ORIG_HEAD': 'tracked\n' },
      async ({ fs, dir, gitdir }) => {
        await git.remove({ fs, dir, gitdir, filepath: 'w/ORIG_HEAD' })
        await fs.rm(`${dir}/w/ORIG_HEAD`)
      }
    )
    const { dir } = repo
    nodefs.mkdirSync(`${dir}/w`, { recursive: true })
    nodefs.writeFileSync(`${dir}/w/HEAD`, 'ref: refs/heads/side\n')
    makeCommondir(dir)
    nodefs.writeFileSync(`${dir}/w/ORIG_HEAD`, 'data\n')
    return repo
  }

  itSymlink(
    'restores a file in a git folder kept as files next to a commondir that is a symlink to itself',
    async () => {
      const { fs, dir, gitdir } = await mergeRepo(
        'test-abortMerge-edge-kept-folder-commondir-loop',
        layout,
        async ({ fs, dir, gitdir }) => {
          // The merge changed r/z, staged.
          await fs.write(`${dir}/r/z`, 'changed\n')
          await git.add({ fs, dir, gitdir, filepath: 'r/z' })
        }
      )
      nodefs.symlinkSync('commondir', `${dir}/r/commondir`)

      expect(await abort({ fs, dir, gitdir })).toBe(null)

      expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe(layout['r/z'])
      expect(nodefs.readlinkSync(`${dir}/r/commondir`)).toBe('commondir')
    }
  )

  // git restores it too: the folder is the user's, the files are HEAD's.
  it('restores a commondir next to a HEAD of the user, and the file after it', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-completed-by-commondir',
      { r: { commondir: '../shared\n', z: 'z' } },
      false
    )
    userHead(dir)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/commondir`, 'utf8')).toBe('../shared\n')
    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z')
    expect(await fs.read(`${dir}/r/HEAD`, 'utf8')).toBe(
      'ref: refs/heads/main\n'
    )
  })

  it('restores a folder named commondir next to a HEAD of the user, and the file after it: not a git folder', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-commondir-folder',
      { r: { commondir: { a: 'a' }, z: 'z' } },
      false
    )
    userHead(dir)

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/commondir/a`, 'utf8')).toBe('a')
    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z')
  })

  it('stops, losing nothing, when someone replaces the commondir it restored next to a HEAD of the user', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-completed-commondir-replaced',
      { r: { commondir: '../shared\n', z: 'z' } },
      false
    )
    userHead(dir)
    const replaced = afterWrite(fs, `${dir}/r/commondir`, () =>
      nodefs.writeFileSync(`${dir}/r/commondir`, '../elsewhere\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(replaced()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r/z', reason: 'nested' })
    expect(await fs.exists(`${dir}/r/z`)).toBe(false)
    expect(await fs.read(`${dir}/r/commondir`, 'utf8')).toBe('../elsewhere\n')
  })

  it('refuses, before it writes anything, to restore a file next to a HEAD and a commondir of the user', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-commondir-of-user',
      { a: 'a', r: { z: 'z' } },
      false
    )
    userHead(dir)
    nodefs.writeFileSync(`${dir}/r/commondir`, '../shared\n')

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r/z', reason: 'nested' })
    expect(await fs.exists(`${dir}/a`)).toBe(false)
  })

  it('stops, losing nothing, when someone else gives a folder with a HEAD of the user its objects and refs after the checks', async () => {
    const { fs, dir, gitdir, head } = await mergeRepo(
      'test-abortMerge-edge-completed-by-other',
      { 'r/z': 'z\n', 'u.txt': 'u\n' },
      async ({ fs, dir, gitdir }) => {
        // The merge deleted r/z and changed u.txt, staged.
        await git.remove({ fs, dir, gitdir, filepath: 'r/z' })
        nodefs.rmSync(`${dir}/r`, { recursive: true })
        await fs.write(`${dir}/u.txt`, 'theirs\n')
        await git.add({ fs, dir, gitdir, filepath: 'u.txt' })
      }
    )
    userHead(dir)
    const made = await afterChecks(fs, gitdir, head, () => {
      nodefs.mkdirSync(`${dir}/r/objects`)
      nodefs.mkdirSync(`${dir}/r/refs`)
    })

    const error = await abort({ fs, dir, gitdir })

    expect(made()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r/z', reason: 'nested' })
    expect(await fs.exists(`${dir}/r/z`)).toBe(false)
  })

  it('stops, losing nothing, when the HEAD of the user changes while the abort restores the objects and refs next to it', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-completed-head-changed',
      { r: { objects: { a: 'a' }, refs: { a: 'a' }, z: 'z' } },
      false
    )
    userHead(dir)
    const changed = afterWrite(fs, `${dir}/r/objects/a`, () =>
      nodefs.writeFileSync(`${dir}/r/HEAD`, 'ref: refs/heads/other\n')
    )

    const error = await abort({ fs, dir, gitdir })

    expect(changed()).toBe(true)
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 'r/z', reason: 'nested' })
    expect(await fs.exists(`${dir}/r/z`)).toBe(false)
  })

  it('restores a file next to a HEAD of the user in a folder that cannot be listed', async () => {
    const { fs, dir, gitdir } = await goneRepo(
      'test-abortMerge-edge-plan-unlistable',
      { r: { z: 'z' } },
      false
    )
    userHead(dir)
    const readdir = fs._readdir
    fs._readdir = async (p, ...args) => {
      if (p === `${dir}/r`) throw fail('EACCES', p)
      return readdir(p, ...args)
    }

    expect(await abort({ fs, dir, gitdir })).toBe(null)

    expect(await fs.read(`${dir}/r/z`, 'utf8')).toBe('z')
  })

  // What a conflicted path replaces or removes whatever it holds, changed
  // after the checks: `change` runs then, `expected` is the refusal.
  const lateChanges = {
    'the file in the way of the folder of a conflicted file': {
      files: { 'd/f': 'f\n', 'u.txt': 'u\n' },
      merge: async ({ fs, dir, gitdir }) => {
        await conflictAt({ fs, gitdir }, 'd/f', 'f\n')
        nodefs.rmSync(`${dir}/d`, { recursive: true })
        await fs.write(`${dir}/d`, 'mine\n')
      },
      change: dir => nodefs.writeFileSync(`${dir}/d`, 'EDIT\n'),
      expected: { filepath: 'd', reason: 'modified' },
      kept: ['d', 'EDIT\n'],
    },
    'a conflicted file it resets': {
      files: { 'c.txt': 'c\n', 'u.txt': 'u\n' },
      merge: async ({ fs, dir, gitdir }) => {
        await conflictAt({ fs, gitdir }, 'c.txt', 'c\n')
        await fs.write(`${dir}/c.txt`, 'mark\n')
      },
      change: dir => nodefs.writeFileSync(`${dir}/c.txt`, 'EDIT\n'),
      expected: { filepath: 'c.txt', reason: 'modified' },
      kept: ['c.txt', 'EDIT\n'],
    },
    'a conflicted file it deletes': {
      files: { 'u.txt': 'u\n' },
      merge: async ({ fs, dir, gitdir }) => {
        await conflictAt({ fs, gitdir }, 'aa.txt')
        await fs.write(`${dir}/aa.txt`, 'mark\n')
      },
      change: dir => nodefs.writeFileSync(`${dir}/aa.txt`, 'EDIT\n'),
      expected: { filepath: 'aa.txt', reason: 'modified' },
      kept: ['aa.txt', 'EDIT\n'],
    },
    'a conflicted file it deletes, now a folder': {
      files: { 'u.txt': 'u\n' },
      merge: async ({ fs, dir, gitdir }) => {
        await conflictAt({ fs, gitdir }, 'aa.txt')
        await fs.write(`${dir}/aa.txt`, 'mark\n')
      },
      change: dir => {
        nodefs.rmSync(`${dir}/aa.txt`)
        nodefs.mkdirSync(`${dir}/aa.txt`)
        nodefs.writeFileSync(`${dir}/aa.txt/new`, 'new\n')
      },
      expected: { filepath: 'aa.txt', reason: 'modified' },
      kept: ['aa.txt/new', 'new\n'],
    },
  }
  for (const [what, c] of Object.entries(lateChanges)) {
    it(`stops, losing nothing, when ${what} changes after the checks`, async () => {
      const { fs, dir, gitdir, head } = await mergeRepo(
        `test-abortMerge-edge-late-${what.length}`,
        c.files,
        async repo => {
          await c.merge(repo)
          // The merge also changed u.txt, staged.
          await repo.fs.write(`${repo.dir}/u.txt`, 'theirs\n')
          await git.add({ ...repo, filepath: 'u.txt' })
        }
      )
      frozenTimes(fs)
      const changed = await afterChecks(fs, gitdir, head, () => c.change(dir))

      const error = await abort({ fs, dir, gitdir })

      expect(changed()).toBe(true)
      expect(error.code).toBe(git.Errors.IndexResetError.code)
      expect(error.data).toEqual(c.expected)
      expect(await fs.read(`${dir}/${c.kept[0]}`, 'utf8')).toBe(c.kept[1])
      expect(await fs.exists(`${gitdir}/MERGE_HEAD`)).toBe(true)
    })
  }
})
