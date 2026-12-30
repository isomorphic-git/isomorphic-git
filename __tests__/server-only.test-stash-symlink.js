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
      await git.stash({ fs, dir, gitdir, op: 'push' })

      await git.stash({ fs: noSymlinkFs, dir, gitdir, op: 'pop' })
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('key=value\n')
    })

    it('legacy stashes without the modes marker do not overwrite untouched executables or symlinks', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-stash-legacy-modes')
      await git.init({ fs, dir, gitdir })
      await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
      await git.setConfig({
        fs,
        dir,
        gitdir,
        path: 'user.email',
        value: 't@t',
      })

      await fsp.writeFile(join(dir, 'a.txt'), 'base\n')
      await fsp.writeFile(join(dir, 'run.sh'), '#!/bin/sh\necho old\n')
      await fsp.symlink('a.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
      const runOid = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('#!/bin/sh\necho old\n'),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'run.sh',
        oid: runOid,
        mode: 0o100755,
        add: true,
      })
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
      const headOid = await git.commit({
        fs,
        dir,
        gitdir,
        message: 'init',
        author,
      })

      // Build a legacy stash (no modes marker) where untouched run.sh and link are stored as 100644,
      // matching what `main` previously wrote.
      const newAOid = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('stashed\n'),
      })
      const legacyTree = await git.writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          { mode: '100644', path: 'a.txt', oid: newAOid, type: 'blob' },
          { mode: '100644', path: 'run.sh', oid: runOid, type: 'blob' },
          { mode: '100644', path: 'link', oid: linkOid, type: 'blob' },
        ],
      })
      const legacyIndexCommit = await git.writeCommit({
        fs,
        dir,
        gitdir,
        commit: {
          message: 'stash-Index: WIP on master - 2026-01-01T00:00:00.000Z',
          tree: legacyTree,
          parent: [headOid],
          author,
          committer: author,
        },
      })
      const legacyStash = await git.writeCommit({
        fs,
        dir,
        gitdir,
        commit: {
          message: 'WIP on master: legacy',
          tree: legacyTree,
          parent: [headOid, legacyIndexCommit],
          author,
          committer: author,
        },
      })
      await git.writeRef({
        fs,
        dir,
        gitdir,
        ref: 'refs/stash',
        value: legacyStash,
        force: true,
      })
      const zero = '0000000000000000000000000000000000000000'
      await fsp.mkdir(join(gitdir, 'logs', 'refs'), { recursive: true })
      await fsp.writeFile(
        join(gitdir, 'logs', 'refs', 'stash'),
        `${zero} ${legacyStash} ${author.name} <${author.email}> ${author.timestamp} +0000\tWIP on master: legacy\n`
      )

      // Edit run.sh after the legacy stash was created.
      await fsp.writeFile(join(dir, 'run.sh'), '#!/bin/sh\necho new\n')

      await git.stash({ fs, dir, gitdir, op: 'pop' })

      expect(await fsp.readFile(join(dir, 'a.txt'), 'utf8')).toBe('stashed\n')
      expect(await fsp.readFile(join(dir, 'run.sh'), 'utf8')).toBe(
        '#!/bin/sh\necho new\n'
      )
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(true)
      expect(await fsp.readlink(join(dir, 'link'))).toBe('a.txt')

      const modes = {}
      await git.walk({
        fs,
        dir,
        gitdir,
        trees: [git.STAGE()],
        map: async (filepath, [stage]) => {
          if (stage && filepath !== '.') {
            modes[filepath] = await stage.mode()
          }
        },
      })
      expect(modes['run.sh']).toBe(0o100755)
      expect(modes.link).toBe(0o120000)
    })

    if (process.platform !== 'win32') {
      it('mode-only stash pop preserves later content edits instead of restoring old blob', async () => {
        const { fs, dir, gitdir } = await makeFixture('test-stash-mode-only')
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

        await fsp.writeFile(join(dir, 'run.sh'), '#!/bin/sh\necho old\n', {
          mode: 0o644,
        })
        await git.add({ fs, dir, gitdir, filepath: 'run.sh' })
        await git.commit({ fs, dir, gitdir, message: 'init', author })

        await fsp.chmod(join(dir, 'run.sh'), 0o755)
        await git.stash({ fs, dir, gitdir, op: 'push' })

        // Edit the file after stashing the mode-only change.
        await fsp.writeFile(join(dir, 'run.sh'), '#!/bin/sh\necho later\n', {
          mode: 0o644,
        })

        await git.stash({ fs, dir, gitdir, op: 'pop' })

        expect(await fsp.readFile(join(dir, 'run.sh'), 'utf8')).toBe(
          '#!/bin/sh\necho later\n'
        )
        expect((await fsp.lstat(join(dir, 'run.sh'))).mode & 0o100).toBe(0o100)
      })
    }

    it('preserves untouched symlinks on stash push and pop when lstat reports mode 0', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-stash-mode-zero-link')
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

      await fsp.writeFile(join(dir, 'a.txt'), 'one\n')
      await fsp.symlink('a.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'init', author })

      const fsModeZero = Object.create(fs)
      fsModeZero.lstat = async filepath => {
        const stats = await fs.lstat(filepath)
        if (!stats) return stats
        return {
          ctimeMs: stats.ctimeMs,
          mtimeMs: stats.mtimeMs,
          dev: stats.dev,
          ino: stats.ino,
          uid: stats.uid,
          gid: stats.gid,
          size: stats.size,
          mode: 0,
          isFile: () => stats.isFile(),
          isDirectory: () => stats.isDirectory(),
          isSymbolicLink: () => stats.isSymbolicLink(),
        }
      }

      await fsp.writeFile(join(dir, 'a.txt'), 'two\n')
      await git.stash({ fs: fsModeZero, dir, gitdir, op: 'push' })
      await git.stash({ fs: fsModeZero, dir, gitdir, op: 'pop' })

      expect(await fsp.readFile(join(dir, 'a.txt'), 'utf8')).toBe('two\n')
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(true)
      expect(await fsp.readlink(join(dir, 'link'))).toBe('a.txt')
    })

    it('restores staged symlink edits as a regular file on pop when core.symlinks is false and symlink throws EPERM', async () => {
      const {
        _fs: rawFs,
        fs,
        dir,
        gitdir,
      } = await makeFixture('test-stash-staged-symlink-eperm')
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

      await fsp.writeFile(join(dir, 'link'), 'old.txt')
      const oldOid = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('old.txt'),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'link',
        oid: oldOid,
        mode: 0o120000,
        add: true,
      })
      await git.commit({ fs, dir, gitdir, message: 'init', author })

      // Stage an edited symlink target as 120000.
      await fsp.writeFile(join(dir, 'link'), 'new.txt')
      const newOid = await git.writeBlob({
        fs,
        dir,
        gitdir,
        blob: Buffer.from('new.txt'),
      })
      await git.updateIndex({
        fs,
        dir,
        gitdir,
        filepath: 'link',
        oid: newOid,
        mode: 0o120000,
        add: true,
      })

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

      await git.stash({ fs: noSymlinkFs, dir, gitdir, op: 'push' })
      await git.stash({ fs: noSymlinkFs, dir, gitdir, op: 'pop' })

      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('new.txt')
    })

    for (const nonBlocking of [false, true]) {
      it(`checkout symlink fallback keeps mode 120000 in index when core.symlinks is false (nonBlocking=${nonBlocking})`, async () => {
        const {
          _fs: rawFs,
          fs,
          dir,
          gitdir,
        } = await makeFixture(
          `test-checkout-symlink-fallback-index-${nonBlocking}`
        )
        await git.init({ fs, dir, gitdir })
        await git.setConfig({
          fs,
          dir,
          gitdir,
          path: 'core.symlinks',
          value: false,
        })
        await fsp.writeFile(join(dir, 'target.txt'), 'hello\n')
        await fsp.symlink('target.txt', join(dir, 'link'))
        await git.add({ fs, dir, gitdir, filepath: '.' })
        await git.commit({ fs, dir, gitdir, message: 'init', author })
        await fsp.rm(join(dir, 'link'))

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

        await git.checkout({
          fs: noSymlinkFs,
          dir,
          gitdir,
          ref: 'master',
          force: true,
          nonBlocking,
        })

        expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(
          false
        )
        expect(await fsp.readFile(join(dir, 'link'), 'utf8')).toBe('target.txt')
        const [stagedMode] = await git.walk({
          fs,
          dir,
          gitdir,
          trees: [git.STAGE()],
          map: async (filepath, [stage]) =>
            filepath === 'link' && stage ? stage.mode() : undefined,
        })
        expect(stagedMode).toBe(0o120000)
      })
    }

    it('recreated symlink with same target stays a symlink on stash push and pop when lstat reports mode 0', async () => {
      const { fs, dir, gitdir } = await makeFixture(
        'test-stash-mode-zero-recreated-link'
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

      await fsp.writeFile(join(dir, 'a.txt'), 'one\n')
      await fsp.symlink('a.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'init', author })

      // Recreate symlink with the same target so mtime/ino changes and forces content() read.
      await fsp.rm(join(dir, 'link'))
      await fsp.symlink('a.txt', join(dir, 'link'))
      await fsp.writeFile(join(dir, 'a.txt'), 'two\n')

      const fsModeZero = Object.create(fs)
      fsModeZero.lstat = async filepath => {
        const stats = await fs.lstat(filepath)
        if (!stats) return stats
        return {
          ctimeMs: stats.ctimeMs,
          mtimeMs: stats.mtimeMs,
          dev: stats.dev,
          ino: stats.ino,
          uid: stats.uid,
          gid: stats.gid,
          size: stats.size,
          mode: 0,
          isFile: () => stats.isFile(),
          isDirectory: () => stats.isDirectory(),
          isSymbolicLink: () => stats.isSymbolicLink(),
        }
      }

      await git.stash({ fs: fsModeZero, dir, gitdir, op: 'push' })
      await git.stash({ fs: fsModeZero, dir, gitdir, op: 'pop' })

      expect(await fsp.readFile(join(dir, 'a.txt'), 'utf8')).toBe('two\n')
      expect((await fsp.lstat(join(dir, 'link'))).isSymbolicLink()).toBe(true)
      expect(await fsp.readlink(join(dir, 'link'))).toBe('a.txt')
    })

    it('popping a staged mode change keeps later edits visible and conflicts unresolved', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-stash-mode-index')
      const repo = { fs, dir, gitdir }
      const filepath = 'run.sh'
      const file = join(dir, filepath)
      const commit = async (content, message) => {
        await fsp.writeFile(file, content)
        await git.add({ ...repo, filepath })
        return git.commit({ ...repo, message, author })
      }
      const stashModeChange = async () => {
        const oid = await git.hashBlob({ object: 'base\n' })
        await git.updateIndex({
          ...repo,
          filepath,
          oid: oid.oid,
          mode: 0o100755,
          add: true,
        })
        await git.stash({ ...repo, op: 'push' })
      }
      await git.init({ ...repo, defaultBranch: 'main' })
      await git.setConfig({ ...repo, path: 'user.name', value: 't' })
      await git.setConfig({ ...repo, path: 'user.email', value: 't@t' })
      await commit('base\n', 'init')

      await stashModeChange()
      await fsp.writeFile(file, 'edit\n')
      await git.stash({ ...repo, op: 'pop' })
      expect(await fsp.readFile(file, 'utf8')).toBe('edit\n')
      expect(await git.statusMatrix(repo)).toEqual([[filepath, 1, 2, 1]])

      await git.checkout({ ...repo, ref: 'main', force: true })
      await stashModeChange()
      await git.branch({ ...repo, ref: 'other', checkout: true })
      await commit('theirs\n', 'theirs')
      await git.checkout({ ...repo, ref: 'main' })
      await commit('ours\n', 'ours')
      await expect(
        git.merge({ ...repo, theirs: 'other', author, abortOnConflict: false })
      ).rejects.toMatchObject({ code: 'MergeConflictError' })
      await git.stash({ ...repo, op: 'pop' })
      await expect(
        git.commit({ ...repo, message: 'merge', author })
      ).rejects.toMatchObject({ code: 'UnmergedPathsError' })
    })

    it('popping staged and unstaged edits of the same size keeps the unstaged edit visible', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-stash-same-tick')
      const repo = { fs, dir, gitdir }
      const file = join(dir, 'a.txt')
      await git.init(repo)
      await git.setConfig({ ...repo, path: 'user.name', value: 't' })
      await git.setConfig({ ...repo, path: 'user.email', value: 't@t' })
      await fsp.writeFile(file, 'v1\n')
      await git.add({ ...repo, filepath: 'a.txt' })
      await git.commit({ ...repo, message: 'init', author })
      await fsp.writeFile(file, 'v2\n')
      await git.add({ ...repo, filepath: 'a.txt' })
      await fsp.writeFile(file, 'v3\n')
      await git.stash({ ...repo, op: 'push' })

      // Both writes of the pop land in one timestamp tick and reuse the inode.
      const sameTick = Object.create(fs)
      sameTick.lstat = async filepath => {
        const stats = await fs.lstat(filepath)
        return stats && Object.assign(stats, { mtimeMs: 1, ctimeMs: 1, ino: 1 })
      }
      await git.stash({ ...repo, fs: sameTick, op: 'pop' })

      expect(await fsp.readFile(file, 'utf8')).toBe('v3\n')
      expect(await git.statusMatrix({ ...repo, fs: sameTick })).toEqual([
        ['a.txt', 1, 2, 3],
      ])
    })

    it('stash keeps the index mode of a symlink to a missing file', async () => {
      const { fs, dir, gitdir } = await makeFixture('test-stash-broken-link')
      const repo = { fs, dir, gitdir }
      await git.init(repo)
      await git.setConfig({ ...repo, path: 'core.symlinks', value: true })
      await git.setConfig({ ...repo, path: 'user.name', value: 't' })
      await git.setConfig({ ...repo, path: 'user.email', value: 't@t' })
      await fsp.writeFile(join(dir, 'a.txt'), 'one\n')
      await fsp.symlink('missing', join(dir, 'link'))
      await git.add({ ...repo, filepath: ['a.txt', 'link'] })
      await git.commit({ ...repo, message: 'init', author })
      await fsp.writeFile(join(dir, 'a.txt'), 'two\n')
      await git.add({ ...repo, filepath: 'a.txt' })

      await git.stash({ ...repo, op: 'push' })
      await git.stash({ ...repo, op: 'pop' })

      expect(await fsp.readlink(join(dir, 'link'))).toBe('missing')
      expect(await git.statusMatrix(repo)).toEqual([
        ['a.txt', 1, 2, 2],
        ['link', 1, 1, 1],
      ])
    })
  }
)
