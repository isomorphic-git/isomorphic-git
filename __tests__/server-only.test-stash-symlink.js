/* eslint-env node, jasmine */
import * as _fs from 'fs'
import { promises as fsp } from 'fs'
import * as os from 'os'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }

// Windows refuses symlinks without Developer Mode or admin rights.
const canSymlink = (() => {
  const probe = _fs.mkdtempSync(join(os.tmpdir(), 'stash-symlink-probe-'))
  try {
    _fs.symlinkSync('target', join(probe, 'link'))
    return true
  } catch (e) {
    return false
  } finally {
    _fs.rmSync(probe, { recursive: true, force: true })
  }
})()

const describeIf = canSymlink ? describe : describe.skip

describeIf(
  'stash push and checkout preserve symlinks and executables (node-only)',
  () => {
    it('stash push and pop preserve symlink (120000) and retargeted symlinks', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-stash-symlink')
      await git.init({ fs, dir, gitdir })
      await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'user.email',
        value: 't@t',
      })

      await fsp.writeFile(join(dir, 'target.txt'), 'one\n')
      await fsp.writeFile(join(dir, 'other.txt'), 'two\n')
      await fsp.symlink('target.txt', join(dir, 'alias'))
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'init', author })

      // Retarget existing symlink and add a new staged symlink
      await fsp.rm(join(dir, 'alias'))
      await fsp.symlink('other.txt', join(dir, 'alias'))
      await fsp.symlink('target.txt', join(dir, 'newlink'))
      await git.add({ fs, dir, gitdir, filepath: 'newlink' })

      if (process.platform !== 'win32') {
        await git.setConfig({
          fs,
          dir,
          gitdir,
          path: 'core.filemode',
          value: 'true',
        })
        await fsp.writeFile(join(dir, 'run.sh'), '#!/bin/sh\necho ok\n', {
          mode: 0o755,
        })
        await git.add({ fs, dir, gitdir, filepath: 'run.sh' })
      }

      await git.stash({ fs, dir, gitdir, op: 'push' })

      // Checkout reset during stash push must restore the retargeted symlink cleanly
      expect(await fsp.readlink(join(dir, 'alias'))).toBe('target.txt')

      const stashOid = await git.resolveRef({
        fs,
        dir,
        gitdir,
        ref: 'refs/stash',
      })
      const stashCommit = await git.readCommit({
        fs,
        dir,
        gitdir,
        oid: stashOid,
      })
      const { tree } = await git.readTree({
        fs,
        dir,
        gitdir,
        oid: stashCommit.commit.tree,
      })

      const aliasEntry = tree.find(e => e.path === 'alias')
      const newlinkEntry = tree.find(e => e.path === 'newlink')
      expect(aliasEntry?.mode).toBe('120000')
      expect(newlinkEntry?.mode).toBe('120000')
      if (process.platform !== 'win32') {
        const runEntry = tree.find(e => e.path === 'run.sh')
        expect(runEntry?.mode).toBe('100755')
      }

      await git.stash({ fs, dir, gitdir, op: 'pop' })
      expect(await fsp.readlink(join(dir, 'alias'))).toBe('other.txt')
      expect(await fsp.readlink(join(dir, 'newlink'))).toBe('target.txt')
      if (process.platform !== 'win32') {
        expect((await fsp.lstat(join(dir, 'run.sh'))).mode & 0o100).toBe(0o100)
      }
    })

    it('checkout updates retargeted symlinks without EEXIST', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-checkout-symlink')
      await git.init({ fs, dir, gitdir })
      await fsp.writeFile(join(dir, 'a.txt'), 'a\n')
      await fsp.writeFile(join(dir, 'b.txt'), 'b\n')
      await fsp.symlink('a.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'branch a', author })

      await git.branch({ fs, dir, gitdir, ref: 'branch-b', checkout: true })
      await fsp.rm(join(dir, 'link'))
      await fsp.symlink('b.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      await git.commit({ fs, dir, gitdir, message: 'branch b', author })

      await git.checkout({ fs, dir, gitdir, ref: 'master', force: true })
      expect(await fsp.readlink(join(dir, 'link'))).toBe('a.txt')

      await git.checkout({
        fs,
        dir,
        gitdir,
        ref: 'branch-b',
        nonBlocking: true,
        force: true,
      })
      expect(await fsp.readlink(join(dir, 'link'))).toBe('b.txt')
    })

    it('stash push resets unstaged symlink/regular swap with identical bytes before pop', async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-stash-same-bytes-swap'
      )
      await git.init({ fs, dir, gitdir })
      await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'user.email',
        value: 't@t',
      })

      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'core.symlinks',
        value: true,
      })

      await fsp.writeFile(join(dir, 'as_file'), 'same-bytes')
      await fsp.symlink('same-bytes', join(dir, 'as_link'))
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'init', author })

      // Swap regular file and symlink while keeping exact same blob OID bytes
      await fsp.rm(join(dir, 'as_file'))
      await fsp.symlink('same-bytes', join(dir, 'as_file'))
      await fsp.rm(join(dir, 'as_link'))
      await fsp.writeFile(join(dir, 'as_link'), 'same-bytes')

      await git.stash({ fs, dir, gitdir, op: 'push' })

      // Working tree must match HEAD right after push, before popping
      const asFileAfterPush = await fsp.lstat(join(dir, 'as_file'))
      const asLinkAfterPush = await fsp.lstat(join(dir, 'as_link'))
      expect(asFileAfterPush.isSymbolicLink()).toBe(false)
      expect(asFileAfterPush.isFile()).toBe(true)
      expect(asLinkAfterPush.isSymbolicLink()).toBe(true)
      expect(await fsp.readlink(join(dir, 'as_link'))).toBe('same-bytes')
      expect(await git.status({ fs, dir, gitdir, filepath: 'as_file' })).toBe(
        'unmodified'
      )
      expect(await git.status({ fs, dir, gitdir, filepath: 'as_link' })).toBe(
        'unmodified'
      )

      await git.stash({ fs, dir, gitdir, op: 'pop' })
      expect((await fsp.lstat(join(dir, 'as_file'))).isSymbolicLink()).toBe(
        true
      )
      expect(await fsp.readlink(join(dir, 'as_file'))).toBe('same-bytes')
      expect((await fsp.lstat(join(dir, 'as_link'))).isSymbolicLink()).toBe(
        false
      )
      expect((await fsp.lstat(join(dir, 'as_link'))).isFile()).toBe(true)
    })

    if (process.platform !== 'win32') {
      it('stash push resets unstaged chmod +x and chmod -x before pop', async () => {
        const { fs, dir, gitdir } = await makeFixture('test-stash-chmod-reset')
        await git.init({ fs, dir, gitdir })
        await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
        await git.setConfig({
          fs,
          dir,
          gitdir,
          path: 'user.email',
          value: 't@t',
        })
        await git.setConfig({
          fs,
          dir,
          gitdir,
          path: 'core.filemode',
          value: 'true',
        })

        await fsp.writeFile(
          join(dir, 'normal.sh'),
          '#!/bin/sh\necho normal\n',
          {
            mode: 0o644,
          }
        )
        await fsp.writeFile(join(dir, 'exec.sh'), '#!/bin/sh\necho exec\n', {
          mode: 0o755,
        })
        await git.add({ fs, dir, gitdir, filepath: '.' })
        await git.commit({ fs, dir, gitdir, message: 'init', author })

        await fsp.chmod(join(dir, 'normal.sh'), 0o755)
        await fsp.chmod(join(dir, 'exec.sh'), 0o644)

        await git.stash({ fs, dir, gitdir, op: 'push' })

        // Working tree must reset to HEAD modes right after push, before popping
        expect((await fsp.lstat(join(dir, 'normal.sh'))).mode & 0o100).toBe(0)
        expect((await fsp.lstat(join(dir, 'exec.sh'))).mode & 0o100).toBe(0o100)
        expect(
          await git.status({ fs, dir, gitdir, filepath: 'normal.sh' })
        ).toBe('unmodified')
        expect(await git.status({ fs, dir, gitdir, filepath: 'exec.sh' })).toBe(
          'unmodified'
        )

        await git.stash({ fs, dir, gitdir, op: 'pop' })
        expect((await fsp.lstat(join(dir, 'normal.sh'))).mode & 0o100).toBe(
          0o100
        )
        expect((await fsp.lstat(join(dir, 'exec.sh'))).mode & 0o100).toBe(0)
      })
    }

    it('preserves plain-file symlink representations on clean stash push and forced checkout when core.symlinks is false', async () => {
      const {
        _fs: rawFs,
        fs,
        dir,
        gitdir,
      } = await makeFixture('test-core-symlinks-false')
      await git.init({ fs, dir, gitdir })
      await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'user.email',
        value: 't@t',
      })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'core.filemode',
        value: true,
      })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'core.symlinks',
        value: false,
      })

      await fsp.writeFile(join(dir, 'link'), 'target.txt')
      const linkOid = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('target.txt'),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'link',
        oid: linkOid,
        mode: 0o120000,
        add: true,
      })
      await git.commit({ fs, dir, gitdir, message: 'symlink entry', author })

      const noSymlinkFs = {
        promises: {
          ...rawFs.promises,
          symlink: async () => {
            throw Object.assign(new Error('Operation not permitted'), {
              code: 'EPERM',
            })
          },
        },
      }

      let stashErr = null
      try {
        await git.stash({ fs: noSymlinkFs, dir, gitdir, op: 'push' })
      } catch (e) {
        stashErr = e
      }
      expect(stashErr && stashErr.code).toBe(git.Errors.NotFoundError.code)
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('target.txt')

      await git.checkout({
        fs: noSymlinkFs,
        dir,
        gitdir,
        ref: 'master',
        force: true,
      })
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('target.txt')
    })

    it('restores edited plain-file symlink content as a regular file on stash push and pop when core.symlinks is false', async () => {
      const {
        _fs: rawFs,
        fs,
        dir,
        gitdir,
      } = await makeFixture('test-core-symlinks-false-roundtrip')
      await git.init({ fs, dir, gitdir })
      await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'user.email',
        value: 't@t',
      })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'core.symlinks',
        value: false,
      })

      await fsp.writeFile(join(dir, 'link'), 'a.txt')
      const linkOid = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('a.txt'),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'link',
        oid: linkOid,
        mode: 0o120000,
        add: true,
      })
      await git.commit({ fs, dir, gitdir, message: 'symlink entry', author })

      const noSymlinkFs = {
        promises: {
          ...rawFs.promises,
          symlink: async () => {
            throw Object.assign(new Error('Operation not permitted'), {
              code: 'EPERM',
            })
          },
        },
      }

      await fsp.writeFile(join(dir, 'link'), 'key=value\n')
      await git.stash({ fs: noSymlinkFs, dir, gitdir, op: 'push' })

      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('a.txt')

      await git.stash({ fs: noSymlinkFs, dir, gitdir, op: 'pop' })
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('key=value\n')
    })
  }
)
