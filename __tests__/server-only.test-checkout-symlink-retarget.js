/* eslint-env node, jasmine */
import * as _fs from 'fs'
import * as os from 'os'
import { join } from 'path'

import * as git from 'isomorphic-git'
import { GitIndexManager } from 'isomorphic-git/internal-apis'

import { makeFixture } from './__helpers__/FixtureFS.js'

// A checkout that changes where a symlink points has to replace the symlink:
// one cannot be created over another. (node-only: needs real symlinks.)
function probeTmpdir(check) {
  const probe = _fs.mkdtempSync(join(os.tmpdir(), 'symlink-probe-'))
  try {
    return check(probe)
  } catch (e) {
    return false
  } finally {
    _fs.rmSync(probe, { recursive: true, force: true })
  }
}

// Windows refuses symlinks without Developer Mode or admin rights.
const canSymlink = probeTmpdir(probe => {
  _fs.symlinkSync('target', join(probe, 'link'))
  return true
})

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }

async function setup() {
  const { fs, dir, gitdir } = await makeFixture('test-empty')
  // Commits whose only entry is the symlink `l` pointing at `target`.
  const commit = async (ref, target, parent) =>
    git.commit({
      fs,
      dir,
      gitdir,
      ref: `refs/heads/${ref}`,
      parent,
      message: ref,
      author,
      tree: await git.writeTree({
        fs,
        dir,
        gitdir,
        tree: [
          {
            mode: '120000',
            path: 'l',
            oid: await git.writeBlob({
              fs,
              dir,
              gitdir,
              blob: Buffer.from(target),
            }),
            type: 'blob',
          },
        ],
      }),
    })
  const readlink = async () => (await fs.readlink(`${dir}/l`)).toString('utf8')
  const unmergedPaths = () =>
    GitIndexManager.acquire(
      { fs, gitdir, cache: {} },
      async index => index.unmergedPaths
    )
  return { fs, dir, gitdir, commit, readlink, unmergedPaths }
}

const describeIf = canSymlink ? describe : describe.skip
describeIf('checkout symlink retarget', () => {
  for (const nonBlocking of [false, true]) {
    it(`replaces a symlink that points somewhere else on the target branch (nonBlocking: ${nonBlocking})`, async () => {
      const { fs, dir, gitdir, commit, readlink } = await setup()
      const base = await commit('master', 'a', [])
      await commit('other', 'b', [base])
      await git.checkout({ fs, dir, gitdir, ref: 'master', force: true })
      expect(await readlink()).toBe('a')

      await git.checkout({ fs, dir, gitdir, ref: 'other', nonBlocking })
      expect(await readlink()).toBe('b')
      expect(await git.currentBranch({ fs, dir, gitdir })).toBe('other')
    })

    it(`resolves an unmerged symlink from a commit when the working tree already has that symlink (nonBlocking: ${nonBlocking})`, async () => {
      const { fs, dir, gitdir, commit, readlink, unmergedPaths } = await setup()
      const base = await commit('base', 'a', [])
      await commit('master', 'b', [base])
      await commit('theirs', 'c', [base])
      await git.checkout({ fs, dir, gitdir, ref: 'master', force: true })
      let error = null
      try {
        await git.merge({
          fs,
          dir,
          gitdir,
          ours: 'master',
          theirs: 'theirs',
          abortOnConflict: false,
          author,
        })
      } catch (e) {
        error = e
      }
      expect(error.code).toBe(git.Errors.MergeConflictError.code)
      // Put their symlink in place by hand, then take their side.
      await fs.rm(`${dir}/l`)
      await fs.writelink(`${dir}/l`, Buffer.from('c'))

      await git.checkout({
        fs,
        dir,
        gitdir,
        ref: 'theirs',
        filepaths: ['l'],
        noUpdateHead: true,
        nonBlocking,
      })
      expect(await readlink()).toBe('c')
      expect(await unmergedPaths()).toEqual([])
    })
  }
})
