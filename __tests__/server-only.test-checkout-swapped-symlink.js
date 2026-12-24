/* eslint-env node, browser, jasmine */
import {
  Errors,
  add,
  branch,
  checkout,
  commit,
  init,
  listFiles,
  resolveRef,
  updateIndex,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

const author = {
  name: 'Test',
  email: 'test@example.com',
  timestamp: 1700000000,
  timezoneOffset: 0,
}

describe('checkout over a swapped path, with symlinks', () => {
  async function makeRepo() {
    const { fs, dir, gitdir } = await makeFixture('test-init')
    const repo = { fs, dir, gitdir }
    await init({ ...repo, defaultBranch: 'main' })
    await fs.write(`${dir}/file`, 'main')
    await fs.mkdir(`${dir}/links`)
    await fs.writelink(`${dir}/links/link`, Buffer.from('../file'))
    await fs.write(`${dir}/d/a`, 'main')
    await add({ ...repo, filepath: ['file', 'links/link', 'd/a'] })
    await commit({ ...repo, message: 'main', author, committer: author })
    await branch({ ...repo, ref: 'target', checkout: true })
    await fs.write(`${dir}/d/a`, 'target')
    await fs.write(`${dir}/new-dir/a`, 'target')
    await add({ ...repo, filepath: ['d/a', 'new-dir/a'] })
    await updateIndex({
      ...repo,
      filepath: 'module',
      oid: await resolveRef({ ...repo, ref: 'main' }),
      mode: 0o160000,
      add: true,
    })
    await commit({ ...repo, message: 'target', author, committer: author })
    await checkout({ ...repo, ref: 'main' })
    // Checkout leaves the empty directory.
    await fs.rmdir(`${dir}/new-dir`)
    return repo
  }

  for (const nonBlocking of [false, true]) {
    it(`forced, replaces a file that took the place of a directory of symlinks (nonBlocking: ${nonBlocking})`, async () => {
      const repo = await makeRepo()
      const { fs, dir } = repo
      await fs.rm(`${dir}/links/link`)
      await fs.rmdir(`${dir}/links`)
      await fs.write(`${dir}/links`, 'mine')
      await checkout({ ...repo, ref: 'target', force: true, nonBlocking })
      expect(String(await fs.readlink(`${dir}/links/link`))).toBe('../file')
    })
  }

  for (const force of [false, true]) {
    it(`refuses over a symlink in place of a directory, before anything changes (force: ${force})`, async () => {
      const repo = await makeRepo()
      const { fs, dir } = repo
      await fs.rm(`${dir}/d/a`)
      await fs.rmdir(`${dir}/d`)
      await fs.write(`${dir}/outside/a`, 'sentinel')
      await fs.writelink(`${dir}/d`, Buffer.from('outside'))
      await fs.rm(`${dir}/file`)
      await fs.write(`${dir}/file/precious`, 'mine')
      const files = await listFiles(repo)
      await expect(
        checkout({ ...repo, ref: 'target', force })
      ).rejects.toBeInstanceOf(Errors.UnsafeFilepathError)
      expect((await fs.lstat(`${dir}/d`)).isSymbolicLink()).toBe(true)
      expect(await fs.read(`${dir}/outside/a`, 'utf8')).toBe('sentinel')
      expect(await fs.read(`${dir}/file/precious`, 'utf8')).toBe('mine')
      expect(await listFiles(repo)).toEqual(files)
    })
  }

  for (const filepath of ['new-dir', 'module']) {
    it(`forced, refuses over an untracked symlink where the target has ${filepath}`, async () => {
      const repo = await makeRepo()
      const { fs, dir } = repo
      await fs.writelink(`${dir}/${filepath}`, Buffer.from('links'))
      const error = await checkout({
        ...repo,
        ref: 'target',
        force: true,
      }).catch(e => e)
      expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
      expect(error.data.filepaths).toEqual([filepath])
      expect(String(await fs.readlink(`${dir}/${filepath}`))).toBe('links')
      expect(await fs.read(`${dir}/d/a`, 'utf8')).toBe('main')
    })
  }
})
