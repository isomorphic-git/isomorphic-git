/* eslint-env node, browser, jasmine */

import * as path from 'path'

import {
  setConfig,
  pull,
  log,
  add,
  commit,
  remove,
  merge,
  resolveRef,
  Errors,
} from 'isomorphic-git'
import http from 'isomorphic-git/http'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

// this is so it works with either Node local tests or Browser WAN tests
const localhost =
  typeof window === 'undefined' ? 'localhost' : window.location.hostname

describe('pull', () => {
  it('pull', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-pull-server.git`,
    })
    // Test
    let logs = await log({ fs, gitdir, dir, ref: 'refs/heads/master' })
    expect(logs.map(({ commit }) => commit.message)).toEqual([
      'Initial commit\n',
    ])
    await pull({
      fs,
      http,
      gitdir,
      dir,
      remote: 'origin',
      ref: 'refs/heads/master',
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    logs = await log({ fs, gitdir, dir, ref: 'refs/heads/master' })
    expect(logs.map(({ commit }) => commit.message)).toEqual([
      'Added c.txt\n',
      'Added b.txt\n',
      'Initial commit\n',
    ])
  })
  it('pull with protocol version 2', async () => {
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-pull-server.git`,
    })
    const versions = []
    await pull({
      fs,
      http: {
        request: request => {
          versions.push(request.headers?.['Git-Protocol'])
          return http.request(request)
        },
      },
      dir,
      gitdir,
      singleBranch: true,
      protocolVersion: 2,
      author: { name: 'Mr. Test', email: 'mrtest@example.com' },
    })
    expect(versions).toEqual(['version=2', 'version=2', 'version=2'])
    expect(
      (await log({ fs, gitdir })).map(({ commit }) => commit.message)
    ).toEqual(['Added c.txt\n', 'Added b.txt\n', 'Initial commit\n'])
  })
  it('pull keeps an ignored file removed only from the index', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-pull-server.git`,
    })
    const pullMaster = () =>
      pull({
        fs,
        http,
        gitdir,
        dir,
        remote: 'origin',
        ref: 'master',
        author: { name: 'Mr. Test', email: 'mrtest@example.com' },
      })
    await pullMaster()
    await fs.write(`${dir}/.gitignore`, 'a.txt\n')
    await remove({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(`${dir}/a.txt`, 'mine\n')
    // Test
    let err = null
    try {
      // There is nothing new to fetch.
      await pullMaster()
    } catch (e) {
      err = e
    }
    expect(err && err.code).toBe(Errors.CheckoutConflictError.code)
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('mine\n')
  })
  it('pull fast-forward only', async () => {
    // Setup
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull-no-ff')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-pull-server.git`,
    })
    // Test
    await fs.write(path.join(dir, 'z.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'z.txt' })
    await commit({ fs, dir, gitdir, message: 'Added z.txt', author })
    const logs = await log({ fs, gitdir, dir, ref: 'refs/heads/master' })
    expect(logs.map(({ commit }) => commit.message)).toEqual([
      'Added z.txt\n',
      'Initial commit\n',
    ])
    let err = null
    try {
      await pull({
        fs,
        http,
        gitdir,
        dir,
        remote: 'origin',
        ref: 'refs/heads/master',
        fastForwardOnly: true,
        author: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
      })
    } catch (e) {
      err = e
    }
    expect(err.caller).toBe('git.pull')
    expect(err.code).toBe(Errors.FastForwardError.code)
  })
  it('pull no fast-forward', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull-no-ff')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-pull-server.git`,
    })
    // Test
    let logs = await log({ fs, gitdir, dir, ref: 'refs/heads/master' })
    expect(logs.map(({ commit }) => commit.message)).toEqual([
      'Initial commit\n',
    ])
    await pull({
      fs,
      http,
      gitdir,
      dir,
      remote: 'origin',
      ref: 'refs/heads/master',
      fastForward: false,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    logs = await log({ fs, gitdir, dir, ref: 'refs/heads/master' })
    const formattedLogs = logs.map(
      ({ commit }) => `${commit.message} (${commit.parent.join(' ')})`
    )
    expect(formattedLogs).toEqual([
      "Merge branch 'master' of http://localhost:8888/test-pull-server.git\n (5a8905a02e181fe1821068b8c0f48cb6633d5b81 97c024f73eaab2781bf3691597bc7c833cb0e22f)",
      'Added c.txt\n (c82587c97be8f9a10088590e06c9d0f767ed5c4a)',
      'Added b.txt\n (5a8905a02e181fe1821068b8c0f48cb6633d5b81)',
      'Initial commit\n ()',
    ])
  })
  it('pull no fast-forward leaves credentials in the remote URL out of the merge message', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull-no-ff')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://testuser:testpassword@${localhost}:8888/test-pull-server.git`,
    })
    // Test
    await pull({
      fs,
      http,
      gitdir,
      dir,
      remote: 'origin',
      ref: 'refs/heads/master',
      fastForward: false,
      author: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const logs = await log({ fs, gitdir, dir, ref: 'refs/heads/master' })
    expect(logs[0].commit.message).toEqual(
      `Merge branch 'master' of http://${localhost}:8888/test-pull-server.git\n`
    )
  })

  it('pull refuses unmerged paths before it fetches or moves the branch', async () => {
    // Setup
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-pull')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-pull-server.git`,
    })
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    // Leave conflict stages in the index from a merge of two side branches,
    // so master can still fast-forward to the server's master.
    const master = await resolveRef({ fs, gitdir, ref: 'refs/heads/master' })
    await fs.write(`${dir}/conflict.txt`, 'base\n')
    await add({ fs, dir, gitdir, filepath: 'conflict.txt' })
    const base = await commit({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/side-a',
      parent: [master],
      message: 'base',
      author,
    })
    for (const side of ['a', 'b']) {
      await fs.write(`${dir}/conflict.txt`, `${side}\n`)
      await add({ fs, dir, gitdir, filepath: 'conflict.txt' })
      await commit({
        fs,
        dir,
        gitdir,
        ref: `refs/heads/side-${side}`,
        parent: [base],
        message: side,
        author,
      })
    }
    let error = null
    try {
      await merge({
        fs,
        dir,
        gitdir,
        ours: 'side-a',
        theirs: 'side-b',
        abortOnConflict: false,
        author,
      })
    } catch (e) {
      error = e
    }
    expect(error.code).toBe(Errors.MergeConflictError.code)

    // Test
    // `git pull` fails with "Pulling is not possible because you have
    // unmerged files" (git 2.48.1).
    error = null
    try {
      await pull({
        fs,
        http,
        gitdir,
        dir,
        remote: 'origin',
        ref: 'refs/heads/master',
        author,
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.UnmergedPathsError.code)
    expect(await resolveRef({ fs, gitdir, ref: 'refs/heads/master' })).toBe(
      master
    )
    error = null
    try {
      await resolveRef({ fs, gitdir, ref: 'refs/remotes/origin/master' })
    } catch (e) {
      error = e
    }
    expect(error.code).toBe(Errors.NotFoundError.code)
  })
})
