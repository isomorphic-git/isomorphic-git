/* eslint-env node, jasmine */
import * as nodeFs from 'fs'

import { commit } from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { listLooseObjects } from './__helpers__/listLooseObjects.js'

const PACK = 'pack-303bdf96157de75ee3c96ef1505c359b8d57a873'
const DAY = 24 * 60 * 60 * 1000

describe('commit with pack files', () => {
  it('renews the mtime of a pack that already holds the commit', async () => {
    // Old enough for `git gc` to delete its objects that nothing refers to.
    const { fs, gitdir } = await makeFixture('test-commit-packed')
    const pack = `${gitdir}/objects/pack/${PACK}.pack`
    const old = new Date(Date.now() - 45 * DAY)
    await nodeFs.promises.utimes(pack, old, old)
    // The commit of the fixture again, with no ref to the result.
    const sha = await commit({
      fs,
      gitdir,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: 0,
      },
      message: 'Initial commit',
      parent: [],
      noUpdateBranch: true,
    })
    expect(sha).toBe('afbf86d04985f5f76fa45a6eabcce408344fb918')
    expect(await listLooseObjects(fs, gitdir)).toEqual([])
    const { mtimeMs } = await nodeFs.promises.stat(pack)
    expect(mtimeMs).toBeGreaterThan(Date.now() - DAY)
  })
})
