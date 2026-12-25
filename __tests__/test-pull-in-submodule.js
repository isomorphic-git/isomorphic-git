/* eslint-env node, browser, jasmine */

import * as path from 'path'

import {
  setConfig,
  pull,
  log,
  add,
  commit,
  Errors,
  clone,
  resolveRef,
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
  it.each([{ remote: 'upstream' }, { noConfig: true }, { noCheckout: true }])(
    'pull into a clone with a filter and %j',
    async options => {
      const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-empty')
      const url = `http://${localhost}:8888/test-clone.git`
      await clone({
        fs,
        http,
        dir,
        gitdir,
        url,
        ref: 'test',
        filter: 'blob:none',
        ...options,
      })
      expect(await fs.exists(`${dir}/c.txt`)).toBe(false)
      const tokens = []
      const pullMaster = allowedRequests =>
        pull({
          fs,
          http: {
            request: async request => {
              if (allowedRequests-- === 0) throw new Error('offline')
              tokens.push(request.headers?.['x-test'])
              if (request.method === 'GET') {
                expect(request.headers?.accept).toBeUndefined()
              }
              return http.request(request)
            },
          },
          headers: { 'x-test': 'token' },
          dir,
          gitdir,
          url: options.noConfig ? url : undefined,
          ref: 'test',
          remoteRef: 'master',
          author: { name: 'Mr. Test', email: 'mrtest@example.com' },
        })
      const oid = await resolveRef({ fs, gitdir, ref: 'test' })
      for (let n = 1; ; n++) {
        const error = await pullMaster(n).catch(err => err)
        if (!error) break
        expect(error.message).toBe('offline')
        expect(await resolveRef({ fs, gitdir, ref: 'test' })).toBe(oid)
      }
      expect(await fs.exists(`${dir}/c.txt`)).toBe(true)
      expect(tokens).toEqual(tokens.map(() => 'token'))
    }
  )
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
})
