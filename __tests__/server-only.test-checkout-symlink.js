/* eslint-env node, jasmine */
import { promises as fsp } from 'fs'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { makeCaseInsensitiveFS } from './__helpers__/makeCaseInsensitiveFS.js'

// A symlink cannot be rewritten in place, so checkout has to replace one whose
// target changed, like git does. (node-only: needs real symlinks.)
describe('checkout symlink', () => {
  for (const nonBlocking of [false, true]) {
    it(`replaces a symlink whose target changed${
      nonBlocking ? ' (nonBlocking)' : ''
    }`, async () => {
      const { fs, dir, gitdir } = await makeFixture('test-checkout-symlink')
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'a.txt'), 'a\n')
      await fs.write(join(dir, 'b.txt'), 'b\n')
      await fsp.symlink('a.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await fsp.unlink(join(dir, 'link'))
      await fsp.symlink('b.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      await git.commit({ fs, dir, gitdir, message: 'feature', author })

      await git.checkout({ fs, dir, gitdir, ref: 'master', nonBlocking })

      expect(await fsp.readlink(join(dir, 'link'))).toBe('a.txt')
      expect(await fs.read(join(dir, 'b.txt'), 'utf8')).toBe('b\n')
      const matrix = await git.statusMatrix({ fs, dir, gitdir })
      expect(matrix.every(row => row.slice(1).join() === '1,1,1')).toBe(true)
    })

    // `tracked` puts at `link` what the current commit has there, if anything;
    // `local` then puts there what checkout finds, if that is something else.
    /** @type {Array<[string, ((link: string) => Promise<void>) | null, ((link: string) => Promise<void>) | null]>} */
    const kinds = [
      ['a symlink', link => fsp.symlink('old', link), null],
      [
        // Its target is the content of the file, so checkout sees no change.
        'a symlink in place of a tracked file',
        link => fsp.writeFile(link, 'old'),
        link => fsp.symlink('old', link),
      ],
      [
        'an ignored symlink with a target that is not UTF-8',
        null,
        link => fsp.symlink(Buffer.from([0xff, 0x61]), link),
      ],
      [
        'an ignored file',
        null,
        link => fsp.writeFile(link, 'mine\n', { mode: 0o755 }),
      ],
    ]
    for (const [kind, tracked, local] of kinds) {
      // Windows targets are UTF-16.
      const skip = process.platform === 'win32' && kind.includes('UTF-8')
      ;(skip ? xit : it)(
        `keeps ${kind} when the new symlink cannot be created${
          nonBlocking ? ' (nonBlocking)' : ''
        }`,
        async () => {
          const { fs, dir, gitdir } = await makeFixture('test-checkout-symlink')
          const author = {
            name: 't',
            email: 't@t',
            timestamp: 1000,
            timezoneOffset: 0,
          }
          const link = join(dir, 'link')
          const add = filepath =>
            git.add({ fs, dir, gitdir, filepath, force: true })
          await git.init({ fs, dir, gitdir })
          await fsp.writeFile(join(dir, '.gitignore'), 'link\n')
          await add('.gitignore')
          if (tracked) {
            await tracked(link)
            await add('link')
          }
          await git.commit({ fs, dir, gitdir, message: 'base', author })
          await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
          await fs.rm(link)
          await fsp.symlink('new', link)
          await add('link')
          await git.commit({ fs, dir, gitdir, message: 'feature', author })
          await git.checkout({ fs, dir, gitdir, ref: 'master' })
          if (local) {
            await fs.rm(link)
            await local(link)
          }
          const read = async () => {
            const stats = await fsp.lstat(link)
            const content = stats.isSymbolicLink()
              ? await fsp.readlink(link, 'buffer')
              : await fsp.readFile(link)
            return [stats.mode, content.toString('hex')]
          }
          const before = await read()
          const symlink = fs._symlink
          fs._symlink = async (target, filepath) => {
            if (target === 'new') {
              throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
            }
            return symlink(target, filepath)
          }

          let error = null
          try {
            await git.checkout({ fs, dir, gitdir, ref: 'feature', nonBlocking })
          } catch (e) {
            error = e
          }
          fs._symlink = symlink
          expect(error && error.code).toBe(git.Errors.MultipleGitError.code)
          expect(error.errors.map(e => e.code)).toEqual(['ENOSPC'])
          expect(await read()).toEqual(before)
          expect(await git.currentBranch({ fs, dir, gitdir })).toBe('master')
        }
      )
    }

    it(`keeps an untracked symlink whose name differs only in case${
      nonBlocking ? ' (nonBlocking)' : ''
    }`, async () => {
      const fixture = await makeFixture('test-checkout-symlink')
      const { dir, gitdir } = fixture
      const fs = makeCaseInsensitiveFS(fixture._fs, dir)
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      await fsp.writeFile(join(dir, 'a.txt'), 'a\n')
      await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await fsp.symlink('a.txt', join(dir, 'link'))
      await git.add({ fs, dir, gitdir, filepath: 'link' })
      await git.commit({ fs, dir, gitdir, message: 'feature', author })
      await git.checkout({ fs, dir, gitdir, ref: 'master' })
      // Not ignored, so git refuses to overwrite it.
      await fsp.symlink('mine', join(dir, 'LINK'))

      let error = null
      try {
        await git.checkout({ fs, dir, gitdir, ref: 'feature', nonBlocking })
      } catch (e) {
        error = e
      }
      expect(error).not.toBeNull()
      expect(await fsp.readlink(join(dir, 'LINK'))).toBe('mine')
    })
  }
  // Since 2.32, git does not read a .gitignore that is a symbolic link, so
  // the file it would ignore is not ignored and blocks the checkout.
  for (const gitignore of ['.gitignore', 'sub/.gitignore']) {
    it(`keeps a file ignored only by a symlinked ${gitignore}`, async () => {
      const { fs, dir, gitdir } = await makeFixture('test-checkout-symlink')
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      await fs.write(join(dir, 'rules'), '*.lock\n')
      await fs.mkdir(join(dir, 'sub'))
      await fsp.symlink(
        gitignore === '.gitignore' ? 'rules' : '../rules',
        join(dir, gitignore)
      )
      await git.add({ fs, dir, gitdir, filepath: '.' })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await fs.write(join(dir, 'sub/a.lock'), 'theirs\n')
      await git.add({ fs, dir, gitdir, filepath: 'sub/a.lock', force: true })
      await git.commit({ fs, dir, gitdir, message: 'feature', author })
      await git.checkout({ fs, dir, gitdir, ref: 'master' })
      await fs.write(join(dir, 'sub/a.lock'), 'mine\n')

      let error = null
      try {
        await git.checkout({ fs, dir, gitdir, ref: 'feature' })
      } catch (e) {
        error = e
      }
      expect(error && error.code).toBe(git.Errors.CheckoutConflictError.code)
      expect(await fs.read(join(dir, 'sub/a.lock'), 'utf8')).toBe('mine\n')
    })
  }
})
