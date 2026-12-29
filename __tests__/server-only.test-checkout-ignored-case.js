/* eslint-env node, jasmine */
import { promises as fsp } from 'fs'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { makeCaseInsensitiveFS } from './__helpers__/makeCaseInsensitiveFS.js'

// On a case-insensitive file system, a tracked file renamed on disk only in
// case is still that tracked file, so checkout must not overwrite its changes
// as an ignored untracked file. (node-only: emulates such a file system.)
describe('checkout ignored file case', () => {
  for (const filepaths of [undefined, ['readme.md']]) {
    it(`keeps changes to a tracked file renamed only in case${
      filepaths ? ' (filepaths)' : ''
    }`, async () => {
      const fixture = await makeFixture('tmp-checkout-ignored-case')
      const { dir, gitdir } = fixture
      const fs = makeCaseInsensitiveFS(fixture._fs, dir)
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      await git.init({ fs, dir, gitdir })
      await fsp.writeFile(`${dir}/.gitignore`, '*.md\n')
      await fsp.writeFile(`${dir}/README.md`, 'base\n')
      await git.add({ fs, dir, gitdir, filepath: '.gitignore' })
      await git.add({ fs, dir, gitdir, filepath: 'README.md', force: true })
      await git.commit({ fs, dir, gitdir, message: 'base', author })
      await git.branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await git.remove({ fs, dir, gitdir, filepath: 'README.md' })
      await fsp.unlink(`${dir}/README.md`)
      await fsp.writeFile(`${dir}/readme.md`, 'feature\n')
      await git.add({ fs, dir, gitdir, filepath: 'readme.md', force: true })
      await git.commit({ fs, dir, gitdir, message: 'feature', author })
      await git.checkout({ fs, dir, gitdir, ref: 'master' })
      // A local change, then a rename that only changes the case.
      await fsp.writeFile(`${dir}/README.md`, 'mine\n')
      await fsp.rename(`${dir}/README.md`, `${dir}/readme.md`)

      let error = null
      try {
        await git.checkout({ fs, dir, gitdir, ref: 'feature', filepaths })
      } catch (e) {
        error = e
      }
      expect(error && error.code).toBe(git.Errors.CheckoutConflictError.code)
      expect(await fsp.readFile(`${dir}/readme.md`, 'utf8')).toBe('mine\n')
    })
  }

  // `git rm --cached` leaves the file in HEAD only, also when it is then
  // renamed in case, or is in a folder that is.
  for (const [inHead, onDisk] of [
    ['A.lock', 'a.lock'],
    ['D/a.lock', 'd/a.lock'],
  ]) {
    it(`keeps a file that HEAD has in another case: ${inHead}`, async () => {
      const fixture = await makeFixture('tmp-checkout-ignored-case')
      const { dir, gitdir } = fixture
      const fs = makeCaseInsensitiveFS(fixture._fs, dir)
      const author = {
        name: 't',
        email: 't@t',
        timestamp: 1000,
        timezoneOffset: 0,
      }
      const commitFile = async (path, content, message, parent) => {
        // Built without the working tree, where both cases are one file.
        const blob = Buffer.from(content)
        let oid = await git.writeBlob({ fs, dir, gitdir, blob })
        const names = path.split('/')
        /** @type {'blob' | 'tree'} */
        let type = 'blob'
        while (names.length > 0) {
          const mode = type === 'blob' ? '100644' : '040000'
          const tree = [{ mode, path: names.pop(), oid, type }]
          oid = await git.writeTree({ fs, dir, gitdir, tree })
          type = 'tree'
        }
        return git.commit({
          fs,
          dir,
          gitdir,
          message,
          author,
          tree: oid,
          parent,
          ref: `refs/heads/${message}`,
        })
      }
      await git.init({ fs, dir, gitdir })
      const base = await commitFile(inHead, 'base\n', 'master', [])
      await commitFile(onDisk, 'theirs\n', 'feature', [base])
      // Nothing is in the index, as after `git rm --cached`.
      await fsp.writeFile(`${dir}/.gitignore`, '*.lock\n')
      if (onDisk.includes('/')) await fsp.mkdir(`${dir}/d`)
      await fsp.writeFile(`${dir}/${onDisk}`, 'mine\n')

      let error = null
      try {
        await git.checkout({ fs, dir, gitdir, ref: 'feature' })
      } catch (e) {
        error = e
      }
      expect(error && error.code).toBe(git.Errors.CheckoutConflictError.code)
      expect(await fsp.readFile(`${dir}/${onDisk}`, 'utf8')).toBe('mine\n')
    })
  }
})
