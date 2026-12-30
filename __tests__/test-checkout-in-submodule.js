import * as path from 'path'

import {
  Errors,
  checkout,
  currentBranch,
  listFiles,
  add,
  commit,
  branch,
  getConfig,
  fetch as gitFetch,
  remove,
  setConfig,
  statusMatrix,
  hashBlob,
  updateIndex,
  annotatedTag,
  resolveRef,
  readBlob,
  readCommit,
  writeTag,
  writeRef,
  init,
} from 'isomorphic-git'
import http from 'isomorphic-git/http'
import { GitIndexManager } from 'isomorphic-git/internal-apis'

/* eslint-env node, browser, jasmine */

/* eslint-env node, browser, jasmine */

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

// this is so it works with either Node local tests or Browser WAN tests
const localhost =
  typeof window === 'undefined' ? '127.0.0.1' : window.location.hostname

describe('checkout', () => {
  it('checkout', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-checkout')
    const onPostCheckout = []
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      onPostCheckout: args => {
        onPostCheckout.push(args)
      },
    })
    let files = await fs.readdir(dir)
    files = files.filter(e => e !== '.git')
    expect(files.sort()).toMatchInlineSnapshot(`
      [
        ".babelrc",
        ".editorconfig",
        ".flowconfig",
        ".gitignore",
        "LICENSE.md",
        "README.md",
        "package.json",
        "shrinkwrap.yaml",
        "src",
        "test",
      ]
    `)
    const index = await listFiles({ fs, dir, gitdir })
    expect(index).toMatchInlineSnapshot(`
      [
        ".babelrc",
        ".editorconfig",
        ".flowconfig",
        ".gitignore",
        "LICENSE.md",
        "README.md",
        "package.json",
        "shrinkwrap.yaml",
        "src/commands/checkout.js",
        "src/commands/config.js",
        "src/commands/fetch.js",
        "src/commands/init.js",
        "src/index.js",
        "src/models/GitBlob.js",
        "src/models/GitCommit.js",
        "src/models/GitConfig.js",
        "src/models/GitTree.js",
        "src/utils/combinePayloadAndSignature.js",
        "src/utils/commitSha.js",
        "src/utils/exists.js",
        "src/utils/mkdirs.js",
        "src/utils/read.js",
        "src/utils/resolveRef.js",
        "src/utils/unwrapObject.js",
        "src/utils/wrapCommit.js",
        "src/utils/write.js",
        "test/resolveRef.js",
        "test/smoke.js",
        "test/snapshots/resolveRef.js.md",
        "test/snapshots/resolveRef.js.snap",
      ]
    `)
    const sha = await fs.read(gitdirsmfullpath + '/HEAD', 'utf8')
    expect(sha).toBe('ref: refs/heads/test-branch\n')
    expect(onPostCheckout).toEqual([
      {
        newHead: 'e10ebb90d03eaacca84de1af0a59b444232da99e',
        previousHead: '0f55956cbd50de80c2f86e6e565f00c92ce86631',
        type: 'branch',
      },
    ])
  })

  it('checkout by tag', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'v1.0.0',
    })
    let files = await fs.readdir(dir)
    files = files.filter(e => e !== '.git')
    expect(files.sort()).toMatchInlineSnapshot(`
      [
        ".babelrc",
        ".editorconfig",
        ".flowconfig",
        ".gitignore",
        "LICENSE.md",
        "README.md",
        "package.json",
        "shrinkwrap.yaml",
        "src",
        "test",
      ]
    `)
    const index = await listFiles({ fs, dir, gitdir })
    expect(index).toMatchInlineSnapshot(`
      [
        ".babelrc",
        ".editorconfig",
        ".flowconfig",
        ".gitignore",
        "LICENSE.md",
        "README.md",
        "package.json",
        "shrinkwrap.yaml",
        "src/commands/checkout.js",
        "src/commands/config.js",
        "src/commands/fetch.js",
        "src/commands/init.js",
        "src/index.js",
        "src/models/GitBlob.js",
        "src/models/GitCommit.js",
        "src/models/GitConfig.js",
        "src/models/GitTree.js",
        "src/utils/combinePayloadAndSignature.js",
        "src/utils/commitSha.js",
        "src/utils/exists.js",
        "src/utils/mkdirs.js",
        "src/utils/read.js",
        "src/utils/resolveRef.js",
        "src/utils/unwrapObject.js",
        "src/utils/wrapCommit.js",
        "src/utils/write.js",
        "test/resolveRef.js",
        "test/smoke.js",
        "test/snapshots/resolveRef.js.md",
        "test/snapshots/resolveRef.js.snap",
      ]
    `)
    const sha = await fs.read(gitdirsmfullpath + '/HEAD', 'utf8')
    expect(sha).toBe('e10ebb90d03eaacca84de1af0a59b444232da99e\n')
  })

  it('checkout by annotated tag', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await annotatedTag({
      fs,
      gitdir,
      ref: 'v1.0.0-annotated',
      object: 'v1.0.0',
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const commitOid = await resolveRef({ fs, gitdir, ref: 'v1.0.0' })
    // Test
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'v1.0.0-annotated',
    })
    // HEAD should point to the commit, not to the tag object
    expect(await resolveRef({ fs, gitdir, ref: 'HEAD' })).toBe(commitOid)
  })

  it('checkout by annotated tag oid', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await annotatedTag({
      fs,
      gitdir,
      ref: 'v1.0.0-annotated',
      object: 'v1.0.0',
      message: 'annotated tag',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    const commitOid = await resolveRef({ fs, gitdir, ref: 'v1.0.0' })
    const tagOid = await resolveRef({ fs, gitdir, ref: 'v1.0.0-annotated' })
    // Test
    await checkout({
      fs,
      dir,
      gitdir,
      ref: tagOid,
    })
    // HEAD should point to the commit, not to the tag object
    expect(await resolveRef({ fs, gitdir, ref: 'HEAD' })).toBe(commitOid)
  })

  it('checkout filepaths from an annotated tag of a tree', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    const { commit: c } = await readCommit({
      fs,
      gitdir,
      oid: await resolveRef({ fs, gitdir, ref: 'v1.0.0' }),
    })
    await annotatedTag({
      fs,
      gitdir,
      ref: 'tree-tag',
      object: c.tree,
      message: 'annotated tag of a tree',
      tagger: {
        name: 'Mr. Test',
        email: 'mrtest@example.com',
        timestamp: 1262356920,
        timezoneOffset: -0,
      },
    })
    await fs.write(`${dir}/README.md`, 'changed', 'utf8')
    // Test
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'tree-tag',
      filepaths: ['README.md'],
      noUpdateHead: true,
      force: true,
    })
    expect(await fs.read(`${dir}/README.md`, 'utf8')).not.toBe('changed')
  })

  it('checkout by SHA', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'e10ebb90d03eaacca84de1af0a59b444232da99e',
    })
    let files = await fs.readdir(dir)
    files = files.filter(e => e !== '.git')
    expect(files.sort()).toMatchInlineSnapshot(`
      [
        ".babelrc",
        ".editorconfig",
        ".flowconfig",
        ".gitignore",
        "LICENSE.md",
        "README.md",
        "package.json",
        "shrinkwrap.yaml",
        "src",
        "test",
      ]
    `)
    const index = await listFiles({ fs, dir, gitdir })
    expect(index).toMatchInlineSnapshot(`
      [
        ".babelrc",
        ".editorconfig",
        ".flowconfig",
        ".gitignore",
        "LICENSE.md",
        "README.md",
        "package.json",
        "shrinkwrap.yaml",
        "src/commands/checkout.js",
        "src/commands/config.js",
        "src/commands/fetch.js",
        "src/commands/init.js",
        "src/index.js",
        "src/models/GitBlob.js",
        "src/models/GitCommit.js",
        "src/models/GitConfig.js",
        "src/models/GitTree.js",
        "src/utils/combinePayloadAndSignature.js",
        "src/utils/commitSha.js",
        "src/utils/exists.js",
        "src/utils/mkdirs.js",
        "src/utils/read.js",
        "src/utils/resolveRef.js",
        "src/utils/unwrapObject.js",
        "src/utils/wrapCommit.js",
        "src/utils/write.js",
        "test/resolveRef.js",
        "test/smoke.js",
        "test/snapshots/resolveRef.js.md",
        "test/snapshots/resolveRef.js.snap",
      ]
    `)
    const sha = await fs.read(gitdirsmfullpath + '/HEAD', 'utf8')
    expect(sha).toBe('e10ebb90d03eaacca84de1af0a59b444232da99e\n')
  })

  it('checkout unfetched branch', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    let error = null
    try {
      await checkout({ fs, dir, gitdir, ref: 'missing-branch' })
      throw new Error('Checkout should have failed.')
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.caller).toEqual('git.checkout')
    error = error.toJSON()
    delete error.stack
    expect(error).toMatchInlineSnapshot(`
      {
        "caller": "git.checkout",
        "code": "CommitNotFetchedError",
        "data": {
          "oid": "033417ae18b174f078f2f44232cb7a374f4c60ce",
          "ref": "missing-branch",
        },
        "message": "Failed to checkout "missing-branch" because commit 033417ae18b174f078f2f44232cb7a374f4c60ce is not available locally. Do a git fetch to make the branch available locally.",
      }
    `)
  })

  it('checkout annotated tag of an unfetched commit', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    const missingOid = '1111111111111111111111111111111111111111'
    const tagOid = await writeTag({
      fs,
      gitdir,
      tag: {
        object: missingOid,
        type: 'commit',
        tag: 'missing-tag',
        tagger: {
          name: 'Mr. Test',
          email: 'mrtest@example.com',
          timestamp: 1262356920,
          timezoneOffset: -0,
        },
        message: 'annotated tag of a missing commit',
      },
    })
    await writeRef({ fs, gitdir, ref: 'refs/tags/missing-tag', value: tagOid })
    let error = null
    // Test
    try {
      await checkout({ fs, dir, gitdir, ref: 'missing-tag' })
    } catch (err) {
      error = err
    }
    expect(error instanceof Errors.CommitNotFetchedError).toBe(true)
    expect(error.data.oid).toBe(missingOid)
  })

  it('checkout file permissions', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await branch({ fs, dir, gitdir, ref: 'other', checkout: true })
    await checkout({ fs, dir, gitdir, ref: 'test-branch' })
    await fs.write(dir + '/regular-file.txt', 'regular file', {
      mode: 0o666,
    })
    await fs.write(dir + '/executable-file.sh', 'executable file', {
      mode: 0o777,
    })
    const expectedRegularFileMode = (await fs.lstat(dir + '/regular-file.txt'))
      .mode
    const expectedExecutableFileMode = (
      await fs.lstat(dir + '/executable-file.sh')
    ).mode
    await add({ fs, dir, gitdir, filepath: 'regular-file.txt' })
    await add({ fs, dir, gitdir, filepath: 'executable-file.sh' })
    await commit({
      fs,
      dir,
      gitdir,
      author: { name: 'Git', email: 'git@example.org' },
      message: 'add files',
    })
    await checkout({ fs, dir, gitdir, ref: 'other' })
    await checkout({ fs, dir, gitdir, ref: 'test-branch' })
    const actualRegularFileMode = (await fs.lstat(dir + '/regular-file.txt'))
      .mode
    const actualExecutableFileMode = (
      await fs.lstat(dir + '/executable-file.sh')
    ).mode
    expect(actualRegularFileMode).toEqual(expectedRegularFileMode)
    expect(actualExecutableFileMode).toEqual(expectedExecutableFileMode)
  })

  it('checkout changing file permissions', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')

    await fs.write(dir + '/regular-file.txt', 'regular file', {
      mode: 0o666,
    })
    await fs.write(dir + '/executable-file.sh', 'executable file', {
      mode: 0o777,
    })
    const { mode: expectedRegularFileMode } = await fs.lstat(
      dir + '/regular-file.txt'
    )
    const { mode: expectedExecutableFileMode } = await fs.lstat(
      dir + '/executable-file.sh'
    )

    // Test
    await checkout({ fs, dir, gitdir, ref: 'regular-file' })
    const { mode: actualRegularFileMode } = await fs.lstat(dir + '/hello.sh')
    expect(actualRegularFileMode).toEqual(expectedRegularFileMode)

    await checkout({ fs, dir, gitdir, ref: 'executable-file' })
    const { mode: actualExecutableFileMode } = await fs.lstat(dir + '/hello.sh')
    expect(actualExecutableFileMode).toEqual(expectedExecutableFileMode)
  })

  it('checkout directories using filepaths', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      filepaths: ['src/models', 'test'],
    })
    let files = await fs.readdir(dir)
    files = files.filter(e => e !== '.git')
    expect(files.sort()).toMatchInlineSnapshot(`
      [
        "src",
        "test",
      ]
    `)
    const index = await listFiles({ fs, dir, gitdir })
    expect(index).toMatchInlineSnapshot(`
      [
        "src/models/GitBlob.js",
        "src/models/GitCommit.js",
        "src/models/GitConfig.js",
        "src/models/GitTree.js",
        "test/resolveRef.js",
        "test/smoke.js",
        "test/snapshots/resolveRef.js.md",
        "test/snapshots/resolveRef.js.snap",
      ]
    `)
  })

  it('checkout files using filepaths', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      filepaths: ['src/models/GitBlob.js', 'src/utils/write.js'],
    })
    let files = await fs.readdir(dir)
    files = files.filter(e => e !== '.git')
    expect(files.sort()).toMatchInlineSnapshot(`
      [
        "src",
      ]
    `)
    const index = await listFiles({ fs, dir, gitdir })
    expect(index).toMatchInlineSnapshot(`
      [
        "src/models/GitBlob.js",
        "src/utils/write.js",
      ]
    `)
  })

  it('checkout detects conflicts', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await fs.write(`${dir}/README.md`, 'Hello world', 'utf8')
    // Test
    let error = null
    try {
      await checkout({
        fs,
        dir,
        gitdir,
        ref: 'test-branch',
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.CheckoutConflictError).toBe(true)
    expect(error.data.filepaths).toEqual(['README.md'])
  })

  it('checkout files ignoring conflicts dry run', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await fs.write(`${dir}/README.md`, 'Hello world', 'utf8')
    // Test
    let error = null
    try {
      await checkout({
        fs,
        dir,
        gitdir,
        ref: 'test-branch',
        force: true,
        dryRun: true,
      })
    } catch (e) {
      error = e
    }
    expect(error).toBeNull()
    expect(await fs.read(`${dir}/README.md`, 'utf8')).toBe('Hello world')
  })

  it('checkout files ignoring conflicts', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await fs.write(`${dir}/README.md`, 'Hello world', 'utf8')
    // Test
    let error = null
    try {
      await checkout({
        fs,
        dir,
        gitdir,
        ref: 'test-branch',
        force: true,
      })
    } catch (e) {
      error = e
    }
    expect(error).toBeNull()
    expect(await fs.read(`${dir}/README.md`, 'utf8')).not.toBe('Hello world')
  })

  it('restore files to HEAD state by not providing a ref', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
    })
    await fs.write(`${dir}/README.md`, 'Hello world', 'utf8')
    // Test
    let error = null
    try {
      await checkout({
        fs,
        dir,
        gitdir,
        force: true,
      })
    } catch (e) {
      error = e
    }
    expect(error).toBeNull()
    expect(await fs.read(`${dir}/README.md`, 'utf8')).not.toBe('Hello world')
  })

  it('restores filepaths from the index when no ref is provided', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await checkout({ fs, dir, gitdir, ref: 'test-branch' })
    await fs.write(`${dir}/README.md`, 'staged content', 'utf8')
    await add({ fs, dir, gitdir, filepath: 'README.md' })
    await fs.write(`${dir}/README.md`, 'workdir content', 'utf8')

    await checkout({
      fs,
      dir,
      gitdir,
      force: true,
      filepaths: ['README.md'],
    })

    expect(await fs.read(`${dir}/README.md`, 'utf8')).toBe('staged content')
    expect(
      await statusMatrix({ fs, dir, gitdir, filepaths: ['README.md'] })
    ).toEqual([['README.md', 1, 2, 2]])
  })

  it('does not delete a staged-deleted filepath when restoring from the index', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    const filepath = 'src/utils/exists.js'
    await checkout({ fs, dir, gitdir, ref: 'test-branch' })
    const contents = await fs.read(`${dir}/${filepath}`)
    await remove({ fs, dir, gitdir, filepath })

    await checkout({ fs, dir, gitdir, force: true, filepaths: [filepath] })

    expect(await fs.read(`${dir}/${filepath}`)).toEqual(contents)
    expect(await listFiles({ fs, dir, gitdir })).not.toContain(filepath)
  })

  it('checkout files should not delete other files', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
    })
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      filepaths: ['src/utils', 'test'],
    })
    let files = await fs.readdir(dir)
    files = files.filter(e => e !== '.git')
    expect(files).toContain('README.md')
  })

  it('should setup the remote tracking branch by default', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-fetch-cors')

    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })

    // fetch `test-branch` so `refs/remotes/test-branch` exists but `refs/heads/test-branch` does not
    await gitFetch({
      fs,
      dir,
      gitdir,
      http,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch',
    })

    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
    })

    const [merge, remote] = await Promise.all([
      getConfig({
        fs,
        dir,
        gitdir,
        path: 'branch.test-branch.merge',
      }),
      getConfig({
        fs,
        dir,
        gitdir,
        path: 'branch.test-branch.remote',
      }),
    ])

    expect(merge).toContain('refs/heads/test-branch')
    expect(remote).toContain('origin')
  })

  it('should setup the remote tracking branch with `track: true`', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-fetch-cors')

    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })

    // fetch `test-branch` so `refs/remotes/test-branch` exists but `refs/heads/test-branch` does not
    await gitFetch({
      fs,
      dir,
      gitdir,
      http,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch',
    })

    // checking the test-branch with `track: true` should setup the remote tracking branch
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      track: true,
    })

    const [merge, remote] = await Promise.all([
      getConfig({
        fs,
        dir,
        gitdir,
        path: 'branch.test-branch.merge',
      }),
      getConfig({
        fs,
        dir,
        gitdir,
        path: 'branch.test-branch.remote',
      }),
    ])

    expect(merge).toContain('refs/heads/test-branch')
    expect(remote).toContain('origin')
  })

  it('should not setup the remote tracking branch with `track: false`', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-fetch-cors')

    await setConfig({
      fs,
      gitdir,
      path: 'http.corsProxy',
      value: `http://${localhost}:9999`,
    })

    // fetch `test-branch` so `refs/remotes/test-branch` exists but `refs/heads/test-branch` does not
    await gitFetch({
      fs,
      dir,
      gitdir,
      http,
      singleBranch: true,
      remote: 'origin',
      ref: 'test-branch',
    })

    // checking the test-branch with `track: false` should not setup the remote tracking branch
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      track: false,
    })

    const [merge, remote] = await Promise.all([
      getConfig({
        fs,
        dir,
        gitdir,
        path: 'branch.test-branch.merge',
      }),
      getConfig({
        fs,
        dir,
        gitdir,
        path: 'branch.main.remote',
      }),
    ])

    expect(merge).toBeUndefined()
    expect(remote).toBeUndefined()
  })

  it('onPostCheckout dry run', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    const onPostCheckout = []
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      dryRun: true,
      onPostCheckout: args => {
        onPostCheckout.push(args)
      },
    })

    expect(onPostCheckout).toEqual([
      {
        newHead: 'e10ebb90d03eaacca84de1af0a59b444232da99e',
        previousHead: '0f55956cbd50de80c2f86e6e565f00c92ce86631',
        type: 'branch',
      },
    ])
  })

  it('onPostCheckout with specified filepaths', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
    })
    // Test
    const onPostCheckout = []
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
      filepaths: ['src/utils', 'test'],
      onPostCheckout: args => {
        onPostCheckout.push(args)
      },
    })

    expect(onPostCheckout).toEqual([
      {
        newHead: 'e10ebb90d03eaacca84de1af0a59b444232da99e',
        previousHead: 'e10ebb90d03eaacca84de1af0a59b444232da99e',
        type: 'file',
      },
    ])
  })

  it('checkout should not delete ignored files', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-checkout')

    // Checkout the test-branch
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
    })

    // Create a branch from test-branch
    await branch({
      fs,
      dir,
      gitdir,
      ref: 'branch-w-ignored-dir',
      checkout: true,
    })
    // Add a regular file to the ignored dir
    await fs.write(`${dir}/ignored/regular-file.txt`, 'regular file', {
      mode: 0o666,
    })

    // Add and commit a gitignore, ignoring everything but itself
    const gitignoreContent = `*
!.gitignore`
    await fs.write(`${dir}/ignored/.gitignore`, gitignoreContent, {
      mode: 0o666,
    })
    await add({ fs, dir, gitdir, filepath: 'ignored/.gitignore' })

    await commit({
      fs,
      dir,
      gitdir,
      author: { name: 'Git', email: 'git@example.org' },
      message: 'add gitignore',
    })

    // Checkout the test-branch, which does not contain the ignore/.gitignore
    // should not delete files from ignore, but leave them as untracked in the working tree
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'test-branch',
    })
    const files = await fs.readdir(`${dir}/ignored`)
    expect(files).toContain('regular-file.txt')
    expect(files).not.toContain('.gitignore')
  })

  it('checkout a branch named after a git system file keeps HEAD attached', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-checkout')
    await branch({ fs, dir, gitdir, ref: 'index', checkout: false })
    // Test
    await checkout({ fs, dir, gitdir, ref: 'index' })
    // Every repository has a `.git/index`, and checkout asks GitRefManager to
    // expand the ref before deciding whether it is a branch. When the expansion
    // returns the index file instead of refs/heads/index, checkout concludes it
    // is not a branch and detaches HEAD, so later commits belong to no branch.
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('index')
    expect(await fs.read(path.join(gitdirsmfullpath, 'HEAD'), 'utf8')).toEqual(
      'ref: refs/heads/index\n'
    )
  })

  it('checkout a branch next to a tag directory keeps HEAD attached (#2572)', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-checkout')
    const oid = await resolveRef({ fs, dir, gitdir, ref: 'HEAD' })
    await branch({ fs, dir, gitdir, ref: 'release', checkout: false })
    await writeRef({
      fs,
      dir,
      gitdir,
      ref: 'refs/tags/release/1.0',
      value: oid,
    })
    // Test
    await checkout({ fs, dir, gitdir, ref: 'release' })
    // The tag makes `refs/tags/release` a directory, which comes before
    // refs/heads/release in the lookup order. A directory is not a ref, so the
    // lookup must go on to the branch instead of detaching HEAD.
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('release')
    expect(await fs.read(path.join(gitdirsmfullpath, 'HEAD'), 'utf8')).toEqual(
      'ref: refs/heads/release\n'
    )
  })

  it('writes .git/index once when refreshing the stat info of many files', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-checkout')
    await checkout({ fs, dir, gitdir, ref: 'test-branch' })
    // Blank the stat info of some unmodified files in the index, so the
    // stat-cache refresh fires for each of them while checkout analyzes the
    // working tree. Anything that touches tracked files without changing
    // them (`touch`, copying the working tree) does the same.
    const filepaths = ['README.md', 'package.json', 'src/index.js']
    for (const filepath of filepaths) {
      const object = await fs.read(path.join(dir, filepath))
      const { oid } = await hashBlob({ object })
      await updateIndex({ fs, dir, gitdir, filepath, oid })
    }
    // Count the writes to the index file
    let indexWrites = 0
    const write = fs.write.bind(fs)
    fs.write = (filepath, ...args) => {
      if (filepath === `${gitdirsmfullpath}/index`) indexWrites++
      return write(filepath, ...args)
    }
    // Test
    await checkout({ fs, dir, gitdir, ref: 'test-branch', force: true })
    // One write for the whole analysis, not one per file
    expect(indexWrites).toBe(1)
    // The stat info is up to date now, so there is nothing left to write
    const matrix = await statusMatrix({ fs, dir, gitdir, filepaths })
    expect(matrix).toEqual([
      ['README.md', 1, 1, 1],
      ['package.json', 1, 1, 1],
      ['src/index.js', 1, 1, 1],
    ])
    expect(indexWrites).toBe(1)
  })

  it('handles paths transitioning between directory and file (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    // 1. Directory -> File
    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/f`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/f' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/f' })
    await fs.rm(`${dir}/d/f`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    // Checkout directory branch
    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)

    // Checkout file branch
    await checkout({ fs, dir, gitdir, ref: 'main' })
    expect((await fs.lstat(`${dir}/d`)).isFile()).toBe(true)
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('file content')

    const matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['d'] })
    expect(matrix).toEqual([['d', 1, 1, 1]])

    // Switch back to directory branch
    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/d/f`, 'utf8')).toBe('hello')
  })

  it('replaces a tracked directory with nested directories by a file (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    // given a tracked directory containing a nested directory
    await fs.mkdir(`${dir}/d/nested`)
    await fs.write(`${dir}/d/nested/file`, 'nested')
    await add({ fs, dir, gitdir, filepath: 'd/nested/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir with nested dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    // given the other branch has `d` as a file
    await remove({ fs, dir, gitdir, filepath: 'd/nested/file' })
    await fs.rm(`${dir}/d/nested/file`)
    await fs.rmdir(`${dir}/d/nested`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    // when switching between the branches
    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    expect((await fs.lstat(`${dir}/d/nested`)).isDirectory()).toBe(true)

    await checkout({ fs, dir, gitdir, ref: 'main' })

    // then the directory is completely replaced by the file
    expect((await fs.lstat(`${dir}/d`)).isFile()).toBe(true)
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('file content')

    const matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['d'] })
    expect(matrix).toEqual([['d', 1, 1, 1]])
  })

  it('detects untracked children when a directory becomes a file (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    // given a tracked directory
    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    // given the other branch has `d` as a file
    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    // given the directory branch is checked out with an untracked child
    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    await fs.write(`${dir}/d/untracked`, 'untracked')

    // when the file branch is checked out (dry run)
    let error = null
    try {
      await checkout({ fs, dir, gitdir, ref: 'main', dryRun: true })
    } catch (e) {
      error = e
    }

    // then the untracked child is reported as conflict
    expect(error instanceof Errors.CheckoutConflictError).toBe(true)
    expect(error.data.filepaths).toEqual(['d'])

    // when the checkout is attempted for real
    error = null
    try {
      await checkout({ fs, dir, gitdir, ref: 'main' })
    } catch (e) {
      error = e
    }

    // then the tracked child and its index entry are preserved
    expect(error instanceof Errors.CheckoutConflictError).toBe(true)
    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/d/file`, 'utf8')).toBe('hello')
    const files = await listFiles({ fs, dir, gitdir })
    expect(files).toContain('d/file')
  })

  it('protects local modifications when a file becomes a directory (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    // given `d` is a tracked directory on one branch
    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    // given the other branch has `d` as a file
    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    // given the file version is checked out and `d` is modified locally
    await checkout({ fs, dir, gitdir, ref: 'main' })
    expect((await fs.lstat(`${dir}/d`)).isFile()).toBe(true)
    await fs.write(`${dir}/d`, 'local modification')

    // when the directory branch is checked out without force
    let error = null
    try {
      await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    } catch (e) {
      error = e
    }

    // then the local modification is protected
    expect(error instanceof Errors.CheckoutConflictError).toBe(true)
    expect(error.data.filepaths).toEqual(['d'])
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('local modification')

    // when the checkout is forced
    await checkout({ fs, dir, gitdir, ref: 'branch-dir', force: true })

    // then the directory replaces the file
    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/d/file`, 'utf8')).toBe('hello')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['d/file'])
  })

  it('preserves excluded siblings during a partial directory-to-file checkout (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }
    await fs.mkdir(`${dir}/d`)
    for (const name of ['selected', 'keep']) {
      await fs.write(`${dir}/d/${name}`, name)
      await add({ fs, dir, gitdir, filepath: `d/${name}` })
    }
    await commit({
      fs,
      dir,
      gitdir,
      message: 'directory',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })
    for (const name of ['selected', 'keep']) {
      await remove({ fs, dir, gitdir, filepath: `d/${name}` })
      await fs.rm(`${dir}/d/${name}`)
    }
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'file',
      author,
      committer: author,
    })
    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    await fs.write(`${dir}/d/keep`, 'local edit')
    for (const force of [false, true]) {
      await expect(
        checkout({
          fs,
          dir,
          gitdir,
          ref: 'main',
          filepaths: ['d/selected'],
          force,
        })
      ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
      expect(await fs.read(`${dir}/d/keep`, 'utf8')).toBe('local edit')
      expect(await fs.read(`${dir}/d/selected`, 'utf8')).toBe('selected')
      expect(await listFiles({ fs, dir, gitdir })).toContain('d/keep')
    }
  })

  it('refuses directory replacement through a workdir symlink (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }
    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'tracked')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'directory',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })
    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'file',
      author,
      committer: author,
    })
    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.mkdir(`${dir}/outside`)
    await fs.write(`${dir}/outside/file`, 'sentinel')
    if (process.platform === 'win32') {
      await fs._symlink(`${dir}/outside`, `${dir}/d`, 'junction')
    } else {
      await fs.writelink(`${dir}/d`, Buffer.from('outside'))
    }
    await expect(
      checkout({ fs, dir, gitdir, ref: 'main', force: true })
    ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
    expect((await fs.lstat(`${dir}/d`)).isSymbolicLink()).toBe(true)
    expect(await fs.read(`${dir}/outside/file`, 'utf8')).toBe('sentinel')
    expect(await listFiles({ fs, dir, gitdir })).toContain('d/file')
  })

  it('replaces a tracked file missing from workdir with a directory (#2487)', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    await checkout({ fs, dir, gitdir, ref: 'main' })
    await fs.rm(`${dir}/d`)

    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })

    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/d/file`, 'utf8')).toBe('hello')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['d/file'])
  })

  it('rejects ancestor-only filepaths during file-to-directory transitions', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/a`, 'target child')
    await add({ fs, dir, gitdir, filepath: 'd/a' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/a' })
    await fs.rm(`${dir}/d/a`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'clean file')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    await expect(
      checkout({
        fs,
        dir,
        gitdir,
        ref: 'branch-dir',
        filepaths: ['d/missing'],
        force: true,
      })
    ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
    expect((await fs.lstat(`${dir}/d`)).isFile()).toBe(true)
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('clean file')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['d'])

    await checkout({ fs, dir, gitdir, ref: 'branch-dir', filepaths: ['d'] })
    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/d/a`, 'utf8')).toBe('target child')
  })

  it('removes populated submodule index entry without deleting workdir contents', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.write(`${dir}/keep.txt`, 'ok')
    await add({ fs, dir, gitdir, filepath: 'keep.txt' })
    const c1 = await commit({
      fs,
      dir,
      gitdir,
      message: 'base',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'without-sub' })

    await fs.mkdir(`${dir}/sub`)
    await fs.write(`${dir}/sub/inner.txt`, 'submodule content')
    await updateIndex({
      fs,
      dir,
      gitdir,
      add: true,
      filepath: 'sub',
      oid: c1,
      mode: 0o160000,
    })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'with submodule',
      author,
      committer: author,
    })

    await checkout({ fs, dir, gitdir, ref: 'without-sub' })
    expect((await fs.lstat(`${dir}/sub`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/sub/inner.txt`, 'utf8')).toBe(
      'submodule content'
    )
    expect(await listFiles({ fs, dir, gitdir })).not.toContain('sub')
  })

  it('throws UnsafeFilepathError when a parent directory is a symlink pointing outside the repo during file-to-directory transition', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/a`)
    await fs.mkdir(`${dir}/a/d`)
    await fs.write(`${dir}/a/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'a/d/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'a/d/file' })
    await fs.rm(`${dir}/a/d/file`)
    await fs.rmdir(`${dir}/a/d`)
    await fs.write(`${dir}/a/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'a/d' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    const outsideDir = `${dir}-outside`
    const outsideName = outsideDir.split(/[\\/]/).pop()
    await fs.mkdir(outsideDir)
    try {
      await fs.write(`${outsideDir}/d`, 'sentinel')
      await fs.rm(`${dir}/a/d`)
      await fs.rmdir(`${dir}/a`)
      if (process.platform === 'win32') {
        await fs._symlink(outsideDir, `${dir}/a`, 'junction')
      } else {
        await fs.writelink(`${dir}/a`, Buffer.from(`../${outsideName}`))
      }

      await expect(
        checkout({ fs, dir, gitdir, ref: 'branch-dir' })
      ).rejects.toBeInstanceOf(Errors.UnsafeFilepathError)
      expect(await fs.read(`${outsideDir}/d`, 'utf8')).toBe('sentinel')
    } finally {
      await fs.rm(`${outsideDir}/d`)
      await fs.rmdir(outsideDir)
    }
  })

  it('replaces a tracked file with an existing empty directory when force is true', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'file content')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    await fs.rm(`${dir}/d`)
    await fs.mkdir(`${dir}/d`)

    await checkout({ fs, dir, gitdir, ref: 'branch-dir', force: true })

    expect((await fs.lstat(`${dir}/d`)).isDirectory()).toBe(true)
    expect(await fs.read(`${dir}/d/file`, 'utf8')).toBe('hello')
    expect(await listFiles({ fs, dir, gitdir })).toEqual(['d/file'])
  })

  it('protects a local file replacing a tracked nested directory during dir-to-file checkout unless forced', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/d`)
    await fs.mkdir(`${dir}/d/nested`)
    await fs.write(`${dir}/d/nested/old`, 'tracked')
    await add({ fs, dir, gitdir, filepath: 'd/nested/old' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: nested dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/nested/old' })
    await fs.rm(`${dir}/d/nested/old`)
    await fs.rmdir(`${dir}/d/nested`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'target file')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file',
      author,
      committer: author,
    })

    await checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    await fs.rm(`${dir}/d/nested/old`)
    await fs.rmdir(`${dir}/d/nested`)
    await fs.write(`${dir}/d/nested`, 'local edit')

    await expect(
      checkout({ fs, dir, gitdir, ref: 'main' })
    ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
    expect(await fs.read(`${dir}/d/nested`, 'utf8')).toBe('local edit')

    await checkout({ fs, dir, gitdir, ref: 'main', force: true })
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('target file')
  })

  it('refuses unforced file-to-directory checkout when a symlink matches the indexed file oid', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)

    let linkTarget = 'outside'
    if (process.platform === 'win32') {
      await fs.mkdir(`${dir}/outside`)
      await fs._symlink(`${dir}/outside`, `${dir}/tmp-link`, 'junction')
      linkTarget = (await fs.readlink(`${dir}/tmp-link`)).toString('utf8')
      await fs.rm(`${dir}/tmp-link`)
    }
    await fs.write(`${dir}/d`, linkTarget)
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: file matching link text',
      author,
      committer: author,
    })

    await fs.rm(`${dir}/d`)
    if (process.platform === 'win32') {
      await fs._symlink(`${dir}/outside`, `${dir}/d`, 'junction')
    } else {
      await fs.writelink(`${dir}/d`, Buffer.from('outside'))
    }

    await expect(
      checkout({ fs, dir, gitdir, ref: 'branch-dir' })
    ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
    expect((await fs.lstat(`${dir}/d`)).isSymbolicLink()).toBe(true)
  })

  it('refuses unforced file-to-directory checkout when local executable bit changes with core.filemode=true', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir, gitdir, defaultBranch: 'main' })
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/file`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd/file' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c1: dir',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-dir' })

    await remove({ fs, dir, gitdir, filepath: 'd/file' })
    await fs.rm(`${dir}/d/file`)
    await fs.rmdir(`${dir}/d`)
    await fs.write(`${dir}/d`, 'hello')
    await add({ fs, dir, gitdir, filepath: 'd' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'c2: regular file',
      author,
      committer: author,
    })
    await branch({ fs, dir, gitdir, ref: 'branch-file' })

    await fs.rm(`${dir}/d`)
    await fs.write(`${dir}/d`, 'hello', { mode: 0o777 })
    const hasExecBit = ((await fs.lstat(`${dir}/d`)).mode & 0o111) !== 0
    const trackedFs = hasExecBit
      ? fs
      : Object.assign(Object.create(fs), {
          lstat: async filepath => {
            const stat = await fs.lstat(filepath)
            if (filepath === `${dir}/d`) {
              return Object.assign(Object.create(stat), { mode: 0o100755 })
            }
            return stat
          },
        })

    await setConfig({ fs, dir, gitdir, path: 'core.filemode', value: true })
    await expect(
      checkout({ fs: trackedFs, dir, gitdir, ref: 'branch-dir' })
    ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
    expect((await fs.lstat(`${dir}/d`)).isFile()).toBe(true)

    await setConfig({ fs, dir, gitdir, path: 'core.filemode', value: false })
    await checkout({ fs: trackedFs, dir, gitdir, ref: 'branch-dir' })
    expect(await fs.read(`${dir}/d/file`, 'utf8')).toBe('hello')

    await checkout({ fs, dir, gitdir, ref: 'branch-file' })
    await fs.rm(`${dir}/d`)
    await fs.write(`${dir}/d`, 'hello', { mode: 0o777 })
    await setConfig({ fs, dir, gitdir, path: 'core.filemode', value: true })
    await checkout({
      fs: trackedFs,
      dir,
      gitdir,
      ref: 'branch-dir',
      force: true,
    })
    expect(await fs.read(`${dir}/d/file`, 'utf8')).toBe('hello')
  })

  it('checkout overwrites an untracked file that .gitignore ignores, like git', async () => {
    for (const ignore of [true, false]) {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
        `tmp-checkout-ignored-${ignore}`
      )
      const author = { name: 'Git', email: 'git@example.org' }
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/.gitignore`, ignore ? '.local\n' : '')
      await add({ fs, dir, gitdir, filepath: '.gitignore' })
      await commit({ fs, dir, gitdir, author, message: 'base' })
      await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await fs.write(`${dir}/.local/folder.lock`, 'theirs\n')
      await add({
        fs,
        dir,
        gitdir,
        filepath: '.local/folder.lock',
        force: true,
      })
      await commit({ fs, dir, gitdir, author, message: 'feature' })
      await checkout({ fs, dir, gitdir, ref: 'master' })
      await fs.write(`${dir}/.local/folder.lock`, 'mine\n')

      if (ignore) {
        // dryRun reports no conflict and writes nothing
        await checkout({ fs, dir, gitdir, ref: 'feature', dryRun: true })
        expect(await currentBranch({ fs, dir, gitdir })).toBe('master')
        expect(await fs.read(`${dir}/.local/folder.lock`, 'utf8')).toBe(
          'mine\n'
        )
      }
      let error = null
      try {
        await checkout({ fs, dir, gitdir, ref: 'feature' })
      } catch (e) {
        error = e
      }
      if (ignore) {
        expect(error).toBeNull()
        expect(await currentBranch({ fs, dir, gitdir })).toBe('feature')
        expect(await fs.read(`${dir}/.local/folder.lock`, 'utf8')).toBe(
          'theirs\n'
        )
        expect(await statusMatrix({ fs, dir, gitdir })).toEqual([
          ['.gitignore', 1, 1, 1],
          ['.local/folder.lock', 1, 1, 1],
        ])
      } else {
        expect(error && error.code).toBe(Errors.CheckoutConflictError.code)
        expect(await fs.read(`${dir}/.local/folder.lock`, 'utf8')).toBe(
          'mine\n'
        )
      }
    }
  })
  // Windows does not keep the executable bit.
  ;(process.platform === 'win32' ? xit : it)(
    'checkout overwrites an ignored untracked file whose mode differs, like git',
    async () => {
      for (const commitExecutable of [true, false]) {
        for (const sameContent of [true, false]) {
          const { fs, dir, gitdir, gitdirsmfullpath } =
            await makeFixtureAsSubmodule(
              `tmp-checkout-ignored-mode-${commitExecutable}-${sameContent}`
            )
          const author = { name: 'Git', email: 'git@example.org' }
          await init({ fs, dir, gitdir })
          await fs.write(`${dir}/.gitignore`, '*.sh\n')
          await add({ fs, dir, gitdir, filepath: '.gitignore' })
          await commit({ fs, dir, gitdir, author, message: 'base' })
          await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
          await fs.write(`${dir}/run.sh`, 'theirs\n', {
            mode: commitExecutable ? 0o777 : 0o666,
          })
          const { mode: commitFileMode } = await fs.lstat(`${dir}/run.sh`)
          await add({ fs, dir, gitdir, filepath: 'run.sh', force: true })
          await commit({ fs, dir, gitdir, author, message: 'feature' })
          await checkout({ fs, dir, gitdir, ref: 'master' })
          await fs.write(`${dir}/run.sh`, sameContent ? 'theirs\n' : 'mine\n', {
            mode: commitExecutable ? 0o666 : 0o777,
          })
          expect((await fs.lstat(`${dir}/run.sh`)).mode).not.toBe(
            commitFileMode
          )

          await checkout({ fs, dir, gitdir, ref: 'feature' })

          expect(await currentBranch({ fs, dir, gitdir })).toBe('feature')
          expect(await fs.read(`${dir}/run.sh`, 'utf8')).toBe('theirs\n')
          expect((await fs.lstat(`${dir}/run.sh`)).mode).toBe(commitFileMode)
          // statusMatrix refreshes modes from disk, so read the index itself.
          await GitIndexManager.acquire(
            { fs, gitdir: gitdirsmfullpath, cache: {} },
            async function (index) {
              expect(index.entriesMap.get('run.sh').mode).toBe(
                commitExecutable ? 0o100755 : 0o100644
              )
            }
          )
        }
      }
    }
  )
  it('checkout overwrites a file ignored by common rules, like git', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
      'tmp-checkout-common-rules'
    )
    const author = { name: 'Git', email: 'git@example.org' }
    const filepaths = [
      '.env',
      'build/out.bin',
      'dist/app.js',
      'logs/a.log',
      'node_modules/x/index.js',
      'src/cache/c',
    ]
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/README`, 'base\n')
    await add({ fs, dir, gitdir, filepath: 'README' })
    await commit({ fs, dir, gitdir, author, message: 'base' })
    await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
    for (const filepath of filepaths) {
      await fs.write(`${dir}/${filepath}`, 'theirs\n')
      await add({ fs, dir, gitdir, filepath })
    }
    await commit({ fs, dir, gitdir, author, message: 'feature' })
    await checkout({ fs, dir, gitdir, ref: 'master' })
    for (const filepath of filepaths) {
      await fs.write(`${dir}/${filepath}`, 'mine\n')
    }
    await fs.write(
      `${dir}/.gitignore`,
      '# dependencies\r\nnode_modules/\r\n/dist\r\n*.log\r\nbuild/\r\n.env\r\n**/cache\r\n'
    )

    await checkout({ fs, dir, gitdir, ref: 'feature' })

    expect(await currentBranch({ fs, dir, gitdir })).toBe('feature')
    for (const filepath of filepaths) {
      expect(await fs.read(`${dir}/${filepath}`, 'utf8')).toBe('theirs\n')
    }
  })
  it('checkout does not depend on core.ignorecase to overwrite an ignored file', async () => {
    // core.ignorecase may also be set outside the repository config, which
    // isomorphic-git does not read, so only an answer it cannot change counts.
    for (const ignoreCase of [true, false, undefined, '1']) {
      for (const [rule, overwritten] of [
        ['*.lock', true],
        ['*.LOCK', false],
      ]) {
        const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
          `tmp-checkout-ignorecase-${ignoreCase}-${overwritten}`
        )
        const author = { name: 'Git', email: 'git@example.org' }
        await init({ fs, dir, gitdir })
        await fs.write(`${dir}/.gitignore`, `${rule}\n`)
        await add({ fs, dir, gitdir, filepath: '.gitignore' })
        await commit({ fs, dir, gitdir, author, message: 'base' })
        await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
        await fs.write(`${dir}/a.lock`, 'theirs\n')
        await add({ fs, dir, gitdir, filepath: 'a.lock', force: true })
        await commit({ fs, dir, gitdir, author, message: 'feature' })
        await checkout({ fs, dir, gitdir, ref: 'master' })
        await fs.write(`${dir}/a.lock`, 'mine\n')
        await setConfig({
          fs,
          dir,
          gitdir,
          path: 'core.ignorecase',
          value: ignoreCase,
        })

        let error = null
        try {
          await checkout({ fs, dir, gitdir, ref: 'feature' })
        } catch (e) {
          error = e
        }
        expect([ignoreCase, rule, error && error.code]).toEqual([
          ignoreCase,
          rule,
          overwritten ? null : Errors.CheckoutConflictError.code,
        ])
        expect(await fs.read(`${dir}/a.lock`, 'utf8')).toBe(
          overwritten ? 'theirs\n' : 'mine\n'
        )
      }
    }
  })
  // git keeps each of these files, but the `ignore` package that matches the
  // rules would call them ignored, so checkout must report the conflict.
  /** @type {Array<[string, Object<string, string>, string, boolean | undefined]>} */
  const notIgnored = [
    ['a negated class', { '.gitignore': '*.[!o]\n' }, 'main.o', false],
    ['a class with a wildcard', { '.gitignore': '[*]\n' }, ']', false],
    ['an escaped wildcard', { '.gitignore': '\\*\n' }, 'a', false],
    ['a rule in info/exclude', { 'info/exclude': '*.[!o]\n' }, 'main.o', false],
    ['a negated folder', { '.gitignore': '/*\n!/src/\n' }, 'src/main.c', false],
    [
      'the gitignore manual example',
      { '.gitignore': '*\n!*/\n!*.c\n' },
      'src/main.c',
      false,
    ],
    [
      'a negated folder in a deeper .gitignore',
      { '.gitignore': 'd/*\n', 'd/.gitignore': '!e/\n' },
      'd/e/a',
      false,
    ],
    [
      'a trailing /**/',
      { '.gitignore': '.local/**/\n' },
      '.local/f.lock',
      false,
    ],
    ['a trailing tab', { '.gitignore': '*.lock\t\n' }, 'a.lock', false],
    [
      'a trailing no-break space',
      { '.gitignore': '*\u00a0\n' },
      'a.lock',
      false,
    ],
    [
      'a second carriage return',
      { '.gitignore': '*.lock\r\r\n' },
      'a.lock',
      false,
    ],
    [
      '? and a non-ASCII name',
      { '.gitignore': '?.lock\n' },
      '\u00e9.lock',
      false,
    ],
    ['non-ASCII case', { '.gitignore': '\u00c9.lock\n' }, '\u00e9.lock', true],
    [
      'a negation that depends on case',
      { '.gitignore': '*.lock\n!KEEP.lock\n' },
      'keep.lock',
      undefined,
    ],
  ]
  for (const [kind, rules, filepath, ignoreCase] of notIgnored) {
    it(`checkout keeps a file git does not ignore: ${kind}`, async () => {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule(
          `tmp-checkout-not-ignored-${kind.replace(/[^a-z]/g, '-')}`
        )
      const author = { name: 'Git', email: 'git@example.org' }
      await init({ fs, dir, gitdir })
      await setConfig({
        fs,
        dir,
        gitdir,
        path: 'core.ignorecase',
        value: ignoreCase,
      })
      await fs.write(`${dir}/README`, 'base\n')
      await add({ fs, dir, gitdir, filepath: 'README' })
      await commit({ fs, dir, gitdir, author, message: 'base' })
      await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await fs.write(`${dir}/${filepath}`, 'theirs\n')
      await add({ fs, dir, gitdir, filepath, force: true })
      await commit({ fs, dir, gitdir, author, message: 'feature' })
      await checkout({ fs, dir, gitdir, ref: 'master' })
      await fs.write(`${dir}/${filepath}`, 'mine\n')
      for (const [file, content] of Object.entries(rules)) {
        await fs.write(
          file === 'info/exclude'
            ? `${gitdirsmfullpath}/${file}`
            : `${dir}/${file}`,
          content
        )
      }

      let error = null
      try {
        await checkout({ fs, dir, gitdir, ref: 'feature' })
      } catch (e) {
        error = e
      }
      expect(error && error.code).toBe(Errors.CheckoutConflictError.code)
      expect(error.data.filepaths).toEqual([filepath])
      expect(await currentBranch({ fs, dir, gitdir })).toBe('master')
      expect(await fs.read(`${dir}/${filepath}`, 'utf8')).toBe('mine\n')
    })
  }
  it('checkout overwrites an untracked file that .git/info/exclude ignores', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-checkout-info-exclude'
    )
    const author = { name: 'Git', email: 'git@example.org' }
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/README`, 'base\n')
    await add({ fs, dir, gitdir, filepath: 'README' })
    await commit({ fs, dir, gitdir, author, message: 'base' })
    await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
    await fs.write(`${dir}/a.lock`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'a.lock' })
    await commit({ fs, dir, gitdir, author, message: 'feature' })
    await checkout({ fs, dir, gitdir, ref: 'master' })
    await fs.write(`${dir}/a.lock`, 'mine\n')
    await fs.write(
      `${gitdirsmfullpath}/info/exclude`,
      '# [a comment] is not a rule\n*.lock\n'
    )

    await checkout({ fs, dir, gitdir, ref: 'feature' })

    expect(await currentBranch({ fs, dir, gitdir })).toBe('feature')
    expect(await fs.read(`${dir}/a.lock`, 'utf8')).toBe('theirs\n')
  })
  // git reads a .gitignore missing from the working tree from the index
  // when it is marked skip-worktree, as sparse checkout does.
  it('checkout keeps a file a skip-worktree .gitignore may not ignore', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } = await makeFixtureAsSubmodule(
      'tmp-checkout-skip-worktree'
    )
    const author = { name: 'Git', email: 'git@example.org' }
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/.gitignore`, '*.lock\n')
    await fs.write(`${dir}/d/.gitignore`, '!a.lock\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    await commit({ fs, dir, gitdir, author, message: 'base' })
    await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
    await fs.write(`${dir}/d/a.lock`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'd/a.lock' })
    await commit({ fs, dir, gitdir, author, message: 'feature' })
    await checkout({ fs, dir, gitdir, ref: 'master' })
    await GitIndexManager.acquire(
      { fs, gitdir: gitdirsmfullpath, cache: {} },
      async function (index) {
        index.entriesMap.get('d/.gitignore').flags.skipWorktree = true
        index._dirty = true
      }
    )
    await fs.rm(`${dir}/d/.gitignore`)
    await fs.write(`${dir}/d/a.lock`, 'mine\n')

    let error = null
    try {
      await checkout({ fs, dir, gitdir, ref: 'feature' })
    } catch (e) {
      error = e
    }
    expect(error && error.code).toBe(Errors.CheckoutConflictError.code)
    expect(await fs.read(`${dir}/d/a.lock`, 'utf8')).toBe('mine\n')
  })
  // `git rm --cached` leaves a file that is in HEAD but not in the index, so it
  // looks untracked. git never overwrites it, even when .gitignore ignores it.
  for (const [kind, ref] of [
    ['a branch with another version', 'different'],
    ['a branch with the same version', 'same'],
    ['the current branch', 'master'],
    ['HEAD', undefined],
  ]) {
    it(`checkout keeps an ignored file removed only from the index: ${kind}`, async () => {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule(
        'tmp-checkout-rm-cached'
      )
      const author = { name: 'Git', email: 'git@example.org' }
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/.gitignore`, '.env\n')
      await fs.write(`${dir}/d/.env`, 'base\n')
      await add({ fs, dir, gitdir, filepath: '.gitignore' })
      await add({ fs, dir, gitdir, filepath: 'd/.env', force: true })
      await commit({ fs, dir, gitdir, author, message: 'base' })
      await branch({ fs, dir, gitdir, ref: 'same' })
      await branch({ fs, dir, gitdir, ref: 'different', checkout: true })
      await fs.write(`${dir}/d/.env`, 'theirs\n')
      await add({ fs, dir, gitdir, filepath: 'd/.env', force: true })
      await commit({ fs, dir, gitdir, author, message: 'different' })
      await checkout({ fs, dir, gitdir, ref: 'master' })
      await remove({ fs, dir, gitdir, filepath: 'd/.env' })
      await fs.write(`${dir}/d/.env`, 'mine\n')

      let error = null
      try {
        await checkout({ fs, dir, gitdir, ref })
      } catch (e) {
        error = e
      }
      expect(error && error.code).toBe(Errors.CheckoutConflictError.code)
      expect(error.data.filepaths).toEqual(['d/.env'])
      expect(await fs.read(`${dir}/d/.env`, 'utf8')).toBe('mine\n')
      expect(await currentBranch({ fs, dir, gitdir })).toBe('master')
      // The removal is still staged.
      expect(await listFiles({ fs, dir, gitdir })).toEqual(['.gitignore'])
    })
  }
  it('checkout keeps an ignored file when a rule file cannot be read', async () => {
    for (const unreadable of ['d/.gitignore', 'info/exclude']) {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule(
          `tmp-checkout-unreadable-${unreadable.length}`
        )
      const author = { name: 'Git', email: 'git@example.org' }
      await init({ fs, dir, gitdir })
      await fs.write(`${dir}/README`, 'base\n')
      await add({ fs, dir, gitdir, filepath: 'README' })
      await commit({ fs, dir, gitdir, author, message: 'base' })
      await branch({ fs, dir, gitdir, ref: 'feature', checkout: true })
      await fs.write(`${dir}/d/a.lock`, 'theirs\n')
      await add({ fs, dir, gitdir, filepath: 'd/a.lock' })
      await commit({ fs, dir, gitdir, author, message: 'feature' })
      await checkout({ fs, dir, gitdir, ref: 'master' })
      await fs.write(`${dir}/d/a.lock`, 'mine\n')
      await fs.write(`${dir}/d/.gitignore`, '*.lock\n')
      await fs.write(`${gitdirsmfullpath}/info/exclude`, '*.lock\n')
      const unreadablePath =
        unreadable === 'info/exclude'
          ? `${gitdirsmfullpath}/info/exclude`
          : `${dir}/${unreadable}`
      // On Windows, `dir` has `\` where the paths read have `/`.
      const slashes = filepath => filepath.replace(/\\/g, '/')
      const readFile = fs._readFile
      fs._readFile = async (filepath, options) => {
        if (slashes(filepath) === slashes(unreadablePath)) {
          throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
        }
        return readFile(filepath, options)
      }

      let error = null
      try {
        await checkout({ fs, dir, gitdir, ref: 'feature' })
      } catch (e) {
        error = e
      }
      fs._readFile = readFile
      expect(error && error.code).toBe(Errors.CheckoutConflictError.code)
      expect(await fs.read(`${dir}/d/a.lock`, 'utf8')).toBe('mine\n')
    }
  })

  describe('a file and a directory swapped only in the working tree', () => {
    const author = {
      name: 'Test',
      email: 'test@example.com',
      timestamp: 1700000000,
      timezoneOffset: 0,
    }

    // `main` and `target` hold the same names, all with another content. Only
    // `target` has `new-file`, `new-dir` and `d/new`, and only `main` has
    // `old-file`.
    async function makeBranches() {
      const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-init')
      const repo = { fs, dir, gitdir }
      await init({ ...repo, defaultBranch: 'main' })
      const save = async (files, message) => {
        for (const [filepath, content] of Object.entries(files)) {
          await fs.write(`${dir}/${filepath}`, content)
          await add({ ...repo, filepath })
        }
        await commit({ ...repo, message, author, committer: author })
      }
      await save({ file: 'main', 'd/sub/a': 'main', 'd/b': 'same' }, 'base')
      await branch({ ...repo, ref: 'target', checkout: true })
      await save(
        {
          file: 'target',
          'd/sub/a': 'target',
          'd/new/a': 'target',
          'new-file': 'target',
          'new-dir/a': 'target',
        },
        'target'
      )
      await checkout({ ...repo, ref: 'main' })
      await save({ 'old-file': 'main' }, 'main')
      return repo
    }

    async function replaceWithDirectory({ fs, dir }, filepath) {
      await fs.rm(`${dir}/${filepath}`)
      await fs.write(`${dir}/${filepath}/nested/mine`, 'mine')
    }

    async function replaceWithFile({ fs, dir }, filepath) {
      await fs.rmdir(`${dir}/${filepath}`, { recursive: true })
      await fs.write(`${dir}/${filepath}`, 'mine')
    }

    const targetFiles = {
      file: 'target',
      'd/sub/a': 'target',
      'd/b': 'same',
      'd/new/a': 'target',
      'new-file': 'target',
      'new-dir/a': 'target',
    }

    async function expectTarget({ fs, dir, gitdir }) {
      for (const [filepath, content] of Object.entries(targetFiles)) {
        expect(await fs.read(`${dir}/${filepath}`, 'utf8')).toBe(content)
      }
      expect(await listFiles({ fs, dir, gitdir })).toEqual(
        Object.keys(targetFiles).sort()
      )
      expect(await currentBranch({ fs, dir, gitdir })).toBe('target')
    }

    for (const nonBlocking of [false, true]) {
      const mode = nonBlocking ? ' (nonBlocking)' : ''

      it(`forced, replaces a directory that took the place of a file${mode}`, async () => {
        const repo = await makeBranches()
        await replaceWithDirectory(repo, 'file')
        await checkout({ ...repo, ref: 'target', force: true, nonBlocking })
        await expectTarget(repo)
        const matrix = await statusMatrix(repo)
        expect(matrix.every(([, ...row]) => row.join() === '1,1,1')).toBe(true)
      })

      it(`forced, replaces a file that took the place of a directory${mode}`, async () => {
        const repo = await makeBranches()
        await replaceWithFile(repo, 'd')
        await checkout({ ...repo, ref: 'target', force: true, nonBlocking })
        await expectTarget(repo)
        const matrix = await statusMatrix(repo)
        expect(matrix.every(([, ...row]) => row.join() === '1,1,1')).toBe(true)
      })
    }

    it('forced, replaces a file that took the place of a nested directory', async () => {
      const repo = await makeBranches()
      await replaceWithFile(repo, 'd/sub')
      await checkout({ ...repo, ref: 'target', force: true })
      await expectTarget(repo)
    })

    it('forced, replaces what is untracked where the target has the other kind', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await fs.write(`${dir}/new-file/mine`, 'mine')
      await fs.rmdir(`${dir}/new-dir`, { recursive: true })
      await fs.write(`${dir}/new-dir`, 'mine')
      await checkout({ ...repo, ref: 'target', force: true })
      await expectTarget(repo)
    })

    it('forced, replaces a file that took the place of a directory the target has as a file', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await checkout({ ...repo, ref: 'target' })
      await remove({ ...repo, filepath: 'new-dir/a' })
      await fs.rmdir(`${dir}/new-dir`, { recursive: true })
      await fs.write(`${dir}/new-dir`, 'now a file')
      await add({ ...repo, filepath: 'new-dir' })
      await branch({ ...repo, ref: 'swapped', checkout: true })
      await commit({ ...repo, message: 'swap', author, committer: author })
      await checkout({ ...repo, ref: 'target' })
      await replaceWithFile(repo, 'new-dir')
      await checkout({ ...repo, ref: 'swapped', force: true })
      expect(await fs.read(`${dir}/new-dir`, 'utf8')).toBe('now a file')
      const files = await listFiles(repo)
      expect(files.filter(path => path.startsWith('new-dir'))).toEqual([
        'new-dir',
      ])
    })

    it('forced, keeps a directory in place of a file the target does not have', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithDirectory(repo, 'old-file')
      await checkout({ ...repo, ref: 'target', force: true })
      await expectTarget(repo)
      expect(await fs.read(`${dir}/old-file/nested/mine`, 'utf8')).toBe('mine')
    })

    it('forced, unstages what was staged in a directory in place of a file', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      for (const filepath of ['file', 'old-file']) {
        await replaceWithDirectory(repo, filepath)
        await add({ ...repo, filepath })
        expect(await listFiles(repo)).toContain(`${filepath}/nested/mine`)
      }
      await checkout({ ...repo, ref: 'target', force: true })
      await expectTarget(repo)
      expect(await fs.read(`${dir}/old-file/nested/mine`, 'utf8')).toBe('mine')
    })

    // The branch `with-module` is `main` with a submodule.
    async function makeModule() {
      const repo = await makeBranches()
      await updateIndex({
        ...repo,
        filepath: 'module',
        oid: await resolveRef({ ...repo, ref: 'main' }),
        mode: 0o160000,
        add: true,
      })
      await branch({ ...repo, ref: 'with-module', checkout: true })
      await commit({ ...repo, message: 'module', author, committer: author })
      return repo
    }

    it('forced, puts a submodule where a file took its place', async () => {
      const repo = await makeModule()
      const { fs, dir } = repo
      await fs.write(`${dir}/module`, 'mine')
      await checkout({ ...repo, ref: 'with-module', force: true })
      expect((await fs.lstat(`${dir}/module`)).isDirectory()).toBe(true)
      await checkout({ ...repo, ref: 'main', force: true })
      await replaceWithFile(repo, 'module')
      await checkout({ ...repo, ref: 'with-module', force: true })
      expect((await fs.lstat(`${dir}/module`)).isDirectory()).toBe(true)
      expect(await listFiles(repo)).toContain('module')
    })

    it('forced with filepaths, keeps a file in place of a submodule for a path inside it', async () => {
      const repo = await makeModule()
      const { fs, dir } = repo
      const inside = {
        ...repo,
        ref: 'with-module',
        force: true,
        filepaths: ['module/readme'],
      }
      await fs.write(`${dir}/module`, 'mine')
      await checkout(inside)
      expect(await fs.read(`${dir}/module`, 'utf8')).toBe('mine')
      await updateIndex({
        ...repo,
        filepath: 'module',
        remove: true,
        force: true,
      })
      await expect(checkout(inside)).rejects.toBeInstanceOf(
        Errors.CheckoutConflictError
      )
      expect(await fs.read(`${dir}/module`, 'utf8')).toBe('mine')
    })

    it('unforced, refuses over a file in place of a directory it writes in, and changes nothing', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithFile(repo, 'd')
      const files = await listFiles(repo)
      const error = await checkout({ ...repo, ref: 'target' }).catch(e => e)
      expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
      expect(error.data.filepaths).toEqual(['d'])
      expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mine')
      expect(await fs.read(`${dir}/file`, 'utf8')).toBe('main')
      expect(await fs.exists(`${dir}/new-file`)).toBe(false)
      expect(await listFiles(repo)).toEqual(files)
      expect(await currentBranch(repo)).toBe('main')
    })

    it('unforced, leaves a file in place of a directory it does not write in', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await branch({ ...repo, ref: 'other', checkout: true })
      await fs.write(`${dir}/file`, 'other')
      await add({ ...repo, filepath: 'file' })
      await commit({ ...repo, message: 'other', author, committer: author })
      await replaceWithFile(repo, 'd')
      await checkout({ ...repo, ref: 'main' })
      expect(await fs.read(`${dir}/file`, 'utf8')).toBe('main')
      expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mine')
    })

    it('forced with filepaths, replaces the file above a path only when that path is written', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithFile(repo, 'd')
      const only = { ...repo, ref: 'target', force: true, noUpdateHead: true }
      await checkout({ ...only, filepaths: ['d/missing', 'd/new/missing'] })
      expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mine')
      await checkout({ ...only, filepaths: ['d/sub/a'] })
      expect(await fs.read(`${dir}/d/sub/a`, 'utf8')).toBe('target')
      expect(await fs.exists(`${dir}/d/b`)).toBe(false)
      expect(await listFiles(repo)).toContain('d/b')
    })

    it('forced with filepaths, keeps the file above a path inside what the target has as a file', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithFile(repo, 'd')
      const files = await listFiles(repo)
      const error = await checkout({
        ...repo,
        ref: 'target',
        force: true,
        filepaths: ['d/b/missing'],
      }).catch(e => e)
      expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
      expect(error.data.filepaths).toEqual(['d'])
      expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mine')
      expect(await listFiles(repo)).toEqual(files)
    })

    it('forced with filepaths, replaces a directory when a directory inside it is selected too', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithDirectory(repo, 'new-file')
      await checkout({
        ...repo,
        ref: 'target',
        force: true,
        noUpdateHead: true,
        filepaths: ['old-file', 'new-file', 'new-file/nested'],
      })
      expect(await fs.read(`${dir}/new-file`, 'utf8')).toBe('target')
      expect(await fs.exists(`${dir}/old-file`)).toBe(false)
    })

    for (const filepath of ['file', 'old-file', 'new-file']) {
      it(`forced with filepaths, keeps a directory in place of ${filepath}, which is not selected`, async () => {
        const repo = await makeBranches()
        const { fs, dir } = repo
        await replaceWithDirectory(repo, filepath)
        const files = await listFiles(repo)
        await expect(
          checkout({
            ...repo,
            ref: 'target',
            force: true,
            filepaths: [`${filepath}/nested/mine`],
          })
        ).rejects.toBeInstanceOf(Errors.CheckoutConflictError)
        expect(await fs.read(`${dir}/${filepath}/nested/mine`, 'utf8')).toBe(
          'mine'
        )
        expect(await listFiles(repo)).toEqual(files)
      })
    }

    describe('where directories have no stats, over an entry staged without stats', () => {
      // As a browser's file system reports them, and as `resetIndex` stages one.
      async function makeSwapped(filepath, repo) {
        repo = repo || (await makeBranches())
        const { fs, dir, gitdir } = repo
        await setConfig({
          fs,
          dir,
          gitdir,
          path: 'core.filemode',
          value: false,
        })
        const oid = await resolveRef({ ...repo, ref: 'main' })
        const { oid: blob } = await readBlob({ ...repo, oid, filepath })
        await updateIndex({ ...repo, filepath, oid: blob })
        await replaceWithDirectory(repo, filepath)
        const lstat = fs.lstat.bind(fs)
        fs.lstat = async path => {
          const stats = await lstat(path)
          if (!stats || !stats.isDirectory()) return stats
          const none = { ctimeMs: 0, mtimeMs: 0, dev: 0, ino: 0 }
          return {
            ...none,
            mode: 0o40000,
            uid: 0,
            gid: 0,
            size: 0,
            isDirectory: () => true,
            isFile: () => false,
            isSymbolicLink: () => false,
          }
        }
        return repo
      }

      it('forced, replaces the directory', async () => {
        const repo = await makeSwapped('file')
        await checkout({ ...repo, ref: 'target', force: true })
        await expectTarget(repo)
      })

      it('forced, keeps it where the target has nothing', async () => {
        const repo = await makeSwapped('old-file')
        const { fs, dir } = repo
        await checkout({ ...repo, ref: 'target', force: true })
        await expectTarget(repo)
        expect(await fs.read(`${dir}/old-file/nested/mine`, 'utf8')).toBe(
          'mine'
        )
      })

      for (const filepath of ['file', 'old-file']) {
        it(`unforced, refuses over it in place of ${filepath}`, async () => {
          const repo = await makeSwapped(filepath)
          const { fs, dir } = repo
          const error = await checkout({ ...repo, ref: 'target' }).catch(e => e)
          expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
          expect(error.data.filepaths).toEqual([filepath])
          expect(await fs.exists(`${dir}/new-file`)).toBe(false)
        })
      }

      it('unforced, refuses over it where the target has a directory', async () => {
        const repo = await makeBranches()
        const { fs, dir } = repo
        await branch({ ...repo, ref: 'directory', checkout: true })
        await remove({ ...repo, filepath: 'file' })
        await fs.rm(`${dir}/file`)
        await fs.write(`${dir}/file/a`, 'target')
        await add({ ...repo, filepath: 'file/a' })
        await commit({ ...repo, message: 'swap', author, committer: author })
        await checkout({ ...repo, ref: 'main' })
        await makeSwapped('file', repo)
        const error = await checkout({ ...repo, ref: 'directory' }).catch(
          e => e
        )
        expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
        expect(error.data.filepaths).toEqual(['file'])
        expect(await fs.exists(`${dir}/file/a`)).toBe(false)
      })
    })

    it('forced with filepaths and without a ref, restores both from the index', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      for (const filepath of ['file', 'd/sub/a']) {
        await fs.write(`${dir}/${filepath}`, 'staged')
        await add({ ...repo, filepath })
      }
      await replaceWithDirectory(repo, 'file')
      await replaceWithFile(repo, 'd')
      await checkout({ ...repo, filepaths: ['file', 'd'], force: true })
      expect(await fs.read(`${dir}/file`, 'utf8')).toBe('staged')
      expect(await fs.read(`${dir}/d/sub/a`, 'utf8')).toBe('staged')
      expect(await statusMatrix(repo)).toEqual([
        ['d/b', 1, 1, 1],
        ['d/sub/a', 1, 2, 2],
        ['file', 1, 2, 2],
        ['old-file', 1, 1, 1],
      ])
      expect(await currentBranch(repo)).toBe('main')
    })

    it('forced, a dry run changes nothing', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithDirectory(repo, 'file')
      await replaceWithFile(repo, 'd')
      await checkout({ ...repo, ref: 'target', force: true, dryRun: true })
      expect(await fs.read(`${dir}/file/nested/mine`, 'utf8')).toBe('mine')
      expect(await fs.read(`${dir}/d`, 'utf8')).toBe('mine')
    })

    it('unforced, refuses over a directory in place of a file it changes', async () => {
      const repo = await makeBranches()
      const { fs, dir } = repo
      await replaceWithDirectory(repo, 'file')
      const error = await checkout({ ...repo, ref: 'target' }).catch(e => e)
      expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
      expect(error.data.filepaths).toEqual(['file'])
      expect(await fs.read(`${dir}/file/nested/mine`, 'utf8')).toBe('mine')
      expect(await fs.exists(`${dir}/new-file`)).toBe(false)
    })
  })
})
