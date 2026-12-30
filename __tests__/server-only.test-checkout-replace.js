/* eslint-env node, jasmine */
import { promises as fsp } from 'fs'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

const author = {
  name: 't',
  email: 't@t',
  timestamp: 1000,
  timezoneOffset: 0,
}

// How checkout replaces a file or symlink that is already there. (node-only:
// needs real modes, hard links and symlinks.)
describe('checkout replace', () => {
  /**
   * A repository where only the branch `feature` has `a.lock`, which
   * .gitignore ignores.
   *
   * @param {(file: string) => Promise<void>} create - creates it on `feature`
   */
  const setup = async create => {
    const { fs, dir, gitdir } = await makeFixture('test-checkout-replace')
    const file = join(dir, 'a.lock')
    await git.init({ fs, dir, gitdir })
    await fsp.writeFile(join(dir, '.gitignore'), '*.lock\n')
    await git.add({ fs, dir, gitdir, filepath: '.gitignore' })
    await git.commit({ fs, dir, gitdir, message: 'base', author })
    await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
    await create(file)
    await git.add({ fs, dir, gitdir, filepath: 'a.lock', force: true })
    await git.commit({ fs, dir, gitdir, message: 'feature', author })
    await git.checkout({ fs, dir, gitdir, ref: 'master' })
    return { fs, dir, gitdir, file }
  }

  for (const nonBlocking of [false, true]) {
    const suffix = nonBlocking ? ' (nonBlocking)' : ''

    it(`does not change a hard link to an ignored file${suffix}`, async () => {
      const { fs, dir, gitdir, file } = await setup(file =>
        fsp.writeFile(file, 'theirs\n')
      )
      await fsp.writeFile(join(dir, 'other.txt'), 'mine\n')
      await fsp.link(join(dir, 'other.txt'), file)

      await git.checkout({ fs, dir, gitdir, ref: 'feature', nonBlocking })

      expect(await fsp.readFile(file, 'utf8')).toBe('theirs\n')
      expect(await fsp.readFile(join(dir, 'other.txt'), 'utf8')).toBe('mine\n')
      expect((await fsp.readdir(dir)).filter(name => name !== '.git')).toEqual([
        '.gitignore',
        'a.lock',
        'other.txt',
      ])
    })

    it(`does not change a hard link to a selected unmerged file${suffix}`, async () => {
      const { fs, dir, gitdir } = await makeFixture('test-checkout-replace')
      const file = join(dir, 'a.txt')
      const commit = async content => {
        await fsp.writeFile(file, content)
        await git.add({ fs, dir, gitdir, filepath: 'a.txt' })
        await git.commit({ fs, dir, gitdir, message: content, author })
      }
      await git.init({ fs, dir, gitdir, defaultBranch: 'master' })
      await commit('base\n')
      await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await commit('theirs\n')
      await git.checkout({ fs, dir, gitdir, ref: 'master' })
      await commit('ours\n')
      let error = null
      try {
        await git.merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'feature',
          abortOnConflict: false,
          author,
        })
      } catch (e) {
        error = e
      }
      expect(error && error.code).toBe(git.Errors.MergeConflictError.code)
      const conflict = await fsp.readFile(file, 'utf8')
      expect(conflict).toContain('<<<<<<<')
      await fsp.link(file, join(dir, 'other.txt'))

      await git.checkout({
        fs,
        dir,
        gitdir,
        ref: 'feature',
        filepaths: ['a.txt'],
        noUpdateHead: true,
        nonBlocking,
      })

      expect(await fsp.readFile(file, 'utf8')).toBe('theirs\n')
      expect(await fsp.readFile(join(dir, 'other.txt'), 'utf8')).toBe(conflict)
      expect((await fsp.readdir(dir)).filter(name => name !== '.git')).toEqual([
        'a.txt',
        'other.txt',
      ])
    })

    /** @type {Array<[string, (file: string) => Promise<void>]>} */
    const kinds = [
      ['file', file => fsp.writeFile(file, 'theirs\n')],
      ['executable', file => fsp.writeFile(file, 'theirs\n', { mode: 0o755 })],
      ['symlink', file => fsp.symlink('theirs', file)],
    ]
    for (const [kind, create] of kinds) {
      for (const canRename of [true, false]) {
        it(`keeps an ignored file when the new ${kind} cannot be written${
          canRename ? '' : ' (without fs.rename)'
        }${suffix}`, async () => {
          const { fs, dir, gitdir, file } = await setup(create)
          await fsp.writeFile(file, 'mine\n')
          await fsp.chmod(file, 0o755)
          const { mode } = await fsp.stat(file)
          if (!canRename) fs._rename = undefined
          // Like a full disk: files are created, but not all of their content
          // is written. When the old file is moved, no write is needed to put
          // it back.
          const fail = method => {
            const original = fs[method]
            return async (...args) => {
              const isNew = args.some(arg => String(arg).startsWith('theirs'))
              const path = method === '_symlink' ? args[1] : args[0]
              if (
                !path.startsWith(`${dir}/`) ||
                path.startsWith(`${gitdir}/`) ||
                !(isNew || canRename)
              ) {
                return original(...args)
              }
              if (method === '_writeFile') await original(path, 'the', args[2])
              throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
            }
          }
          fs._writeFile = fail('_writeFile')
          fs._symlink = fail('_symlink')

          let error = null
          // Would remove permissions from a file that is created again.
          const umask = process.umask(canRename ? 0o077 : 0o022)
          try {
            await git.checkout({ fs, dir, gitdir, ref: 'feature', nonBlocking })
          } catch (e) {
            error = e
          } finally {
            process.umask(umask)
          }
          expect(error && error.code).toBe(git.Errors.MultipleGitError.code)
          expect(error.errors.map(e => e.code)).toEqual(['ENOSPC'])
          expect(await fsp.readFile(file, 'utf8')).toBe('mine\n')
          expect((await fsp.stat(file)).mode).toBe(mode)
          expect(
            (await fsp.readdir(dir)).filter(name => name !== '.git')
          ).toEqual(['.gitignore', 'a.lock'])
          expect(await git.currentBranch({ fs, dir, gitdir })).toBe('master')
        })
      }
    }

    // Windows targets are UTF-16.
    const itPosix = process.platform === 'win32' ? xit : it
    for (const stringsOnly of [false, true]) {
      itPosix(
        `writes a symlink target that is not UTF-8${
          stringsOnly ? ' to a file system that only takes strings' : ''
        }${suffix}`,
        async () => {
          const target = Buffer.from([0xff, 0x61])
          const { fs, dir, gitdir, file } = await setup(file =>
            fsp.symlink(target, file)
          )
          const symlink = fs._symlink
          if (stringsOnly) {
            fs._symlink = async (target, filepath) => {
              if (typeof target !== 'string') throw new TypeError('split')
              return symlink(target, filepath)
            }
          }

          await git.checkout({ fs, dir, gitdir, ref: 'feature', nonBlocking })

          expect(await fsp.readlink(file, 'buffer')).toEqual(
            stringsOnly ? Buffer.from(target.toString('utf8')) : target
          )
        }
      )
    }
  }

  it('reads HEAD folders that differ only in case once', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-checkout-replace')
    const depth = 24
    const folder = Array(depth).fill('a').join('/')
    const ignore = await git.writeBlob({
      fs,
      gitdir,
      blob: Buffer.from('*.lock\n'),
    })
    const theirs = await git.writeBlob({
      fs,
      gitdir,
      blob: Buffer.from('theirs\n'),
    })
    // Commit `name`, nested in `depth` folders that each have every name in
    // `folders`, so there are folders.length ** depth paths to the last one.
    const commit = async (ref, folders, name) => {
      const root = { mode: '100644', path: '.gitignore', oid: ignore }
      let oid = await git.writeTree({
        fs,
        gitdir,
        tree: [{ mode: '100644', path: name, oid: theirs, type: 'blob' }],
      })
      for (let i = 0; i < depth; i++) {
        const tree = folders.map(path => ({
          mode: '040000',
          path,
          oid,
          type: 'tree',
        }))
        if (i === depth - 1) tree.push({ ...root, type: 'blob' })
        oid = await git.writeTree({ fs, gitdir, tree })
      }
      await git.commit({
        fs,
        gitdir,
        message: ref,
        author,
        tree: oid,
        parent: [],
        ref: `refs/heads/${ref}`,
      })
    }
    await git.init({ fs, dir, gitdir, defaultBranch: 'master' })
    await commit('master', ['A', 'a'], 'other.lock')
    await commit('feature', ['a'], 'x.lock')
    await fs.write(join(dir, '.gitignore'), '*.lock\n')
    await fs.write(join(dir, folder, 'x.lock'), 'mine\n')

    await git.checkout({ fs, dir, gitdir, ref: 'feature' })

    expect(await fs.read(join(dir, folder, 'x.lock'), 'utf8')).toBe('theirs\n')
  })
})
