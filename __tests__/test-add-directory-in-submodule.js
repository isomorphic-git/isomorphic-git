/* eslint-env node, browser, jasmine */

import { add, commit, init, listFiles, readTree } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

const author = {
  name: 'Mr. Test',
  email: 'mrtest@example.com',
  timestamp: 1262356920,
  timezoneOffset: 0,
}

describe('add file replaced by a directory', () => {
  it('stages the directory and commits it', async () => {
    const { fs, dir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir })
    await fs.write(`${dir}/foo`, 'file', 'utf8')
    await add({ fs, dir, filepath: 'foo' })
    await commit({ fs, dir, author, message: 'file' })
    await fs.rm(`${dir}/foo`)
    await fs.mkdir(`${dir}/foo`)
    await fs.write(`${dir}/foo/bar`, 'inside', 'utf8')
    await add({ fs, dir, filepath: 'foo/bar' })

    expect(await listFiles({ fs, dir })).toEqual(['foo/bar'])

    const oid = await commit({ fs, dir, author, message: 'directory' })
    const gitdir = `${dir}/.git`
    const root = await readTree({ fs, dir, gitdir, oid })
    expect(root.tree.map(entry => entry.path)).toEqual(['foo'])
    const child = await readTree({ fs, dir, gitdir, oid, filepath: 'foo' })
    expect(child.tree.map(entry => entry.path)).toEqual(['bar'])
  })

  it('stages a file in place of a directory', async () => {
    const { fs, dir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir })
    await fs.mkdir(`${dir}/foo`)
    await fs.write(`${dir}/foo/bar`, 'inside', 'utf8')
    await add({ fs, dir, filepath: 'foo/bar' })
    await commit({ fs, dir, author, message: 'directory' })
    await fs.rm(`${dir}/foo/bar`)
    await fs.rmdir(`${dir}/foo`)
    await fs.write(`${dir}/foo`, 'file', 'utf8')
    await add({ fs, dir, filepath: 'foo' })

    expect(await listFiles({ fs, dir })).toEqual(['foo'])

    const oid = await commit({ fs, dir, author, message: 'file' })
    const gitdir = `${dir}/.git`
    const root = await readTree({ fs, dir, gitdir, oid })
    expect(root.tree.map(entry => entry.path)).toEqual(['foo'])
    expect(root.tree[0].type).toBe('blob')
  })
})
