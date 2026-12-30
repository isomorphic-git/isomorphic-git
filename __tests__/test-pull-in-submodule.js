/* eslint-env node, browser, jasmine */

import * as path from 'path'

import {
  addRemote,
  setConfig,
  pull,
  readCommit,
  readTree,
  writeTree,
  log,
  add,
  commit,
  remove,
  Errors,
  clone,
  resolveRef,
} from 'isomorphic-git'
import http from 'isomorphic-git/http'
import { collect } from 'isomorphic-git/internal-apis'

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
  it('pull with a merge into a clone with a filter', async () => {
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
    })
    const author = { name: 'Mr. Test', email: 'mrtest@example.com' }
    const base = await resolveRef({ fs, gitdir, ref: 'test' })
    const master = await readCommit({
      fs,
      gitdir,
      oid: await resolveRef({ fs, gitdir, ref: 'origin/master' }),
    })
    const { tree } = await readTree({ fs, gitdir, oid: master.oid })
    const oid = await commit({
      fs,
      gitdir,
      ref: 'refs/heads/local',
      parent: [base],
      tree: await writeTree({
        fs,
        gitdir,
        tree: tree.filter(({ path }) => path !== 'b.txt'),
      }),
      message: 'Add only c.txt',
      author,
    })
    // On the server, `test` is now the commit that adds only b.txt
    const [theirs] = master.commit.parent
    const pullTest = allowedRequests =>
      pull({
        fs,
        http: {
          request: async request => {
            if (allowedRequests-- === 0) throw new Error('offline')
            const response = await http.request(request)
            if (request.method !== 'GET') return response
            const body = Buffer.from(await collect(response.body))
            const refs = body.toString('utf8').replace(base, theirs)
            return {
              ...response,
              body: (async function* () {
                yield Buffer.from(refs)
              })(),
            }
          },
        },
        dir,
        gitdir,
        ref: 'local',
        remoteRef: 'test',
        author,
      })
    for (let n = 1; ; n++) {
      const error = await pullTest(n).catch(err => err)
      if (!error) break
      expect(error.message).toBe('offline')
      expect(await resolveRef({ fs, gitdir, ref: 'local' })).toBe(oid)
    }
    const [merge] = await log({ fs, gitdir, ref: 'local', depth: 1 })
    expect(merge.commit.parent).toEqual([oid, theirs])
    expect(await fs.exists(`${dir}/b.txt`)).toBe(true)
    expect(await fs.exists(`${dir}/c.txt`)).toBe(true)
  })
  it('pull sends headers only to the URL of its first request', async () => {
    const { fs, gitdir, dir } = await makeFixtureAsSubmodule('test-empty')
    const url = `http://${localhost}:8888/test-clone.git`
    const otherHost = localhost === '127.0.0.1' ? 'localhost' : '127.0.0.1'
    const newUrl = `http://${otherHost}:8888/test-clone.git`
    await clone({
      fs,
      http,
      dir,
      gitdir,
      url,
      ref: 'test',
      filter: 'blob:none',
      noCheckout: true,
    })
    const tokens = { [url]: new Set(), [newUrl]: new Set() }
    await pull({
      fs,
      http: {
        request: async request => {
          const repo = request.url.startsWith(newUrl) ? newUrl : url
          tokens[repo].add(request.headers?.['x-test'])
          await addRemote({
            fs,
            gitdir,
            remote: 'origin',
            url: newUrl,
            force: true,
          })
          return http.request(request)
        },
      },
      headers: { 'x-test': 'token' },
      dir,
      gitdir,
      ref: 'test',
      author: { name: 'Mr. Test', email: 'mrtest@example.com' },
    })
    expect(tokens[url]).toEqual(new Set(['token']))
    expect(tokens[newUrl]).toEqual(new Set([undefined]))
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
})
