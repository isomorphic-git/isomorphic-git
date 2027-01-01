/* eslint-env node, browser, jasmine */
import { deleteRef, listTags } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('deleteRef', () => {
  it('deletes a loose tag', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-deleteRef')
    // Test
    await deleteRef({
      fs,
      gitdir,
      ref: 'refs/tags/latest',
    })
    const refs = await listTags({ fs, gitdir })
    expect(refs.includes('latest')).toEqual(false)
  })
  it('deletes a packed tag', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-deleteRef')
    // Test
    await deleteRef({
      fs,
      gitdir,
      ref: 'refs/tags/packed-tag',
    })
    const refs = await listTags({ fs, gitdir })
    expect(refs.includes('packed-tag')).toEqual(false)
  })
  it('deletes a packed and loose tag', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-deleteRef')
    // Test
    await deleteRef({
      fs,
      gitdir,
      ref: 'refs/tags/packed-and-loose',
    })
    const refs = await listTags({ fs, gitdir })
    expect(refs.includes('packed-and-loose')).toEqual(false)
    expect(refs.includes('packed-tag')).toEqual(true)
  })
  it('deletes two packed tags at the same time', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-deleteRef')
    // Test
    await Promise.all(
      ['refs/tags/packed-tag', 'refs/tags/packed-and-loose'].map(ref =>
        deleteRef({ fs, gitdir, ref })
      )
    )
    const refs = await listTags({ fs, gitdir })
    expect(refs.includes('packed-tag')).toEqual(false)
    expect(refs.includes('packed-and-loose')).toEqual(false)
  })
})
