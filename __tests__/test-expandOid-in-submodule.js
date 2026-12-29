/* eslint-env node, browser, jasmine */
import { Errors, expandOid } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('expandOid', () => {
  it('expand short oid', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-expandOid')
    let oid = '033417ae'
    // Test
    oid = await expandOid({ fs, gitdir, oid })
    expect(oid).toEqual('033417ae18b174f078f2f44232cb7a374f4c60ce')
  })

  it('expand short oid (not found)', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-expandOid')
    const oid = '01234567'
    // Test
    let error = null
    try {
      await expandOid({ fs, gitdir, oid })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.NotFoundError).toBe(true)
  })

  it('expand short oid (ambiguous)', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-expandOid')
    const oid = '033417a'
    // Test
    let error = null
    try {
      await expandOid({ fs, gitdir, oid })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.AmbiguousError).toBe(true)
  })

  it('expand short oid from packfile', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-expandOid')
    let oid = '5f1f014'
    // Test
    oid = await expandOid({ fs, gitdir, oid })
    expect(oid).toEqual('5f1f014326b1d7e8079d00b87fa7a9913bd91324')
  })

  it('expand short oid from packfile next to an empty pack index', async () => {
    // Setup
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-expandOid')
    await fs.write(
      `${gitdirsmfullpath}/objects/pack/pack-${'0'.repeat(40)}.idx`,
      ''
    )
    let oid = '5f1f014'
    // Test
    oid = await expandOid({ fs, gitdir, oid })
    expect(oid).toEqual('5f1f014326b1d7e8079d00b87fa7a9913bd91324')
  })

  it('expand short oid from packfile when another pack index is removed after it was listed', async () => {
    // Setup
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-expandOid')
    const removed = `${gitdirsmfullpath}/objects/pack/pack-${'0'.repeat(40)}.idx`
    await fs.write(removed, '')
    const racingFs = Object.create(fs)
    racingFs.read = async (filepath, ...rest) => {
      if (filepath === removed) await fs.rm(removed)
      return fs.read(filepath, ...rest)
    }
    // Test
    const oid = await expandOid({ fs: racingFs, gitdir, oid: '5f1f014' })
    expect(oid).toEqual('5f1f014326b1d7e8079d00b87fa7a9913bd91324')
    expect(await fs.exists(removed)).toBe(false)
  })

  it('expand short oid from packfile and loose', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-expandOid')
    // This object is in the pack file as well as being available loose
    let oid = '0001c3'
    // Test
    oid = await expandOid({ fs, gitdir, oid })
    expect(oid).toEqual('0001c3e2753b03648b6c43dd74ba7fe2f21123d6')
  })
})
