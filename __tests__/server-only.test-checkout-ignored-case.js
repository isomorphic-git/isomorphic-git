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
})
