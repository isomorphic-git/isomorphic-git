/* eslint-env node, jasmine */
import * as _fs from 'fs'
import { promises as fsp } from 'fs'
import * as os from 'os'
import { join } from 'path'

import * as git from 'isomorphic-git'
import { GitIndexManager } from 'isomorphic-git/internal-apis'

import { useTempDir } from './__helpers__/FixtureFS/makeNodeFixture.js'
import { makeFixture } from './__helpers__/FixtureFS.js'
import { caseInsensitive } from './__helpers__/caseInsensitive.js'

// abortMerge resets staged files to HEAD. A symlink among them has to be
// restored as a link, not as a file holding the target path. (node-only:
// needs real symlinks.)

// Windows refuses symlinks without Developer Mode or admin rights.
const canSymlink = (() => {
  const probe = _fs.mkdtempSync(join(os.tmpdir(), 'symlink-probe-'))
  try {
    _fs.symlinkSync('target', join(probe, 'link'))
    return true
  } catch (e) {
    return false
  } finally {
    _fs.rmSync(probe, { recursive: true, force: true })
  }
})()
const itSymlink = canSymlink ? it : xit

describe('abortMerge symlink', () => {
  itSymlink(
    'restores a folder the merge replaced with a symlink, without writing through it',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-folder-to-link'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await fs.write(join(outside, 'a.txt'), 'outside\n')
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'link', 'a.txt'), 'a\n')
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      // The commit being merged replaces the folder with a symlink to a folder
      // outside the repository, and the merge left that staged.
      await git.remove({ fs, dir, gitdir, filepath: 'link/a.txt' })
      await fsp.rm(join(dir, 'link'), { recursive: true })
      await fsp.symlink(outside, join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      const theirs = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'theirs',
        author,
        noUpdateBranch: true,
      })
      await fs.write(join(gitdir, 'MERGE_HEAD'), `${theirs}\n`)

      await git.abortMerge({ fs, dir, gitdir })

      expect(await fs.read(join(outside, 'a.txt'), 'utf8')).toBe('outside\n')
      expect((await fsp.lstat(join(dir, 'link'))).isDirectory()).toBe(true)
      expect(await fs.read(join(dir, 'link', 'a.txt'), 'utf8')).toBe('a\n')
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['link/a.txt'])
    }
  )

  itSymlink(
    "replaces a symlink of the user in a conflicted file's folder with the folder, as git does",
    async () => {
      const { fs, dir, gitdir } = await makeFixture('test-abortMerge-user-link')
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await fs.write(join(outside, 'd', 'a.txt'), 'outside\n')
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'link', 'd', 'a.txt'), 'a\n')
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      // The merge left link/d/a.txt conflicted; then the user replaced the
      // folder with a symlink to a folder outside the repository.
      const ours = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('o\n'),
      })
      const theirs = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('t\n'),
      })
      await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
        index.insert({ filepath: 'link/d/a.txt', oid: ours, stage: 2 })
        index.insert({ filepath: 'link/d/a.txt', oid: theirs, stage: 3 })
      })
      await fsp.rm(join(dir, 'link'), { recursive: true })
      await fsp.symlink(outside, join(dir, 'link'))

      let error = null
      try {
        await git.abortMerge({ fs, dir, gitdir })
      } catch (e) {
        error = e
      }

      expect(error).toBe(null)
      expect(await fs.read(join(outside, 'd', 'a.txt'), 'utf8')).toBe(
        'outside\n'
      )
      expect((await fsp.lstat(join(dir, 'link'))).isDirectory()).toBe(true)
      expect(await fs.read(join(dir, 'link', 'd', 'a.txt'), 'utf8')).toBe('a\n')
    }
  )

  itSymlink('restores a symlink whose folder the merge deleted', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-abortMerge-link-folder')
    const author = {
      name: 't',
      email: 't@t',
      timestamp: 1000,
      timezoneOffset: 0,
    }
    await git.init({ fs, dir, gitdir })
    await fs.write(join(dir, 'a.txt'), 'a\n')
    await fs.write(join(dir, 's', 'z.txt'), 'z\n')
    // First in its folder, so no file restored before it makes the folder.
    await fsp.symlink('../a.txt', join(dir, 's', 'a-link'))
    await git.add({ fs, dir, gitdir, filepath: '.' })
    await git.commit({ fs, dir, gitdir, message: 'base', author })
    // The commit being merged deletes the folder, and the merge left that
    // staged.
    await git.remove({ fs, dir, gitdir, filepath: 's' })
    await fsp.rm(join(dir, 's'), { recursive: true })

    // A merge in progress: abortMerge refuses without one.
    await fs.write(`${gitdir}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)

    await git.abortMerge({ fs, dir, gitdir })

    // Windows may report the target with backslashes.
    const target = await fsp.readlink(join(dir, 's', 'a-link'))
    expect(target.replace(/\\/g, '/')).toBe('../a.txt')
    expect(await fs.read(join(dir, 's', 'z.txt'), 'utf8')).toBe('z\n')
    expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
      'a.txt',
      's/a-link',
      's/z.txt',
    ])
  })

  itSymlink(
    "replaces a symlink named in another case in a conflicted file's folder with the folder, as git does",
    async () => {
      const { fs, dir, gitdir } = await makeFixture('test-abortMerge-case-link')
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'D', 'f'), 'f\n')
      await git.add({ fs, dir, gitdir, filepath: 'D' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      // The merge left D/f conflicted; then the user replaced the folder with
      // a symlink d to a folder outside the repository.
      const blob = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('t\n'),
      })
      await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
        index.insert({ filepath: 'D/f', oid: blob, stage: 3 })
      })
      await fsp.rm(join(dir, 'D'), { recursive: true })
      await fsp.symlink(outside, join(dir, 'd'))
      caseInsensitive(fs)

      let error = null
      try {
        await git.abortMerge({ fs, dir, gitdir })
      } catch (e) {
        error = e
      }

      expect(error).toBe(null)
      expect(await fsp.readdir(outside)).toEqual([])
      expect(await fs.read(join(dir, 'D', 'f'), 'utf8')).toBe('f\n')
    }
  )

  itSymlink(
    'does not delete below a symlink named in another case',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-case-link-rm'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await fs.write(join(outside, 'm'), 'outside\n')
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'a.txt'), 'a\n')
      await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      // The merge left N/m conflicted (deleted by ours, so not in HEAD); then
      // the user replaced the folder with a symlink n to a folder outside.
      const base = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('m\n'),
      })
      const theirs = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('t\n'),
      })
      await GitIndexManager.acquire({ fs, gitdir, cache: {} }, async index => {
        index.insert({ filepath: 'N/m', oid: base, stage: 1 })
        index.insert({ filepath: 'N/m', oid: theirs, stage: 3 })
      })
      await fsp.symlink(outside, join(dir, 'n'))
      caseInsensitive(fs)

      // N/m is not on disk under that name: only its entry goes.
      await git.abortMerge({ fs, dir, gitdir })

      expect(await fs.read(join(outside, 'm'), 'utf8')).toBe('outside\n')
      expect((await fsp.lstat(join(dir, 'n'))).isSymbolicLink()).toBe(true)
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['a.txt'])
    }
  )

  itSymlink(
    'restores a symlink and a file below its name in another case as git does, never through the symlink',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-case-planned-link'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await git.init({ fs, dir, gitdir })
      const blob = content =>
        git.writeBlob({ fs, dir, gitdir, blob: Buffer.from(content) })
      // HEAD has symlink D to a folder outside and file d/f, which only a
      // case-sensitive file system can hold; neither is on disk.
      const tree = await git.writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '120000', path: 'D', oid: await blob(outside), type: 'blob' },
          {
            mode: '040000',
            path: 'd',
            oid: await git.writeTree({
              fs,
              dir,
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
      })
      const oid = await git.writeCommit({
        fs,
        dir,
        gitdir,
        commit: {
          message: 'base\n',
          tree,
          parent: [],
          author,
          committer: author,
        },
      })
      await git.writeRef({
        fs,
        dir,
        gitdir,
        ref: 'refs/heads/master',
        value: oid,
        force: true,
      })
      caseInsensitive(fs)

      let error = null
      try {
        // A merge in progress: abortMerge refuses without one.
        await fs.write(`${gitdir}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
        await git.abortMerge({ fs, dir, gitdir })
      } catch (e) {
        error = e
      }

      expect(error).toBe(null)
      expect(await fsp.readdir(outside)).toEqual([])
      expect(await fs.read(join(dir, 'd', 'f'), 'utf8')).toBe('f\n')
    }
  )

  itSymlink(
    'restores below a symlink of the merge, whatever its target holds',
    async () => {
      const { fs, dir, gitdir } = await makeFixture('test-abortMerge-link-deep')
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'link', 'in', 'a.txt'), 'a\n')
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      // The commit being merged replaces the folder with a symlink to real/,
      // where in is a symlink too, and the merge left that staged.
      await git.remove({ fs, dir, gitdir, filepath: 'link/in/a.txt' })
      await fsp.rm(join(dir, 'link'), { recursive: true })
      await fsp.mkdir(join(dir, 'real'))
      await fsp.symlink('../link', join(dir, 'real', 'in'))
      await fsp.symlink('real', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: ['link', 'real'] })
      const theirs = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'theirs',
        author,
        noUpdateBranch: true,
      })
      await fs.write(join(gitdir, 'MERGE_HEAD'), `${theirs}\n`)

      await git.abortMerge({ fs, dir, gitdir })

      expect((await fsp.lstat(join(dir, 'link'))).isDirectory()).toBe(true)
      expect(await fs.read(join(dir, 'link', 'in', 'a.txt'), 'utf8')).toBe(
        'a\n'
      )
      expect(await fs.exists(join(dir, 'real'))).toBe(false)
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual([
        'link/in/a.txt',
      ])
    }
  )

  itSymlink(
    'restores a symlink and a submodule below its name in another case as git does, never through the symlink',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-case-planned-link-gitlink'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await git.init({ fs, dir, gitdir })
      // HEAD has symlink S to a folder outside and submodule s/sub, which
      // only a case-sensitive file system can hold; neither is on disk.
      const tree = await git.writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          {
            mode: '120000',
            path: 'S',
            oid: await git.writeBlob({
              fs,
              dir,
              gitdir,
              blob: Buffer.from(outside),
            }),
            type: 'blob',
          },
          {
            mode: '040000',
            path: 's',
            oid: await git.writeTree({
              fs,
              dir,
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
        ],
      })
      const oid = await git.writeCommit({
        fs,
        dir,
        gitdir,
        commit: {
          message: 'base\n',
          tree,
          parent: [],
          author,
          committer: author,
        },
      })
      await git.writeRef({
        fs,
        dir,
        gitdir,
        ref: 'refs/heads/master',
        value: oid,
        force: true,
      })
      caseInsensitive(fs)

      let error = null
      try {
        // A merge in progress: abortMerge refuses without one.
        await fs.write(`${gitdir}/MERGE_HEAD`, `${'0'.repeat(40)}\n`)
        await git.abortMerge({ fs, dir, gitdir })
      } catch (e) {
        error = e
      }

      expect(error).toBe(null)
      expect(await fsp.readdir(outside)).toEqual([])
      expect((await fsp.lstat(join(dir, 's', 'sub'))).isDirectory()).toBe(true)
    }
  )
  itSymlink(
    'restores a folder the merge replaced with a symlink named in another case',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-folder-to-link-case'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      // Outside the repository, and removed after the tests.
      const outside = await useTempDir('test-abortMerge-outside')
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'X', 'y'), 'y\n')
      await git.add({ fs, dir, gitdir, filepath: 'X' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      // The commit being merged replaces the folder X with a symlink x to a
      // folder outside the repository, and the merge left that staged.
      await git.remove({ fs, dir, gitdir, filepath: 'X/y' })
      await fsp.rm(join(dir, 'X'), { recursive: true })
      await fsp.symlink(outside, join(dir, 'x'))
      await git.add({ fs, dir, gitdir, filepath: 'x' })
      const theirs = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'theirs',
        author,
        noUpdateBranch: true,
      })
      await fs.write(join(gitdir, 'MERGE_HEAD'), `${theirs}\n`)
      caseInsensitive(fs)

      await git.abortMerge({ fs, dir, gitdir })

      expect(await fsp.readdir(outside)).toEqual([])
      expect((await fsp.lstat(join(dir, 'X'))).isDirectory()).toBe(true)
      expect(await fs.read(join(dir, 'X', 'y'), 'utf8')).toBe('y\n')
      expect(await git.listFiles({ fs, dir, gitdir })).toEqual(['X/y'])
    }
  )
  itSymlink(
    'restores a submodule whose place the merge gave to a looping symlink named in another case',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-gitlink-to-loop-case'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      const ours = '1'.repeat(40)
      const base = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'base',
        author,
        tree: await git.writeTree({
          fs,
          dir,
          gitdir,
          tree: [{ mode: '160000', path: 'Sub', oid: ours, type: 'commit' }],
        }),
      })
      // The commit being merged replaces the submodule Sub with a symlink
      // sub that points to itself, and the merge left that staged.
      await fsp.symlink('sub', join(dir, 'sub'))
      await git.add({ fs, dir, gitdir, filepath: 'sub' })
      const theirs = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'theirs',
        author,
        parent: [base],
        noUpdateBranch: true,
      })
      await fs.write(join(gitdir, 'MERGE_HEAD'), `${theirs}\n`)
      caseInsensitive(fs)

      await git.abortMerge({ fs, dir, gitdir })

      expect(await fsp.readdir(dir)).toEqual(['Sub'])
      expect((await fsp.lstat(join(dir, 'Sub'))).isDirectory()).toBe(true)
      const entries = await GitIndexManager.acquire(
        { fs, gitdir, cache: {} },
        async index => index.entries.map(e => [e.path, e.oid, e.mode])
      )
      expect(entries).toEqual([['Sub', ours, 0o160000]])
    }
  )
  itSymlink(
    'restores a folder with a submodule in it that the merge replaced with a looping symlink',
    async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-abortMerge-folder-gitlink-to-loop'
      )
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      const ours = '1'.repeat(40)
      const a = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('a\n'),
      })
      const x = await git.writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '100644', path: 'a', oid: a, type: 'blob' },
          { mode: '160000', path: 'sub', oid: ours, type: 'commit' },
        ],
      })
      const base = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'base',
        author,
        tree: await git.writeTree({
          fs,
          dir,
          gitdir,
          tree: [{ mode: '040000', path: 'x', oid: x, type: 'tree' }],
        }),
      })
      // The commit being merged replaces the folder x with a symlink x that
      // points to itself, and the merge left that staged.
      await fsp.symlink('x', join(dir, 'x'))
      await git.add({ fs, dir, gitdir, filepath: 'x' })
      const theirs = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'theirs',
        author,
        parent: [base],
        noUpdateBranch: true,
      })
      await fs.write(join(gitdir, 'MERGE_HEAD'), `${theirs}\n`)

      await git.abortMerge({ fs, dir, gitdir })

      expect((await fsp.lstat(join(dir, 'x'))).isDirectory()).toBe(true)
      expect(await fs.read(join(dir, 'x', 'a'), 'utf8')).toBe('a\n')
      expect((await fsp.lstat(join(dir, 'x', 'sub'))).isDirectory()).toBe(true)
      const entries = await GitIndexManager.acquire(
        { fs, gitdir, cache: {} },
        async index => index.entries.map(e => [e.path, e.mode])
      )
      expect(entries).toEqual([
        ['x/a', 0o100644],
        ['x/sub', 0o160000],
      ])
    }
  )
})
