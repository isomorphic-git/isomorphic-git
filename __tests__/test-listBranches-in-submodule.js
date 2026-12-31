/* eslint-env node, browser, jasmine */
import { listBranches, init, commit, writeRef } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('listBranches', () => {
  it('listBranches', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listBranches')
    // Test
    const commits = await listBranches({ fs, gitdir })
    expect(commits).toMatchInlineSnapshot(`
      [
        "feature/supercool",
        "greenkeeper/initial",
        "master",
        "test-branch",
      ]
    `)
  })
  it('remote', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listBranches')
    // Test
    const commits = await listBranches({
      fs,
      gitdir,
      remote: 'origin',
    })
    expect(commits).toMatchInlineSnapshot(`
      [
        "HEAD",
        "master",
      ]
    `)
  })

  // #2587: a packed refs/remotes/origin2 must not match a request for origin.
  it('does not return origin2 branches when listing a packed origin', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const value = await commit({
      fs,
      dir,
      gitdir,
      message: 'one',
      author: { name: 'Test', email: 'test@example.com' },
    })
    await writeRef({ fs, dir, gitdir, ref: 'refs/remotes/origin/main', value })
    await writeRef({ fs, dir, gitdir, ref: 'refs/remotes/origin2/main', value })

    const loose = await listBranches({ fs, dir, gitdir, remote: 'origin' })
    expect(loose).toEqual(['main'])

    const packed = await fs.read(`${gitdirsmfullpath}/packed-refs`, {
      encoding: 'utf8',
    })
    const looseRefs = await fs.read(
      `${gitdirsmfullpath}/refs/remotes/origin/main`,
      {
        encoding: 'utf8',
      }
    )
    const looseRefs2 = await fs.read(
      `${gitdirsmfullpath}/refs/remotes/origin2/main`,
      {
        encoding: 'utf8',
      }
    )
    await fs.write(
      `${gitdirsmfullpath}/packed-refs`,
      `${packed || ''}# pack-refs with: peeled fully-peeled sorted\n${looseRefs.trim()} refs/remotes/origin/main\n${looseRefs2.trim()} refs/remotes/origin2/main\n`
    )
    await fs.rm(`${gitdirsmfullpath}/refs/remotes/origin/main`)
    await fs.rm(`${gitdirsmfullpath}/refs/remotes/origin2/main`)

    expect(await listBranches({ fs, dir, gitdir, remote: 'origin' })).toEqual([
      'main',
    ])
  })
})
