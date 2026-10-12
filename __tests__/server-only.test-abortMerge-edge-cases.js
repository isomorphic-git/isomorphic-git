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

describe('abortMerge edge cases', () => {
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
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${head}\n`)

    expect(await abort({ fs: studioWebFs(dir), dir: '/' })).toBe(null)
    expect(await r.read('a.txt')).toBe('a\nb\n')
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

    const error = await abort({ fs, dir, gitdir })

    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data.reason).toBe('untracked')
    expect(await fs.read(`${dir}/Notes.txt`, 'utf8')).toBe('mine\n')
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
        await fs.rm(`${dir}/foo`)
      }
    )
    // Only where foo and Foo are two files.
    if (await fs.exists(`${dir}/foo`)) return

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
})
