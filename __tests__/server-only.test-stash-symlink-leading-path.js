/* eslint-env node, jasmine */
import { promises as fsp } from 'fs'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

// stash apply removes files via applyTreeChanges, the same code cherryPick
// uses. If a directory in the working tree has been replaced by a symlink to
// a directory outside it, removing a file under that path must not follow the
// symlink. (node-only: needs real symlinks.)
describe('stash symlinked leading path', () => {
  it('does not remove a file through a directory symlink', async () => {
    const { fs, dir, gitdir } = await makeFixture(
      'test-stash-symlink-leading-path'
    )
    const author = {
      name: 't',
      email: 't@t',
      timestamp: 1000,
      timezoneOffset: 0,
    }
    const sink = `${dir}-sink`
    await fsp.mkdir(sink, { recursive: true })
    await fsp.writeFile(join(sink, 'x.txt'), 'outside\n')

    await git.init({ fs, dir, gitdir })
    await git.setConfig({ fs, dir, gitdir, path: 'user.name', value: 't' })
    await git.setConfig({ fs, dir, gitdir, path: 'user.email', value: 't@t' })
    await fsp.mkdir(join(dir, 'dir'))
    await fsp.writeFile(join(dir, 'dir', 'x.txt'), 'tracked\n')
    await fsp.writeFile(join(dir, 'dir', 'keep.txt'), 'keep\n')
    await git.add({ fs, dir, gitdir, filepath: '.' })
    await git.commit({ fs, dir, gitdir, message: 'base', author })

    // The stashed change deletes dir/x.txt; stash push puts it back on disk.
    await git.remove({ fs, dir, gitdir, filepath: 'dir/x.txt' })
    await fsp.unlink(join(dir, 'dir', 'x.txt'))
    await git.stash({ fs, dir, gitdir, op: 'push' })
    expect(await fsp.readFile(join(dir, 'dir', 'x.txt'), 'utf8')).toBe(
      'tracked\n'
    )

    await fsp.rm(join(dir, 'dir'), { recursive: true })
    await fsp.symlink(sink, join(dir, 'dir'))

    let error
    try {
      await git.stash({ fs, dir, gitdir, op: 'apply' })
    } catch (e) {
      error = e
    }
    expect(error && error.code).toBe('UnsafeFilepathError')
    expect(await fsp.readFile(join(sink, 'x.txt'), 'utf8')).toBe('outside\n')
  })
})
