/* eslint-env node, jasmine */
import { promises as fsp } from 'fs'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

// abortMerge and core.filemode. (node-only: needs chmod.)

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }

describe('abortMerge core.filemode', () => {
  it('counts a mode change as a local change when core.filemode is unset, as git does', async () => {
    if (process.platform === 'win32') return // no executable bit
    const { fs, dir, gitdir } = await makeFixture('tmp-abort-filemode')
    await git.init({ fs, dir, gitdir })
    // Unset means true.
    await git.setConfig({ fs, gitdir, path: 'core.filemode', value: undefined })
    await fs.write(join(dir, 't.txt'), 't\n')
    await git.add({ fs, dir, gitdir, filepath: 't.txt' })
    await git.commit({ fs, dir, gitdir, message: 'base', author })
    // Theirs changed t.txt; the merge staged it. Then the user made it
    // executable.
    await fs.write(join(dir, 't.txt'), 'theirs\n')
    await git.add({ fs, dir, gitdir, filepath: 't.txt' })
    const theirs = await git.commit({
      fs,
      dir,
      gitdir,
      message: 'theirs',
      author,
      noUpdateBranch: true,
    })
    await fs.write(join(gitdir, 'MERGE_HEAD'), `${theirs}\n`)
    await fsp.chmod(join(dir, 't.txt'), 0o755)

    let error = null
    try {
      await git.abortMerge({ fs, dir, gitdir })
    } catch (e) {
      error = e
    }

    // git: "Entry 't.txt' not uptodate. Cannot merge."
    expect(error.code).toBe(git.Errors.IndexResetError.code)
    expect(error.data).toEqual({ filepath: 't.txt', reason: 'modified' })
    expect((await fsp.stat(join(dir, 't.txt'))).mode & 0o111).not.toBe(0)
    expect(await fs.read(join(dir, 't.txt'), 'utf8')).toBe('theirs\n')
  })
})
