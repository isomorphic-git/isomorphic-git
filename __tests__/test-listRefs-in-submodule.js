/* eslint-env node, browser, jasmine */
import { listRefs, init, commit, writeRef } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('listRefs', () => {
  it('listRefs', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listRefs')
    // Test
    const refs = await listRefs({
      fs,
      gitdir,
      filepath: 'refs/tags',
    })
    expect(refs).toMatchInlineSnapshot(`
      [
        "local-tag",
        "test-tag",
        "v0.0.1",
        "v0.0.10",
        "v0.0.10^{}",
        "v0.0.11",
        "v0.0.11^{}",
        "v0.0.12",
        "v0.0.12^{}",
        "v0.0.13",
        "v0.0.13^{}",
        "v0.0.14",
        "v0.0.14^{}",
        "v0.0.15",
        "v0.0.15^{}",
        "v0.0.16",
        "v0.0.16^{}",
        "v0.0.17",
        "v0.0.17^{}",
        "v0.0.18",
        "v0.0.18^{}",
        "v0.0.19",
        "v0.0.19^{}",
        "v0.0.2",
        "v0.0.20",
        "v0.0.20^{}",
        "v0.0.21",
        "v0.0.21^{}",
        "v0.0.22",
        "v0.0.22^{}",
        "v0.0.23",
        "v0.0.23^{}",
        "v0.0.24",
        "v0.0.24^{}",
        "v0.0.25",
        "v0.0.25^{}",
        "v0.0.26",
        "v0.0.26^{}",
        "v0.0.27",
        "v0.0.28",
        "v0.0.29",
        "v0.0.3",
        "v0.0.3^{}",
        "v0.0.30",
        "v0.0.31",
        "v0.0.32",
        "v0.0.33",
        "v0.0.34",
        "v0.0.35",
        "v0.0.36",
        "v0.0.37",
        "v0.0.38",
        "v0.0.4",
        "v0.0.4^{}",
        "v0.0.5",
        "v0.0.6",
        "v0.0.6^{}",
        "v0.0.7",
        "v0.0.8",
        "v0.0.8^{}",
        "v0.0.9",
        "v0.0.9^{}",
        "v0.1.0",
      ]
    `)
  })

  // #2587: a prefix must end at a slash, so `feat` does not match `feature`.
  it('does not return a packed ref that only shares a prefix', async () => {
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
    await writeRef({ fs, dir, gitdir, ref: 'refs/heads/feature/x', value })

    const loose = await listRefs({
      fs,
      dir,
      gitdir,
      filepath: 'refs/heads/feat',
    })
    expect(loose).toEqual([])

    const oid = (
      await fs.read(`${gitdirsmfullpath}/refs/heads/feature/x`, {
        encoding: 'utf8',
      })
    ).trim()
    const packed = await fs.read(`${gitdirsmfullpath}/packed-refs`, {
      encoding: 'utf8',
    })
    await fs.write(
      `${gitdirsmfullpath}/packed-refs`,
      `${packed || ''}# pack-refs with: peeled fully-peeled sorted\n${oid} refs/heads/feature/x\n`
    )
    await fs.rm(`${gitdirsmfullpath}/refs/heads/feature/x`)

    expect(
      await listRefs({ fs, dir, gitdir, filepath: 'refs/heads/feat' })
    ).toEqual([])
    expect(
      await listRefs({ fs, dir, gitdir, filepath: 'refs/heads/feature' })
    ).toEqual(['x'])
  })
})
