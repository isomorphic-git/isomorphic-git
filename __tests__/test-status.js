/* eslint-env node, browser, jasmine */
import * as path from 'path'

import { configureSingle, fs as zenfs, InMemory } from '@zenfs/core'
import {
  Errors,
  STAGE,
  status,
  add,
  branch,
  checkout,
  commit,
  init,
  merge,
  remove,
  setConfig,
  statusMatrix,
  updateIndex,
  walk,
  writeBlob,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

describe('status', () => {
  it.each([
    ['live', 'target.txt', 'target.txt', 'unmodified'],
    ['dangling', 'missing.txt', 'missing.txt', 'unmodified'],
    ['retargeted', 'target.txt', 'other.txt', '*modified'],
    ['new', null, 'target.txt', '*modified'],
  ])(
    'hashes %s symlink text when cached stats differ',
    async (_, original, current, expected) => {
      await configureSingle({ backend: InMemory })
      const { promises: fsp } = zenfs
      const dir = '/status-symlinks'
      await fsp.mkdir(dir)
      await init({ fs: zenfs, dir })

      const opts = { fs: zenfs, dir }
      const filepath = 'link'
      const link = dir + '/' + filepath
      await fsp.writeFile(dir + '/target.txt', 'target contents')
      await fsp.writeFile(dir + '/other.txt', 'target.txt')
      if (original === null) {
        await fsp.writeFile(link, current)
      } else {
        await fsp.symlink(original, link)
      }
      await add({ ...opts, filepath })
      await commit({
        ...opts,
        message: 'Track symlink',
        author: { name: 'Test', email: 'test@example.com' },
      })

      // Recreate the link so its stat information no longer matches the index.
      await fsp.unlink(link)
      await fsp.symlink(current, link)
      const indexPath = dir + '/.git/index'
      const before = await fsp.readFile(indexPath)
      expect(await status({ ...opts, filepath })).toBe(expected)
      if (expected === '*modified') {
        expect(await fsp.readFile(indexPath)).toEqual(before)
      }
    }
  )

  it.each([
    ['true', true, '*modified'],
    ['unset', undefined, '*modified'],
    ['false', false, 'unmodified'],
  ])(
    'compares a plain file with a tracked symlink when core.symlinks is %s',
    async (_, symlinks, expected) => {
      await configureSingle({ backend: InMemory })
      const { promises: fsp } = zenfs
      const dir = '/status-symlinks'
      await fsp.mkdir(dir)
      await init({ fs: zenfs, dir })

      const opts = { fs: zenfs, dir }
      const filepath = 'link'
      const link = dir + '/' + filepath
      await fsp.writeFile(dir + '/target.txt', 'target contents')
      await fsp.symlink('target.txt', link)
      await add({ ...opts, filepath })
      await commit({
        ...opts,
        message: 'Track symlink',
        author: { name: 'Test', email: 'test@example.com' },
      })
      await setConfig({ ...opts, path: 'core.symlinks', value: symlinks })

      // A plain file holding the link text hashes to the same blob as the link.
      await fsp.unlink(link)
      await fsp.writeFile(link, 'target.txt')
      expect(await status({ ...opts, filepath })).toBe(expected)
    }
  )

  it.each([
    ['true', true],
    ['unset', undefined],
    ['false', false],
  ])(
    'reports a staged symlink-to-file change when core.symlinks is %s',
    async (_, symlinks) => {
      await configureSingle({ backend: InMemory })
      const { promises: fsp } = zenfs
      const dir = '/status-staged-symlink'
      await fsp.mkdir(dir)
      await init({ fs: zenfs, dir })

      const opts = { fs: zenfs, dir }
      const filepath = 'link'
      const link = dir + '/' + filepath
      await fsp.symlink('target.txt', link)
      await add({ ...opts, filepath })
      await commit({
        ...opts,
        message: 'Track symlink',
        author: { name: 'Test', email: 'test@example.com' },
      })

      await setConfig({ ...opts, path: 'core.symlinks', value: true })
      await fsp.unlink(link)
      await fsp.writeFile(link, 'target.txt')
      await add({ ...opts, filepath })
      await setConfig({ ...opts, path: 'core.symlinks', value: symlinks })
      expect(await status({ ...opts, filepath })).toBe('modified')

      await fsp.writeFile(link, 'different contents')
      expect(await status({ ...opts, filepath })).toBe('*modified')
    }
  )

  it('reports a symlink that disappears before it is read as deleted', async () => {
    await configureSingle({ backend: InMemory })
    const { promises: fsp } = zenfs
    const dir = '/status-symlinks'
    await fsp.mkdir(dir)
    await init({ fs: zenfs, dir })

    const opts = { fs: zenfs, dir }
    const filepath = 'link'
    const link = dir + '/' + filepath
    await fsp.symlink('target.txt', link)
    await add({ ...opts, filepath })
    await commit({
      ...opts,
      message: 'Track symlink',
      author: { name: 'Test', email: 'test@example.com' },
    })

    // Recreate the link so its stat information no longer matches the index.
    await fsp.unlink(link)
    await fsp.symlink('target.txt', link)
    // lstat still sees the link, but it is gone by the time its text is read.
    const racing = {
      promises: new Proxy(fsp, {
        get(target, name) {
          if (name === 'readlink') {
            return async () => {
              throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
            }
          }
          const value = target[name]
          return typeof value === 'function' ? value.bind(target) : value
        },
      }),
    }
    expect(await status({ fs: racing, dir, filepath })).toBe('*deleted')
    // statusMatrix reads the link through the walker and agrees.
    expect(
      await statusMatrix({ fs: racing, dir, filepaths: [filepath] })
    ).toEqual([[filepath, 1, 0, 1]])
  })

  it('hashes symlink text with forward slashes, as add stores it', async () => {
    await configureSingle({ backend: InMemory })
    const { promises: fsp } = zenfs
    const dir = '/status-symlinks'
    await fsp.mkdir(dir)
    await init({ fs: zenfs, dir })

    const opts = { fs: zenfs, dir }
    const filepath = 'link'
    const link = dir + '/' + filepath
    const target = 'sub/target.txt'
    await fsp.symlink(target, link)
    await add({ ...opts, filepath })
    await commit({
      ...opts,
      message: 'Track symlink',
      author: { name: 'Test', email: 'test@example.com' },
    })

    // Recreate the link so its stat information no longer matches the index.
    await fsp.unlink(link)
    await fsp.symlink(target, link)
    // On Windows readlink returns nested targets with backslashes.
    const windows = {
      promises: new Proxy(fsp, {
        get(target, name) {
          if (name === 'readlink') {
            return async () => Buffer.from('sub\\target.txt')
          }
          const value = target[name]
          return typeof value === 'function' ? value.bind(target) : value
        },
      }),
    }
    expect(await status({ fs: windows, dir, filepath })).toBe('unmodified')

    await fsp.unlink(link)
    await fsp.symlink(target, link)
    expect(
      await statusMatrix({ fs: windows, dir, filepaths: [filepath] })
    ).toEqual([[filepath, 1, 1, 1]])
  })

  it.each([
    ['true', true, '*modified', [1, 2, 1]],
    ['unset', undefined, '*modified', [1, 2, 1]],
    ['false', false, 'unmodified', [1, 1, 1]],
  ])(
    'agrees with statusMatrix on a plain file in place of a symlink when core.symlinks is %s',
    async (_, symlinks, expected, row) => {
      await configureSingle({ backend: InMemory })
      const { promises: fsp } = zenfs
      const dir = '/status-symlinks'
      await fsp.mkdir(dir)
      await init({ fs: zenfs, dir })

      const opts = { fs: zenfs, dir }
      const filepath = 'link'
      const link = dir + '/' + filepath
      await fsp.symlink('target.txt', link)
      await add({ ...opts, filepath })
      await commit({
        ...opts,
        message: 'Track symlink',
        author: { name: 'Test', email: 'test@example.com' },
      })
      await setConfig({ ...opts, path: 'core.symlinks', value: symlinks })

      // A plain file holding the link text hashes to the same blob as the link.
      await fsp.unlink(link)
      await fsp.writeFile(link, 'target.txt')
      expect(await statusMatrix({ ...opts, filepaths: [filepath] })).toEqual([
        [filepath, ...row],
      ])
      expect(await status({ ...opts, filepath })).toBe(expected)
    }
  )

  it.each([
    ['true', true],
    ['unset', undefined],
    ['false', false],
  ])(
    'agrees with statusMatrix on a staged symlink-to-file change when core.symlinks is %s',
    async (_, symlinks) => {
      await configureSingle({ backend: InMemory })
      const { promises: fsp } = zenfs
      const dir = '/status-staged-symlink'
      await fsp.mkdir(dir)
      await init({ fs: zenfs, dir })

      const opts = { fs: zenfs, dir }
      const filepath = 'link'
      const link = dir + '/' + filepath
      await fsp.symlink('target.txt', link)
      await add({ ...opts, filepath })
      await commit({
        ...opts,
        message: 'Track symlink',
        author: { name: 'Test', email: 'test@example.com' },
      })

      await setConfig({ ...opts, path: 'core.symlinks', value: true })
      await fsp.unlink(link)
      await fsp.writeFile(link, 'target.txt')
      await add({ ...opts, filepath })
      await setConfig({ ...opts, path: 'core.symlinks', value: symlinks })
      expect(await statusMatrix({ ...opts, filepaths: [filepath] })).toEqual([
        [filepath, 1, 2, 2],
      ])
      expect(await status({ ...opts, filepath })).toBe('modified')
    }
  )

  it('status', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-status')
    // Test
    const a = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    const b = await status({ fs, dir, gitdir, filepath: 'b.txt' })
    const c = await status({ fs, dir, gitdir, filepath: 'c.txt' })
    const d = await status({ fs, dir, gitdir, filepath: 'd.txt' })
    const e = await status({ fs, dir, gitdir, filepath: 'e.txt' })
    expect(a).toEqual('unmodified')
    expect(b).toEqual('*modified')
    expect(c).toEqual('*deleted')
    expect(d).toEqual('*added')
    expect(e).toEqual('absent')

    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await add({ fs, dir, gitdir, filepath: 'b.txt' })
    await remove({ fs, dir, gitdir, filepath: 'c.txt' })
    await add({ fs, dir, gitdir, filepath: 'd.txt' })
    const a2 = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    const b2 = await status({ fs, dir, gitdir, filepath: 'b.txt' })
    const c2 = await status({ fs, dir, gitdir, filepath: 'c.txt' })
    const d2 = await status({ fs, dir, gitdir, filepath: 'd.txt' })
    expect(a2).toEqual('unmodified')
    expect(b2).toEqual('modified')
    expect(c2).toEqual('deleted')
    expect(d2).toEqual('added')

    // And finally the weirdo cases
    const acontent = await fs.read(path.join(dir, 'a.txt'))
    await fs.write(path.join(dir, 'a.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(path.join(dir, 'a.txt'), acontent)
    const a3 = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(a3).toEqual('*unmodified')

    await remove({ fs, dir, gitdir, filepath: 'a.txt' })
    const a4 = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(a4).toEqual('*undeleted')

    await fs.write(path.join(dir, 'e.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'e.txt' })
    await fs.rm(path.join(dir, 'e.txt'))
    const e3 = await status({ fs, dir, gitdir, filepath: 'e.txt' })
    expect(e3).toEqual('*absent')

    // Yay .gitignore!
    // NOTE: make_http_index does not include hidden files, so
    // I had to insert test-status/.gitignore and test-status/i/.gitignore
    // manually into the JSON.
    const f = await status({ fs, dir, gitdir, filepath: 'f.txt' })
    const g = await status({ fs, dir, gitdir, filepath: 'g/g.txt' })
    const h = await status({ fs, dir, gitdir, filepath: 'h/h.txt' })
    const i = await status({ fs, dir, gitdir, filepath: 'i/i.txt' })
    expect(f).toEqual('ignored')
    expect(g).toEqual('ignored')
    expect(h).toEqual('ignored')
    expect(i).toEqual('*added')
  })

  it('status in an fresh git repo with no commits', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(path.join(dir, 'a.txt'), 'Hi')
    await fs.write(path.join(dir, 'b.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'b.txt' })
    // Test
    const a = await status({ fs, dir, gitdir, filepath: 'a.txt' })
    expect(a).toEqual('*added')
    const b = await status({ fs, dir, gitdir, filepath: 'b.txt' })
    expect(b).toEqual('added')
  })

  it('does not modify .git/index when refresh is false', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-status')
    // Take an unmodified tracked file and bump its workdir mtime without
    // changing contents, so the racy stat-cache refresh would normally fire.
    const original = await fs.read(path.join(dir, 'a.txt'))
    await fs.write(path.join(dir, 'a.txt'), original)
    // Snapshot the index file
    const indexBefore = await fs.read(path.join(gitdir, 'index'))
    // Read-only status call
    const a = await status({
      fs,
      dir,
      gitdir,
      filepath: 'a.txt',
      refresh: false,
    })
    expect(a).toEqual('unmodified')
    const indexAfter = await fs.read(path.join(gitdir, 'index'))
    expect(indexAfter).toEqual(indexBefore)
  })

  it('does not undo a change staged while it hashes the file', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-status')
    const cache = {}
    // New stats with the same content, so status hashes a.txt
    const original = await fs.read(path.join(dir, 'a.txt'))
    await fs.write(path.join(dir, 'a.txt'), original)
    // While status reads a.txt, a.txt is changed and staged.
    const racingFs = Object.create(fs)
    racingFs.read = async (filepath, ...args) => {
      const content = await fs.read(filepath, ...args)
      if (filepath.replace(/\\/g, '/').endsWith('/a.txt')) {
        await fs.write(path.join(dir, 'a.txt'), 'changed')
        await add({ fs, dir, gitdir, cache, filepath: 'a.txt' })
      }
      return content
    }
    // Test
    await status({ fs: racingFs, dir, gitdir, cache, filepath: 'a.txt' })
    expect(await status({ fs, dir, gitdir, filepath: 'a.txt' })).toEqual(
      'modified'
    )
  })

  it('refreshes stats that give the times only as getters', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-status')
    // New stats with the same content, so status hashes a.txt
    const original = await fs.read(path.join(dir, 'a.txt'))
    await fs.write(path.join(dir, 'a.txt'), original)
    // lstat gives ctime and mtime as Date getters, without ctimeMs and mtimeMs
    const gettersFs = Object.create(fs)
    gettersFs.lstat = async filepath => {
      const stats = await fs.lstat(filepath)
      if (!stats) return stats
      const { ctimeMs, mtimeMs, dev, ino, mode, uid, gid, size } = stats
      const [isFile, isDirectory, isSymbolicLink] = [
        stats.isFile(),
        stats.isDirectory(),
        stats.isSymbolicLink(),
      ]
      const prototype = {
        get ctime() {
          return new Date(ctimeMs)
        },
        get mtime() {
          return new Date(mtimeMs)
        },
        isFile: () => isFile,
        isDirectory: () => isDirectory,
        isSymbolicLink: () => isSymbolicLink,
      }
      return Object.assign(Object.create(prototype), {
        dev,
        ino,
        mode,
        uid,
        gid,
        size,
      })
    }
    // Test
    expect(
      await status({ fs: gettersFs, dir, gitdir, filepath: 'a.txt' })
    ).toEqual('unmodified')
  })

  it('does not resolve a conflict', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    const author = { name: 'Test', email: 'test@example.com' }
    await init({ fs, dir, gitdir })
    await fs.write(path.join(dir, 'a.txt'), 'base\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, author, message: 'base' })
    await branch({ fs, dir, gitdir, ref: 'theirs' })
    await branch({ fs, dir, gitdir, ref: 'ours', checkout: true })
    await fs.write(path.join(dir, 'a.txt'), 'ours\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, author, message: 'ours' })
    await checkout({ fs, dir, gitdir, ref: 'theirs' })
    await fs.write(path.join(dir, 'a.txt'), 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({ fs, dir, gitdir, author, message: 'theirs' })
    await checkout({ fs, dir, gitdir, ref: 'ours' })
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        author,
        theirs: 'theirs',
        abortOnConflict: false,
      })
    } catch (err) {
      error = err
    }
    expect(error.code).toBe(Errors.MergeConflictError.code)
    // The working file is the base of the conflict.
    await fs.write(path.join(dir, 'a.txt'), 'base\n')
    // Test
    await status({ fs, dir, gitdir, filepath: 'a.txt' })
    error = null
    try {
      await commit({ fs, dir, gitdir, author, message: 'merge' })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.UnmergedPathsError.code)
  })

  it('does not change the staged mode', async () => {
    // Setup: run.sh is staged as executable, the file on disk is not.
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(path.join(dir, 'run.sh'), 'echo 1\n')
    const blob = await fs.read(path.join(dir, 'run.sh'))
    const oid = await writeBlob({ fs, dir, gitdir, blob })
    const mode = 0o100755
    await updateIndex({
      fs,
      dir,
      gitdir,
      filepath: 'run.sh',
      oid,
      mode,
      add: true,
    })
    const indexBefore = await fs.read(path.join(gitdir, 'index'))
    // Test
    await status({ fs, dir, gitdir, filepath: 'run.sh' })
    expect(await fs.read(path.join(gitdir, 'index'))).toEqual(indexBefore)
    const [stagedMode] = await walk({
      fs,
      dir,
      gitdir,
      trees: [STAGE()],
      map: async (filepath, [entry]) =>
        entry && filepath === 'run.sh' ? entry.mode() : undefined,
    })
    expect(stagedMode).toEqual(mode)
  })

  it('tracked file that matches a .gitignore rule', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-add')
    await init({ fs, dir, gitdir })
    // Track the file before it becomes ignored, then change it on disk.
    await add({ fs, dir, gitdir, filepath: 'i.txt' })
    await fs.write(path.join(dir, '.gitignore'), 'i.txt\n')
    await fs.write(path.join(dir, 'i.txt'), 'changed after being ignored')
    // Test
    // .gitignore applies to untracked files only. canonical git reports this
    // file as modified, and `git check-ignore` does not match it at all.
    expect(await status({ fs, dir, gitdir, filepath: 'i.txt' })).toEqual(
      '*added'
    )
  })

  it('honours core.autocrlf when hashing the working copy', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value: true })
    await fs.write(path.join(dir, 'a.txt'), 'one\ntwo\n')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'initial',
      author: { name: 'Test', email: 'test@example.com' },
    })
    // The blob is stored with LF and the working copy carries CRLF. This
    // library never writes CRLF, so on a real machine the working copy got
    // that way from canonical git, an editor, or a syncing tool.
    await fs.write(path.join(dir, 'a.txt'), 'one\r\ntwo\r\n')
    // Test
    // status has to come first. statusMatrix refreshes the index stat cache,
    // and once the cached stats match the CRLF file on disk, status returns the
    // indexed oid without hashing anything, which hides the bug.
    expect(await status({ fs, dir, gitdir, filepath: 'a.txt' })).toEqual(
      'unmodified'
    )
    // GitWalkerFs already reads with the autocrlf option, so statusMatrix
    // agrees the file is untouched either way.
    expect(await statusMatrix({ fs, dir, gitdir })).toEqual([
      ['a.txt', 1, 1, 1],
    ])
  })

  it('reports a file committed with CRLF as unmodified with core.autocrlf', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    const files = {
      // "caf\xe9\r\n" in Latin-1, which is not valid UTF-8
      'latin1.txt': Buffer.from('636166e90d0a', 'hex'),
      'utf8.txt': Buffer.from('one\r\ntwo\r\n'),
    }
    for (const [filepath, content] of Object.entries(files)) {
      await fs.write(path.join(dir, filepath), content)
      await add({ fs, dir, gitdir, filepath })
    }
    await commit({
      fs,
      dir,
      gitdir,
      message: 'initial',
      author: { name: 'Test', email: 'test@example.com' },
    })
    await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value: true })
    // Rewrite the same bytes so the index stats no longer match and status
    // has to hash the working copy
    await new Promise(resolve => setTimeout(resolve, 1100))
    for (const [filepath, content] of Object.entries(files)) {
      await fs.write(path.join(dir, filepath), content)
    }
    // Test
    // The blobs in the index have CRLF, so canonical git does not convert
    // the working copy and reports both files as clean. statusMatrix comes
    // first and does not refresh the index, so status has to hash as well.
    expect(await statusMatrix({ fs, dir, gitdir, refresh: false })).toEqual([
      ['latin1.txt', 1, 1, 1],
      ['utf8.txt', 1, 1, 1],
    ])
    for (const filepath of Object.keys(files)) {
      expect(await status({ fs, dir, gitdir, filepath })).toEqual('unmodified')
    }
  })

  it('returns absent for case-mismatched paths on a case-insensitive filesystem', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-status')
    await fs.write(path.join(dir, 'i/d.txt'), 'Hi')
    // On macOS and Windows the filesystem resolves 'A.TXT' to 'a.txt', which
    // used to report a tracked file's path in another case as '*added'.
    const lstat = fs._lstat
    fs._lstat = filepath =>
      lstat(
        filepath
          .replace(/\/A\.TXT$/, '/a.txt')
          .replace(/\/I\/d\.txt$/, '/i/d.txt')
      )
    // Test
    expect(await status({ fs, dir, gitdir, filepath: 'a.txt' })).toEqual(
      'unmodified'
    )
    expect(await status({ fs, dir, gitdir, filepath: 'A.TXT' })).toEqual(
      'absent'
    )
    // The same goes for a parent directory that only matches by case.
    expect(await status({ fs, dir, gitdir, filepath: 'I/d.txt' })).toEqual(
      'absent'
    )
    // ...while the exact-case untracked file is still '*added'.
    expect(await status({ fs, dir, gitdir, filepath: 'd.txt' })).toEqual(
      '*added'
    )
  })

  it('propagates errors from the exact-case directory check', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-status')
    const readdir = fs._readdir
    fs._readdir = filepath =>
      filepath === dir
        ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
        : readdir(filepath)
    await expect(
      status({ fs, dir, gitdir, filepath: 'd.txt' })
    ).rejects.toMatchObject({
      code: 'EACCES',
    })
  })
})
