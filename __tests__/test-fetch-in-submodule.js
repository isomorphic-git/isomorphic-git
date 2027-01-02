/* eslint-env node, browser, jasmine */
import {
  Errors,
  setConfig,
  fetch,
  init,
  listBranches,
  listTags,
  resolveRef,
  addRemote,
  listRefs,
  log,
  readObject,
  writeObject,
  writeRef,
} from 'isomorphic-git'
import http from 'isomorphic-git/http'
import { collect, sleep } from 'isomorphic-git/internal-apis'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

// this is so it works with either Node local tests or Browser WAN tests
const localhost =
  typeof window === 'undefined' ? '127.0.0.1' : window.location.hostname

describe('fetch', () => {
  it('fetch (from Github)', async () => {
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Smoke Test
    await fetch({
      fs,
      http,
      gitdir,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    expect(
      await fs.exists(
        `${gitdirsmfullpath}/refs/remotes/origin/test-branch-shallow-clone`
      )
    ).toBe(true)
    expect(
      await fs.exists(`${gitdirsmfullpath}/refs/remotes/origin/master`)
    ).toBe(false)
  })

  it('shallow fetch (from Github)', async () => {
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    const output = []
    const progress = []
    // Test
    await fetch({
      fs,
      http,
      gitdir,
      onMessage: async x => {
        output.push(x)
      },
      onProgress: async y => {
        progress.push(y)
      },
      depth: 1,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    await sleep(1000) // seems to be a problem spot
    expect(await fs.exists(`${gitdirsmfullpath}/shallow`)).toBe(true)
    // expect(output[0]).toEqual('Counting objects: 551, done.') // No longer reliable. New message seen was "Enumerating objects: 551, done."
    expect(output[output.length - 1].split(' ')[1]).toEqual('551')
    let shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString(
      'utf8'
    )
    expect(shallow === '92e7b4123fbf135f5ffa9b6fe2ec78d07bbc353e\n').toBe(true)
    // Now test deepen
    await fetch({
      fs,
      http,
      gitdir,
      depth: 2,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    await sleep(1000) // seems to be a problem spot
    shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString('utf8')
    expect(shallow === '86ec153c7b48e02f92930d07542680f60d104d31\n').toBe(true)
  })

  it('throws UnknownTransportError if using shorter scp-like syntax', async () => {
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    let err
    try {
      await fetch({
        fs,
        http,
        gitdir,
        depth: 1,
        singleBranch: true,
        remote: 'ssh',
        ref: 'test-branch-shallow-clone',
      })
    } catch (e) {
      err = e
    }
    expect(err).toBeDefined()
    expect(err.code).toEqual(Errors.UnknownTransportError.code)
  })

  it('the SSH -> HTTPS UnknownTransportError suggestion feature', async () => {
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    let err
    try {
      await fetch({
        fs,
        http,
        gitdir,
        depth: 1,
        singleBranch: true,
        remote: 'ssh',
        ref: 'test-branch-shallow-clone',
      })
    } catch (e) {
      err = e
    }
    expect(err).toBeDefined()
    expect(err.code).toBe(Errors.UnknownTransportError.code)
    expect(err.data.suggestion).toBe(
      'https://github.com/isomorphic-git/isomorphic-git.git'
    )
  })

  it('shallow fetch single commit by hash (from Github)', async () => {
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    await fetch({
      fs,
      http,
      gitdir,
      singleBranch: true,
      remote: 'origin',
      depth: 1,
      ref: '36d201c8fea9d87128e7fccd32c21643f355540d',
    })
    expect(await fs.exists(`${gitdirsmfullpath}/shallow`)).toBe(true)
    const shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString(
      'utf8'
    )
    expect(shallow).toEqual('36d201c8fea9d87128e7fccd32c21643f355540d\n')
  })

  it('shallow fetch since (from Github)', async () => {
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    await fetch({
      fs,
      http,
      gitdir,
      since: new Date(1506571200000),
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    expect(await fs.exists(`${gitdirsmfullpath}/shallow`)).toBe(true)
    const shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString(
      'utf8'
    )
    expect(shallow).toEqual('36d201c8fea9d87128e7fccd32c21643f355540d\n')
  })

  it('shallow fetch exclude (from Github)', async () => {
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    await fetch({
      fs,
      http,
      gitdir,
      exclude: ['v0.0.5'],
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    expect(await fs.exists(`${gitdirsmfullpath}/shallow`)).toBe(true)
    const shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString(
      'utf8'
    )
    expect(shallow).toEqual('0094dadf9804971c851e99b13845d10c8849db12\n')
  })

  it('shallow fetch relative (from Github)', async () => {
    const { fs, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-cors')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    await fetch({
      fs,
      http,
      gitdir,
      depth: 1,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    expect(await fs.exists(`${gitdirsmfullpath}/shallow`)).toBe(true)
    let shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString(
      'utf8'
    )
    expect(shallow).toEqual('92e7b4123fbf135f5ffa9b6fe2ec78d07bbc353e\n')
    // Now test deepen
    await fetch({
      fs,
      http,
      gitdir,
      relative: true,
      depth: 1,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch-shallow-clone',
    })
    await sleep(1000) // seems to be a problem spot
    shallow = (await fs.read(`${gitdirsmfullpath}/shallow`)).toString('utf8')
    expect(shallow).toEqual('86ec153c7b48e02f92930d07542680f60d104d31\n')
  })

  it('errors if missing refspec', async () => {
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-issue-84')
    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })
    // Test
    let err = null
    try {
      await fetch({
        fs,
        http,
        gitdir,
        since: new Date(1506571200000),
        singleBranch: true,
        remote: 'origin',
        ref: 'test-branch-shallow-clone',
      })
    } catch (e) {
      err = e
    }
    expect(err).toBeDefined()
    expect(err instanceof Errors.NoRefspecError).toBe(true)
  })

  it('fetch with a url saves the branches of a remote that is not in the config', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'test-fetch-without-config'
    )
    await init({ fs, dir, gitdir, noConfig: true })
    // Test
    await fetch({
      fs,
      http,
      dir,
      gitdir,
      remote: 'upstream',
      url: `http://${localhost}:8888/test-clone.git`,
    })
    expect(
      await resolveRef({ fs, gitdir, ref: 'refs/remotes/upstream/master' })
    ).toBe('97c024f73eaab2781bf3691597bc7c833cb0e22f')
    expect(
      await resolveRef({ fs, gitdir, ref: 'refs/remotes/upstream/HEAD' })
    ).toBe('97c024f73eaab2781bf3691597bc7c833cb0e22f')
    expect(await fs.exists(`${gitdirsmfullpath}/config`)).toBe(false)
  })

  it('fetch with a url errors if the remote is in the config without a fetch refspec', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
      'test-fetch-without-config'
    )
    const url = `http://${localhost}:8888/test-clone.git`
    await init({ fs, dir, gitdir })
    await setConfig({ fs, gitdir, path: 'remote.origin.url', value: url })
    // Test
    let err = null
    try {
      await fetch({ fs, http, dir, gitdir, remote: 'origin', url })
    } catch (e) {
      err = e
    }
    expect(err instanceof Errors.NoRefspecError).toBe(true)
  })

  for (const header of [
    '[remote "origin"]',
    '[Remote "origin"]',
    '[remote.origin]',
  ]) {
    it(`fetch with a url uses the fetch refspec of a remote in the config as ${header}`, async () => {
      // Setup
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-fetch-without-config')
      await init({ fs, dir, gitdir })
      const config = await fs.read(`${gitdirsmfullpath}/config`, 'utf8')
      await fs.write(
        `${gitdirsmfullpath}/config`,
        `${config}${header}\n\tfetch = +refs/heads/master:refs/remotes/origin/master\n`
      )
      // Test
      await fetch({
        fs,
        http,
        dir,
        gitdir,
        remote: 'origin',
        url: `http://${localhost}:8888/test-clone.git`,
      })
      expect(await listBranches({ fs, gitdir, remote: 'origin' })).toEqual([
        'HEAD',
        'master',
      ])
    })
  }

  it('fetch empty repository from git-http-mock-server', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await fetch({
      fs,
      http,
      dir,
      gitdir,
      depth: 1,
      url: `http://${localhost}:8888/test-empty.git`,
    })
    expect(await fs.exists(`${dir}`)).toBe(true)
    expect(await fs.exists(`${gitdirsmfullpath}/HEAD`)).toBe(true)
    expect(
      (await fs.read(`${gitdirsmfullpath}/HEAD`)).toString('utf-8').trim()
    ).toEqual('ref: refs/heads/master')
    expect(await fs.exists(`${gitdirsmfullpath}/refs/heads/master`)).toBe(false)
  })

  it('fetch --prune from git-http-mock-server', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-client')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-fetch-server.git`,
    })
    expect(
      await fs.exists(`${gitdirsmfullpath}/refs/remotes/origin/test-prune`)
    ).toBe(true)
    const { pruned } = await fetch({
      fs,
      http,
      dir,
      gitdir,
      depth: 1,
      prune: true,
    })
    expect(pruned).toEqual(['refs/remotes/origin/test-prune'])
    expect(
      await fs.exists(`${gitdirsmfullpath}/refs/remotes/origin/test-prune`)
    ).toBe(false)
  })

  it('fetch --prune keeps the refs that the remote has', async () => {
    for (const singleBranch of [true, false]) {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-fetch-client')
      await setConfig({
        fs,
        gitdir,
        path: 'remote.origin.url',
        value: `http://${localhost}:8888/test-fetch-server.git`,
      })
      await setConfig({
        fs,
        gitdir,
        path: 'remote.origin.fetch',
        value: '+refs/tags/*:refs/tags/*',
        append: true,
      })
      const { pruned } = await fetch({
        fs,
        http,
        dir,
        gitdir,
        depth: 1,
        singleBranch,
        prune: true,
      })
      expect(pruned).toEqual([
        'refs/remotes/origin/test-prune',
        'refs/tags/v1.0.0-beta1',
      ])
      expect(
        await fs.exists(`${gitdirsmfullpath}/refs/remotes/origin/test`)
      ).toBe(true)
      expect(await fs.exists(`${gitdirsmfullpath}/refs/tags/v1.0.0`)).toBe(true)
    }
  })

  it('fetch --prune-tags from git-http-mock-server', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-fetch-client')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-fetch-server.git`,
    })
    expect(await fs.exists(`${gitdirsmfullpath}/refs/tags/v1.0.0-beta1`)).toBe(
      true
    )
    const oldValue = await fs.read(
      `${gitdirsmfullpath}/refs/tags/v1.0.0`,
      'utf8'
    )
    try {
      await fetch({
        fs,
        http,
        dir,
        gitdir,
        depth: 1,
        tags: true,
        pruneTags: true,
      })
    } catch (err) {
      // shrug
    }
    // assert that tag was deleted
    expect(await fs.exists(`${gitdirsmfullpath}/refs/tags/v1.0.0-beta1`)).toBe(
      false
    )
    // assert that tags was force-updated
    const newValue = await fs.read(
      `${gitdirsmfullpath}/refs/tags/v1.0.0`,
      'utf8'
    )
    expect(oldValue).not.toEqual(newValue)
  })

  it('fetch --prune-tags without tags updates the tags that the remote has', async () => {
    const { fs, dir, gitdir } =
      await makeFixtureAsSubmodule('test-fetch-client')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://${localhost}:8888/test-fetch-server.git`,
    })
    await fetch({
      fs,
      http,
      dir,
      gitdir,
      depth: 1,
      pruneTags: true,
    })
    expect(await listTags({ fs, gitdir })).toEqual(['v1.0.0'])
    expect(await resolveRef({ fs, gitdir, ref: 'refs/tags/v1.0.0' })).toEqual(
      '97c024f73eaab2781bf3691597bc7c833cb0e22f'
    )
  })

  it('fetch --prune-tags takes only a tag that was asked for as the default branch', async () => {
    // The server has a detached HEAD, on the commit of the tag v1.0.0.
    const tagged = '97c024f73eaab2781bf3691597bc7c833cb0e22f'
    const other = '5a8905a02e181fe1821068b8c0f48cb6633d5b81'
    for (const { master, tags, ref, defaultBranch } of [
      { master: tagged, ref: 'test', defaultBranch: 'refs/heads/master' },
      { master: other, defaultBranch: undefined },
      { master: other, tags: true, defaultBranch: 'refs/tags/v1.0.0' },
      { master: other, ref: 'v1.0.0', defaultBranch: 'refs/tags/v1.0.0' },
    ]) {
      const { fs, dir, gitdir } =
        await makeFixtureAsSubmodule('test-fetch-client')
      await setConfig({
        fs,
        gitdir,
        path: 'remote.origin.url',
        value: `http://${localhost}:8888/test-fetch-server.git`,
      })
      const detachedHttp = {
        request: async request => {
          const response = await http.request(request)
          if (request.method !== 'GET') return response
          const refs = Buffer.from(await collect(response.body))
            .toString()
            .replace('symref=', 'unused=')
            .replace(
              `${tagged} refs/heads/master`,
              `${master} refs/heads/master`
            )
          const body = async function* () {
            yield Buffer.from(refs)
          }
          return { ...response, body: body() }
        },
      }
      const result = await fetch({
        fs,
        http: detachedHttp,
        dir,
        gitdir,
        depth: 1,
        ref,
        tags,
        pruneTags: true,
      })
      expect(result.defaultBranch).toBe(defaultBranch)
    }
  })

  it('fetch leaves credentials in the remote URL out of fetchHeadDescription', async () => {
    const { fs, dir, gitdir } =
      await makeFixtureAsSubmodule('test-fetch-client')
    await setConfig({
      fs,
      gitdir,
      path: 'remote.origin.url',
      value: `http://testuser:testpassword@${localhost}:8888/test-fetch-server.git`,
    })
    const { fetchHeadDescription } = await fetch({
      fs,
      http,
      dir,
      gitdir,
      depth: 1,
      singleBranch: true,
    })
    expect(fetchHeadDescription).toEqual(
      `branch 'master' of http://${localhost}:8888/test-fetch-server.git`
    )
  })

  it('fetch leaves credentials in the url argument out of fetchHeadDescription', async () => {
    const { fs, dir, gitdir } =
      await makeFixtureAsSubmodule('test-fetch-client')
    for (const url of [
      `http://testtoken@${localhost}:8888/test-fetch-server.git`,
      `http://testuser:testpassword@${localhost}:8888/test-fetch-server.git`,
    ]) {
      const { fetchHeadDescription } = await fetch({
        fs,
        http,
        dir,
        gitdir,
        url,
        depth: 1,
        singleBranch: true,
      })
      expect(fetchHeadDescription).not.toContain('testtoken')
      expect(fetchHeadDescription).not.toContain('testpassword')
    }
  })

  describe('with protocol version 2', () => {
    const url = `http://${localhost}:8888/test-listServerRefs.git`

    const fetchWith = async ({
      request = http.request,
      remoteUrl = url,
      fetchedBefore = false,
      ...options
    }) => {
      const { fs, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-empty')
      await init({ fs, gitdir, bare: true })
      await addRemote({ fs, gitdir, remote: 'origin', url: remoteUrl })
      if (fetchedBefore) await fetch({ fs, http, gitdir, tags: true })
      const sent = []
      let received = ''
      const { defaultBranch, fetchHead, fetchHeadDescription, pruned } =
        await fetch({
          fs,
          http: /** @type {any} */ ({
            request: async args => {
              sent.push(args.headers['Git-Protocol'])
              const response = await request(args)
              const chunks = []
              for await (const chunk of response.body ?? []) chunks.push(chunk)
              received += Buffer.concat(chunks).toString('utf8')
              return { ...response, body: chunks }
            },
          }),
          gitdir,
          ...options,
        })
      const refs = {}
      for (const filepath of ['refs/remotes', 'refs/tags']) {
        for (const name of await listRefs({ fs, gitdir, filepath })) {
          const ref = `${filepath}/${name}`
          refs[ref] = await fs.read(`${gitdirsmfullpath}/${ref}`, 'utf8')
        }
      }
      return {
        sent,
        received,
        result: {
          defaultBranch,
          fetchHead,
          fetchHeadDescription,
          pruned,
          refs,
        },
        commits: await log({ fs, gitdir, ref: String(fetchHead) }),
      }
    }

    it.each([
      {},
      { tags: true },
      { singleBranch: true },
      { ref: 'test', singleBranch: true },
      { ref: 'symbol', depth: 1 },
    ])('fetches the same as with version 1: %j', async options => {
      const v1 = await fetchWith({ ...options, protocolVersion: 1 })
      const v2 = await fetchWith({ ...options, protocolVersion: 2 })
      expect(v2.sent).toEqual(['version=2', 'version=2', 'version=2'])
      expect(v2.result).toEqual(v1.result)
      expect(v2.commits).toEqual(v1.commits)
    })

    it.each([
      [{ ref: 'test', singleBranch: true }, 'refs/heads/symbol'],
      [{ tags: true, singleBranch: true }, 'refs/tags/test'],
    ])('gets only the refs that it needs: %j', async (options, other) => {
      const v1 = await fetchWith({ ...options, protocolVersion: 1 })
      expect(v1.received).toContain(other)
      const v2 = await fetchWith({ ...options, protocolVersion: 2 })
      expect(v2.received).not.toContain(other)
    })

    it.each([
      [{ prune: true, singleBranch: true }, 'refs/heads/test'],
      [{ pruneTags: true }, 'refs/tags/test'],
    ])('compares with all refs of the server: %j', async (options, other) => {
      const repeated = { ...options, fetchedBefore: true }
      const v1 = await fetchWith({ ...repeated, protocolVersion: 1 })
      const v2 = await fetchWith({ ...repeated, protocolVersion: 2 })
      expect(v2.received).toContain(other)
      expect(v2.result).toEqual(v1.result)
    })

    it('finds the default branch if the server has a detached HEAD', async () => {
      const { result } = await fetchWith({
        remoteUrl: `http://${localhost}:8888/test-detachedHead.git`,
        singleBranch: true,
        protocolVersion: 2,
      })
      expect(result.defaultBranch).toBe('refs/heads/master')
    })

    it('errors if the ref is missing and no other ref matches', async () => {
      const request = args => {
        const body = args.body?.map(line =>
          Buffer.from(
            Buffer.from(line).toString().replace('prefix HEAD', 'prefix NONE')
          )
        )
        return http.request({ ...args, body })
      }
      await expect(
        fetchWith({
          ref: 'missing',
          singleBranch: true,
          protocolVersion: 2,
          request,
        })
      ).rejects.toThrow('Could not find missing')
    })

    it.each([
      ['breaks', 'aborted'],
      ['ends early', 'flush-pkt'],
    ])('does not prune if the list of refs %s', async (end, message) => {
      const { fs, gitdir } = await makeFixtureAsSubmodule('test-empty')
      await init({ fs, gitdir, bare: true })
      await addRemote({ fs, gitdir, remote: 'origin', url })
      const prune = http =>
        fetch({ fs, http, gitdir, prune: true, protocolVersion: 2 })
      await prune(http)
      const filepath = 'refs/remotes/origin'
      const refs = await listRefs({ fs, gitdir, filepath })

      let requests = 0
      const request = async args => {
        const response = await http.request(args)
        requests += 1
        if (requests !== 2) return response
        const chunks = []
        for await (const chunk of response.body ?? []) chunks.push(chunk)
        const list = Buffer.concat(chunks)
        const body = (async function* () {
          yield list.subarray(0, list.indexOf('\n') + 1)
          if (end === 'breaks') throw new Error(message)
        })()
        return { ...response, body }
      }
      await expect(prune({ request })).rejects.toThrow(message)
      expect(await listRefs({ fs, gitdir, filepath })).toEqual(refs)
    })

    it('does not change the headers object of the caller', async () => {
      const headers = { 'X-Test': '1' }
      await fetchWith({ headers, protocolVersion: 2 })
      expect(headers).toEqual({ 'X-Test': '1' })
    })

    it('uses version 1 if the server does not know version 2', async () => {
      const v1 = await fetchWith({ protocolVersion: 1 })
      const fallback = await fetchWith({
        protocolVersion: 2,
        request: ({ headers, ...args }) => {
          const others = { ...headers }
          delete others['Git-Protocol']
          return http.request({ ...args, headers: others })
        },
      })
      expect(fallback.sent).toEqual(['version=2', undefined])
      expect(fallback.result).toEqual(v1.result)
    })
  })

  it('a shallow fetch that fails part way leaves .git/shallow as it was', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const url = `http://${localhost}:8888/test-fetch-server.git`
    await fetch({ fs, http, dir, gitdir, url, depth: 1, singleBranch: true })
    expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toEqual(
      '97c024f73eaab2781bf3691597bc7c833cb0e22f\n'
    )
    // The server's reply is cut off in the middle of the packfile.
    const cutShortHttp = {
      request() {
        return http.request.apply(null, arguments).then(async response => {
          if (
            response.headers['content-type'] ===
            'application/x-git-upload-pack-result'
          ) {
            const chunks = []
            for await (const chunk of response.body) chunks.push(chunk)
            const body = Buffer.concat(chunks)
            const cut = body.indexOf('PACK') + 20
            response.body = [body.slice(0, cut)].values()
          }
          return response
        })
      },
    }
    let error
    try {
      await fetch({
        fs,
        http: cutShortHttp,
        dir,
        gitdir,
        url,
        depth: 2,
        singleBranch: true,
      })
    } catch (e) {
      error = e
    }
    expect(error).toBeDefined()
    expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toEqual(
      '97c024f73eaab2781bf3691597bc7c833cb0e22f\n'
    )
    // The same deepen succeeds when the reply is complete.
    await fetch({ fs, http, dir, gitdir, url, depth: 2, singleBranch: true })
    expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toEqual(
      'c82587c97be8f9a10088590e06c9d0f767ed5c4a\n'
    )
  })

  it('a fetch keeps .git/shallow changes another fetch made during its download', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const url = `http://${localhost}:8888/test-fetch-server.git`
    await fetch({ fs, http, dir, gitdir, url, depth: 1, singleBranch: true })
    // Fetch A's reply is held back until fetch B is done.
    let reached = () => {}
    let release = () => {}
    const atGate = new Promise(resolve => {
      reached = () => resolve(undefined)
    })
    const gate = new Promise(resolve => {
      release = () => resolve(undefined)
    })
    const gatedHttp = {
      request() {
        return http.request.apply(null, arguments).then(async response => {
          if (
            response.headers['content-type'] ===
            'application/x-git-upload-pack-result'
          ) {
            reached()
            await gate
          }
          return response
        })
      },
    }
    const a = fetch({
      fs,
      http: gatedHttp,
      dir,
      gitdir,
      url,
      ref: 'test',
      singleBranch: true,
    })
    await atGate
    // Fetch B deepens master while A is downloading.
    await fetch({ fs, http, dir, gitdir, url, depth: 2, singleBranch: true })
    release()
    await a
    // B replaced 97c024f with c82587c, and A stored the parent of c82587c.
    expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toBeNull()
    const commits = await log({ fs, gitdir, ref: 'refs/remotes/origin/master' })
    expect(commits.length).toBe(3)
  })

  it('a shallower fetch keeps the history a deeper fetch stored during its download', async () => {
    const url = `http://${localhost}:8888/test-fetch-server.git`
    for (const { start, deeper } of [
      // B deepens a shallow repository further.
      { start: 1, deeper: 3 },
      // B fetches the whole history into an empty repository, so it leaves
      // .git/shallow as it was: absent.
      { start: undefined, deeper: undefined },
    ]) {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-empty')
      if (start) {
        await fetch({
          fs,
          http,
          dir,
          gitdir,
          url,
          depth: start,
          singleBranch: true,
        })
      }
      // Fetch A waits at its packfile write until fetch B is done.
      let reached = () => {}
      let release = () => {}
      const atGate = new Promise(resolve => {
        reached = () => resolve(undefined)
      })
      const gate = new Promise(resolve => {
        release = () => resolve(undefined)
      })
      const gatedFs = Object.create(fs)
      gatedFs.write = async function (filepath, ...rest) {
        if (filepath.endsWith('.pack')) {
          reached()
          await gate
        }
        return fs.write(filepath, ...rest)
      }
      const a = fetch({
        fs: gatedFs,
        http,
        dir,
        gitdir,
        url,
        depth: 2,
        singleBranch: true,
      })
      await atGate
      await fetch({
        fs,
        http,
        dir,
        gitdir,
        url,
        depth: deeper,
        singleBranch: true,
      })
      release()
      await a
      expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toBeNull()
      const commits = await log({
        fs,
        gitdir,
        ref: 'refs/remotes/origin/master',
      })
      expect(commits.length).toBe(3)
    }
  })

  it('a fetch of the whole history is not cut by a shallower fetch during its download', async () => {
    const url = `http://${localhost}:8888/test-fetch-server.git`
    for (const heldBack of ['.pack', '.idx']) {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-empty')
      let reached = () => {}
      let release = () => {}
      const atGate = new Promise(resolve => {
        reached = () => resolve(undefined)
      })
      const gate = new Promise(resolve => {
        release = () => resolve(undefined)
      })
      const gatedFs = Object.create(fs)
      gatedFs.write = async function (filepath, ...rest) {
        if (filepath.endsWith(heldBack)) {
          reached()
          await gate
        }
        return fs.write(filepath, ...rest)
      }
      const args = { http, dir, gitdir, url, singleBranch: true }
      const whole = fetch({ ...args, fs: gatedFs })
      await atGate
      await fetch({ ...args, fs, depth: 1 })
      release()
      await whole
      expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toBeNull()
      const commits = await log({
        fs,
        gitdir,
        ref: 'refs/remotes/origin/master',
      })
      expect(commits.length).toBe(3)
    }
  })

  it('a shallow commit that is missing does not cut a fetch when a pack index is broken', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const url = `http://${localhost}:8888/test-fetch-server.git`
    await fs.write(
      `${gitdirsmfullpath}/shallow`,
      '97c024f73eaab2781bf3691597bc7c833cb0e22f\n'
    )
    // Left by fetches that stopped while they wrote the index
    const packs = `${gitdirsmfullpath}/objects/pack`
    await fs.write(`${packs}/pack-${'0'.repeat(40)}.idx`, '')
    const cutOff = Buffer.from('ff744f6300000002', 'hex')
    await fs.write(`${packs}/pack-${'f'.repeat(40)}.idx`, cutOff)
    await fetch({ fs, http, dir, gitdir, url, singleBranch: true })
    expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toBeNull()
    const commits = await log({ fs, gitdir, ref: 'refs/remotes/origin/master' })
    expect(commits.length).toBe(3)
  })

  it('a fetch does not lose the history below a shallow commit whose pack index cannot be read', async () => {
    const url = `http://${localhost}:8888/test-fetch-server.git`
    const ref = 'refs/remotes/origin/master'
    const tip = '97c024f73eaab2781bf3691597bc7c833cb0e22f'
    const boundary = 'c82587c97be8f9a10088590e06c9d0f767ed5c4a'
    for (const { name, times, moves, told } of [
      { name: 'one read fails', times: 1, told: true },
      {
        name: 'git gc moves it to another pack',
        times: 1,
        moves: true,
        told: true,
      },
      { name: 'every read fails', times: Infinity, told: false },
    ]) {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-empty')
      const args = { dir, gitdir, url, singleBranch: true }
      await fetch({ ...args, fs, http, depth: 2 })
      // The tip is readable without the index.
      const { object } = await readObject({
        fs,
        gitdir,
        oid: tip,
        format: 'content',
      })
      await writeObject({
        fs,
        gitdir,
        type: 'commit',
        object,
        format: 'content',
      })
      const failingFs = Object.create(fs)
      let failed = 0
      failingFs.read = async (filepath, ...rest) => {
        if (filepath.endsWith('.idx') && failed < times) {
          failed++
          if (!moves) throw new Error('EIO')
          const moved = `${gitdirsmfullpath}/objects/pack/pack-${'e'.repeat(40)}`
          for (const extension of ['.pack', '.idx']) {
            const old = filepath.replace(/\.idx$/, extension)
            await fs.write(`${moved}${extension}`, await fs.read(old))
            await fs.rm(old)
          }
        }
        return fs.read(filepath, ...rest)
      }
      let sent = ''
      const recordingHttp = {
        async request(request) {
          if (request.body) {
            const body = Buffer.from(await collect(request.body))
            sent += body.toString('utf8')
            request = { ...request, body: [body] }
          }
          return http.request(request)
        },
      }
      await fetch({
        ...args,
        fs: failingFs,
        http: recordingHttp,
        ref,
        remoteRef: 'master',
        cache: {},
      })
      expect(failed).toBeGreaterThan(0)
      // The server leaves out what a `have` covers, so a `have` is safe only
      // if the server knows where the history here ends.
      expect({
        name,
        shallow: sent.includes(`shallow ${boundary}`),
        have: sent.includes(`have ${tip}`),
      }).toEqual({ name, shallow: told, have: told })
      const commits = await log({ fs, gitdir, ref })
      expect(commits.length).toBe(2)
    }
  })

  it('a fetch repairs the empty pack index of a fetch that stopped', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const url = `http://${localhost}:8888/test-fetch-server.git`
    const args = { fs, http, dir, gitdir, url, singleBranch: true }
    await fetch(args)
    const packs = await fs.readdir(`${gitdirsmfullpath}/objects/pack`)
    const index = packs.find(name => name.endsWith('.idx'))
    await fs.write(`${gitdirsmfullpath}/objects/pack/${index}`, '')
    await fs.rm(`${gitdirsmfullpath}/refs/remotes/origin/master`)
    // Left by another fetch that stopped
    await fs.write(
      `${gitdirsmfullpath}/shallow`,
      '97c024f73eaab2781bf3691597bc7c833cb0e22f\n'
    )
    const cache = {}
    await fetch({ ...args, cache })
    // It is the same pack again.
    expect(await fs.readdir(`${gitdirsmfullpath}/objects/pack`)).toEqual(packs)
    expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toBeNull()
    const ref = 'refs/remotes/origin/master'
    expect((await log({ fs, gitdir, ref, cache })).length).toBe(3)
  })

  describe('that stops part way', () => {
    const url = `http://${localhost}:8888/test-fetch-server.git`
    const ref = 'refs/remotes/origin/master'
    // From the nth write of a file that `matches`, every write fails, as when
    // the tab closes.
    const stopAt = (fs, nth, matches = _ => true) => {
      const stopped = Object.create(fs)
      let writes = 0
      for (const method of ['write', 'rm']) {
        stopped[method] = async (filepath, ...rest) => {
          if (writes < nth && matches(filepath)) writes++
          if (writes >= nth) throw new Error('stopped')
          return fs[method](filepath, ...rest)
        }
      }
      return stopped
    }

    const nothing = async _ => {}
    for (const { name, prepare, depth, singleBranch } of [
      { name: 'of a new branch', prepare: nothing, singleBranch: true },
      { name: 'of all branches', prepare: nothing, singleBranch: false },
      {
        name: 'of a new branch with a depth',
        prepare: nothing,
        depth: 2,
        singleBranch: true,
      },
      {
        name: 'of a branch fetched before',
        prepare: async args => {
          await fetch({ ...args, ref: 'test' })
          const value = '5a8905a02e181fe1821068b8c0f48cb6633d5b81'
          await writeRef({ fs: args.fs, gitdir: args.gitdir, ref, value })
        },
        singleBranch: true,
      },
      {
        name: 'that deepens',
        prepare: async args => {
          await fetch({ ...args, depth: 1 })
        },
        depth: 2,
        singleBranch: true,
      },
    ]) {
      it(`leaves a repository that works, and that the next fetch completes: ${name}`, async () => {
        const run = async stopNth => {
          const { fs, dir, gitdir, gitdirsmfullpath } =
            await makeFixtureAsSubmodule('test-empty')
          const args = { http, dir, gitdir, url, singleBranch }
          const read = async () => {
            // Every ref that is here has its history.
            const filepath = 'refs/remotes/origin'
            for (const name of await listRefs({ fs, gitdir, filepath })) {
              await log({ fs, gitdir, ref: `${filepath}/${name}` })
            }
            const oid = await resolveRef({ fs, gitdir, ref }).catch(() => null)
            const commits = oid ? await log({ fs, gitdir, ref }) : []
            return { oid, commits: commits.map(({ oid }) => oid) }
          }
          await prepare({ ...args, fs })
          const before = await read()
          const stopped = await fetch({
            ...args,
            fs: stopAt(fs, stopNth),
            depth,
          }).then(
            () => false,
            () => true
          )
          const between = await read()
          await fetch({ ...args, fs, depth })
          const shallow = await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')
          return { before, stopped, between, after: await read(), shallow }
        }
        const complete = await run(Infinity)
        expect(complete.stopped).toBe(false)
        expect(complete.after.commits.length).toBe(depth ?? 3)
        let nth = 1
        for (; ; nth++) {
          const { before, stopped, between, after, shallow } = await run(nth)
          if (!stopped) break
          // Nothing changed yet, or the fetch had only refs left to write.
          expect([before, complete.after]).toContainEqual(between)
          expect(after).toEqual(complete.after)
          expect(shallow).toEqual(complete.shallow)
        }
        // At least the pack, its index and a ref
        expect(nth).toBeGreaterThan(3)
      })
    }

    it('leaves a repository that works after a later fetch with a smaller depth', async () => {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-empty')
      const args = { http, dir, gitdir, url, singleBranch: true }
      // Right after the .idx, which makes the new objects readable. The commit
      // where they end must be in .git/shallow by then.
      let stored = false
      const stopped = Object.create(fs)
      stopped.write = async (filepath, ...rest) => {
        if (stored) throw new Error('stopped')
        await fs.write(filepath, ...rest)
        stored = filepath.endsWith('.idx')
      }
      await expect(fetch({ ...args, fs: stopped, depth: 2 })).rejects.toThrow(
        'stopped'
      )
      expect(stored).toBe(true)
      await fetch({ ...args, fs, depth: 1 })
      expect((await log({ fs, gitdir, ref })).length).toBe(2)
    })

    it('does not cut the history of a later fetch without a depth', async () => {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-empty')
      const args = { http, dir, gitdir, url, singleBranch: true }
      const stopped = stopAt(fs, 1, filepath => filepath.endsWith('.idx'))
      await expect(fetch({ ...args, fs: stopped, depth: 1 })).rejects.toThrow(
        'stopped'
      )
      await fetch({ ...args, fs })
      expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toBeNull()
      expect((await log({ fs, gitdir, ref })).length).toBe(3)
    })
  })

  it('a shallow fetch whose reply ends early without an error leaves .git/shallow as it was', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const url = `http://${localhost}:8888/test-fetch-server.git`
    await fetch({ fs, http, dir, gitdir, url, depth: 1, singleBranch: true })
    // Split the reply into pkt-lines, then end it cleanly part way.
    const splitPktLines = body => {
      const lines = []
      for (let i = 0; i < body.length; ) {
        const length = parseInt(body.slice(i, i + 4).toString('utf8'), 16) || 4
        lines.push(body.slice(i, i + length))
        i += length
      }
      return lines
    }
    const endsEarly = cut => ({
      request() {
        return http.request.apply(null, arguments).then(async response => {
          if (
            response.headers['content-type'] ===
            'application/x-git-upload-pack-result'
          ) {
            const chunks = []
            for await (const chunk of response.body) chunks.push(chunk)
            const lines = splitPktLines(Buffer.concat(chunks))
            response.body = [Buffer.concat(cut(lines))].values()
          }
          return response
        })
      },
    })
    const cuts = [
      // after the shallow lines and NAK, before any pack data
      lines =>
        lines.slice(
          0,
          lines.findIndex(line => line[4] === 1)
        ),
      // in the middle of the pack, at a pkt-line boundary
      lines => {
        const i = lines.findIndex(line => line[4] === 1)
        const half = lines[i].slice(5, 5 + (lines[i].length - 5) / 2)
        const length = (half.length + 5).toString(16).padStart(4, '0')
        return [
          ...lines.slice(0, i),
          Buffer.concat([Buffer.from(length), Buffer.from([1]), half]),
        ]
      },
    ]
    for (const cut of cuts) {
      let error
      try {
        await fetch({
          fs,
          http: endsEarly(cut),
          dir,
          gitdir,
          url,
          depth: 2,
          singleBranch: true,
        })
      } catch (e) {
        error = e
      }
      expect(error).toBeDefined()
      expect(error.code).toEqual(Errors.ParseError.code)
      expect(await fs.read(`${gitdirsmfullpath}/shallow`, 'utf8')).toEqual(
        '97c024f73eaab2781bf3691597bc7c833cb0e22f\n'
      )
    }
  })
})
