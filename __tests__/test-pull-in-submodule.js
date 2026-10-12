/* eslint-env node, browser, jasmine */

import * as path from 'path'

import {
  setConfig,
  pull,
  log,
  add,
  commit,
  remove,
  init,
  addRemote,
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
  it('pull refuses to merge unrelated histories', async () => {
    // Setup
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: -0,
    }
    const { fs, gitdir, dir } =
      await makeFixtureAsSubmodule('tmp-pull-unrelated')
    await init({ fs, dir, gitdir })
    await addRemote({
      fs,
      gitdir,
      remote: 'origin',
      url: `http://${localhost}:8888/test-pull-server.git`,
    })
    await fs.write(path.join(dir, 'z.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'z.txt' })
    await commit({ fs, dir, gitdir, message: 'Added z.txt', author })
    // Test
    // fastForwardOnly is what fastForward uses. git pull --ff-only says
    // "Not possible to fast-forward" here instead.
    for (const fastForwardOnly of [false, true]) {
      let err = null
      try {
        await pull({
          fs,
          http,
          gitdir,
          dir,
          remote: 'origin',
          ref: 'refs/heads/master',
          fastForwardOnly,
          author,
        })
      } catch (e) {
        err = e
      }
      expect(err).not.toBeNull()
      expect(err.caller).toBe('git.pull')
      expect(err.code).toBe(Errors.UnrelatedHistoriesError.code)
      expect(err.data).toEqual({
        ours: 'master',
        theirs: await resolveRef({
          fs,
          gitdir,
          ref: 'refs/remotes/origin/master',
        }),
        shallow: false,
      })
    }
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
})
