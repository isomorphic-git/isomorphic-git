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
  readCommit,
  writeTag,
  writeRef,
  init,
  merge,
  writeBlob,
  writeTree,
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

  it('checkout refuses to switch branches while the index has unmerged paths', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    const head = await resolveRef({ fs, dir, gitdir, ref: 'HEAD' })
    await writeRef({
      fs,
      dir,
      gitdir,
      ref: 'refs/remotes/origin/feat',
      value: head,
    })
    // `git checkout` refuses with "you need to resolve your current index
    // first" (git 2.48.1), even for the current branch or a dry run.
    for (const args of [
      { ref: 'other' },
      { ref: 'other', dryRun: true },
      { ref: 'master' },
      {},
      { ref: 'other', filepaths: ['b.txt'] },
      { ref: 'feat' },
    ]) {
      let error = null
      try {
        await checkout({ fs, dir, gitdir, ...args })
      } catch (e) {
        error = e
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe(Errors.UnmergedPathsError.code)
      expect(error.data.filepaths).toEqual(['a.txt', 'c.txt'])
      expect(error.message).toContain('unmerged files: a.txt, c.txt.')
    }
    expect(await currentBranch({ fs, dir, gitdir })).toBe('master')
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toContain('<<<<<<<')
    expect(await fs.read(`${dir}/b.txt`, 'utf8')).toBe('theirs\n')
    expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])
    // Nor is the branch for a remote-tracking branch created.
    let error = null
    try {
      await resolveRef({ fs, dir, gitdir, ref: 'refs/heads/feat' })
    } catch (e) {
      error = e
    }
    expect(error.code).toBe(Errors.NotFoundError.code)
    expect(
      await getConfig({ fs, dir, gitdir, path: 'branch.feat.remote' })
    ).toBeUndefined()

    // Moving HEAD alone leaves the conflict as it is, like `git checkout -b`.
    await checkout({ fs, dir, gitdir, ref: 'other', noCheckout: true })
    expect(await currentBranch({ fs, dir, gitdir })).toBe('other')
    expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])
  })

  it('checkout with force switches branches and drops unmerged paths', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    await checkout({ fs, dir, gitdir, ref: 'other', force: true })
    expect(await currentBranch({ fs, dir, gitdir })).toBe('other')
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('base\n')
    expect(await fs.read(`${dir}/b.txt`, 'utf8')).toBe('base\n')
    expect(await fs.read(`${dir}/c.txt`, 'utf8')).toBe('base\n')
    expect(await unmergedPaths()).toEqual([])
  })

  it('checkout refuses to restore an unmerged path from the index', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // `git checkout -- <path>` fails with "path '<path>' is unmerged".
    for (const [filepaths, unmerged] of [
      [['a.txt'], ['a.txt']],
      [['.'], ['a.txt', 'c.txt']],
    ]) {
      let error = null
      try {
        await checkout({ fs, dir, gitdir, filepaths })
      } catch (e) {
        error = e
      }
      expect(error).not.toBeNull()
      expect(error.code).toBe(Errors.UnmergedPathsError.code)
      expect(error.data.filepaths).toEqual(unmerged)
    }
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toContain('<<<<<<<')
    expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])

    // Only the selected unmerged paths are refused, not other paths.
    await checkout({ fs, dir, gitdir, filepaths: ['b.txt'] })

    // Asked to update HEAD too, it is a checkout of HEAD, which git refuses.
    let error = null
    try {
      await checkout({
        fs,
        dir,
        gitdir,
        filepaths: ['b.txt'],
        noUpdateHead: false,
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.UnmergedPathsError.code)
    expect(await currentBranch({ fs, dir, gitdir })).toBe('master')
  })

  it('checkout with force restores from the index but leaves unmerged paths alone', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // `git checkout -f -- .` warns "path 'a.txt' is unmerged" and skips it,
    // whether or not HEAD is to be updated.
    for (const noUpdateHead of [undefined, false]) {
      await fs.write(`${dir}/b.txt`, 'changed\n')
      await checkout({
        fs,
        dir,
        gitdir,
        filepaths: ['.'],
        noUpdateHead,
        force: true,
      })
      expect(await fs.read(`${dir}/b.txt`, 'utf8')).toBe('theirs\n')
      expect(await fs.read(`${dir}/a.txt`, 'utf8')).toContain('<<<<<<<')
      expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])
    }
  })

  it('checkout of paths from a commit resolves the selected unmerged paths', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // `git checkout HEAD -- .` takes our side of a.txt and resolves it, and
    // leaves c.txt, which HEAD does not have, unmerged.
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'HEAD',
      filepaths: ['.'],
      noUpdateHead: true,
    })
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('ours\n')
    expect(await fs.read(`${dir}/b.txt`, 'utf8')).toBe('base\n')
    expect(await fs.read(`${dir}/c.txt`, 'utf8')).toBe('theirs\n')
    expect(await unmergedPaths()).toEqual(['c.txt'])

    // `git checkout theirs -- c.txt` takes their side of c.txt.
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'theirs',
      filepaths: ['c.txt'],
      noUpdateHead: true,
    })
    expect(await fs.read(`${dir}/c.txt`, 'utf8')).toBe('theirs\n')
    expect(await unmergedPaths()).toEqual([])
    expect(await currentBranch({ fs, dir, gitdir })).toBe('master')
  })

  it('checkout of paths from a commit with force still leaves unmerged paths the commit lacks', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // `git checkout -f HEAD -- .` resolves a.txt and keeps the stages of
    // c.txt, which HEAD does not have.
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'HEAD',
      filepaths: ['.'],
      noUpdateHead: true,
      force: true,
    })
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('ours\n')
    expect(await fs.read(`${dir}/c.txt`, 'utf8')).toBe('theirs\n')
    expect(await unmergedPaths()).toEqual(['c.txt'])
  })

  it('checkout of paths from a commit keeps a directory that holds unmerged paths', async () => {
    // `git checkout [-f] HEAD -- .` keeps the stages of d/c.txt, which master
    // deleted and `theirs` changed, though HEAD has no `d` at all.
    for (const force of [false, true]) {
      const { fs, dir, gitdir, gitdirsmfullpath } =
        await makeFixtureAsSubmodule('test-empty')
      const unmergedPaths = () =>
        GitIndexManager.acquire(
          { fs, gitdir: gitdirsmfullpath, cache: {} },
          async index => index.unmergedPaths
        )
      await fs.mkdir(`${dir}/d`)
      await fs.write(`${dir}/d/c.txt`, 'base\n')
      await fs.write(`${dir}/k.txt`, 'base\n')
      await add({ fs, dir, gitdir, filepath: ['d/c.txt', 'k.txt'] })
      const base = await commit({ fs, dir, gitdir, message: 'base', author })
      await fs.rm(`${dir}/d/c.txt`)
      await remove({ fs, dir, gitdir, filepath: 'd/c.txt' })
      await fs.write(`${dir}/k.txt`, 'ours\n')
      await add({ fs, dir, gitdir, filepath: 'k.txt' })
      await commit({ fs, dir, gitdir, message: 'ours', author })
      await fs.write(`${dir}/d/c.txt`, 'theirs\n')
      await add({ fs, dir, gitdir, filepath: 'd/c.txt' })
      await commit({
        fs,
        dir,
        gitdir,
        ref: 'refs/heads/theirs',
        parent: [base],
        message: 'theirs',
        author,
      })
      await expectMergeConflict({ fs, dir, gitdir })

      await checkout({
        fs,
        dir,
        gitdir,
        ref: 'HEAD',
        filepaths: ['.'],
        noUpdateHead: true,
        force,
      })
      expect(await fs.read(`${dir}/d/c.txt`, 'utf8')).toBe('theirs\n')
      expect(await unmergedPaths()).toEqual(['d/c.txt'])
    }
  })

  it('checkout of a directory from a commit forgets the unmerged paths it replaces', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // d/c.txt: deleted by master, changed by `theirs`.
    await fs.mkdir(`${dir}/d`)
    await fs.write(`${dir}/d/c.txt`, 'base\n')
    await add({ fs, dir, gitdir, filepath: 'd/c.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.rm(`${dir}/d/c.txt`)
    await remove({ fs, dir, gitdir, filepath: 'd/c.txt' })
    const ours = await commit({ fs, dir, gitdir, message: 'ours', author })
    await fs.write(`${dir}/d/c.txt`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'd/c.txt' })
    await commit({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/theirs',
      parent: [base],
      message: 'theirs',
      author,
    })
    // In `file`, d is a file.
    const oid = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('d\n') })
    await commit({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/file',
      parent: [ours],
      message: 'file',
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [{ mode: '100644', path: 'd', oid, type: 'blob' }],
      }),
    })
    await expectMergeConflict({ fs, dir, gitdir })

    // A cache kept across calls must not remember d/c.txt as unmerged once
    // the file d has replaced the directory.
    const cache = {}
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'file',
      filepaths: ['d'],
      noUpdateHead: true,
      cache,
    })
    expect(await fs.read(`${dir}/d`, 'utf8')).toBe('d\n')
    expect(await unmergedPaths()).toEqual([])
    await checkout({ fs, dir, gitdir, ref: 'file', cache })
    expect(await currentBranch({ fs, dir, gitdir })).toBe('file')
  })

  it('checkout of paths from a commit replaces a selected unmerged file with a directory', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    // In `dir`, a.txt is a directory.
    const oid = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('dir\n') })
    const subtree = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [{ mode: '100644', path: 'inside', oid, type: 'blob' }],
    })
    await commit({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/dir',
      message: 'dir',
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [{ mode: '040000', path: 'a.txt', oid: subtree, type: 'tree' }],
      }),
    })

    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // `git checkout dir -- a.txt` writes the directory over the conflict.
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'dir',
      filepaths: ['a.txt'],
      noUpdateHead: true,
    })
    expect(await fs.read(`${dir}/a.txt/inside`, 'utf8')).toBe('dir\n')
    expect(await unmergedPaths()).toEqual(['c.txt'])
  })

  it('checkout of a directory from a commit keeps an untracked file where the index holds unmerged paths', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    // d/sub/c.txt: deleted by master, changed by `theirs`.
    await fs.mkdir(`${dir}/d`)
    await fs.mkdir(`${dir}/d/sub`)
    await fs.write(`${dir}/d/sub/c.txt`, 'base\n')
    await add({ fs, dir, gitdir, filepath: 'd/sub/c.txt' })
    const base = await commit({ fs, dir, gitdir, message: 'base', author })
    await fs.rm(`${dir}/d/sub/c.txt`)
    await remove({ fs, dir, gitdir, filepath: 'd/sub/c.txt' })
    const ours = await commit({ fs, dir, gitdir, message: 'ours', author })
    await fs.write(`${dir}/d/sub/c.txt`, 'theirs\n')
    await add({ fs, dir, gitdir, filepath: 'd/sub/c.txt' })
    await commit({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/theirs',
      parent: [base],
      message: 'theirs',
      author,
    })
    // In `file`, d is a file.
    const oid = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('d\n') })
    await commit({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/file',
      parent: [ours],
      message: 'file',
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: [{ mode: '100644', path: 'd', oid, type: 'blob' }],
      }),
    })
    await expectMergeConflict({ fs, dir, gitdir })
    // An untracked file d/sub takes the place of the unmerged directory.
    await fs.rm(`${dir}/d/sub/c.txt`)
    await fs.rmdir(`${dir}/d/sub`)
    await fs.write(`${dir}/d/sub`, 'untracked\n')

    let error = null
    try {
      await checkout({
        fs,
        dir,
        gitdir,
        ref: 'file',
        filepaths: ['d'],
        noUpdateHead: true,
      })
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.CheckoutConflictError.code)
    expect(await fs.read(`${dir}/d/sub`, 'utf8')).toBe('untracked\n')
    expect(await unmergedPaths()).toEqual(['d/sub/c.txt'])
  })

  it('checkout of paths from a commit replaces a directory at a selected unmerged file', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    await fs.rm(`${dir}/a.txt`)
    await fs.mkdir(`${dir}/a.txt`)
    await fs.write(`${dir}/a.txt/inside`, 'untracked\n')
    const checkoutA = () =>
      checkout({
        fs,
        dir,
        gitdir,
        ref: 'HEAD',
        filepaths: ['a.txt'],
        noUpdateHead: true,
      })

    // A directory holding an untracked file is a conflict.
    let error = null
    try {
      await checkoutA()
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.CheckoutConflictError.code)
    expect(await fs.read(`${dir}/a.txt/inside`, 'utf8')).toBe('untracked\n')
    expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])

    // An empty one is replaced, like `git checkout HEAD -- a.txt` does.
    await fs.rm(`${dir}/a.txt/inside`)
    await checkoutA()
    expect(await fs.read(`${dir}/a.txt`, 'utf8')).toBe('ours\n')
    expect(await unmergedPaths()).toEqual(['c.txt'])
  })

  it('checkout keeps a selected unmerged file when replacing the directory in its place fails', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    await fs.rm(`${dir}/a.txt`)
    await fs.mkdir(`${dir}/a.txt`)
    const checkoutA = onProgress =>
      checkout({
        fs,
        dir,
        gitdir,
        ref: 'HEAD',
        filepaths: ['a.txt'],
        noUpdateHead: true,
        onProgress,
      })

    // A file created in the directory after it was found empty is kept.
    // a.txt is the first path analyzed, after its directory was read.
    let created = false
    let error = null
    try {
      await checkoutA(async ({ phase }) => {
        if (phase === 'Analyzing workdir' && !created) {
          created = true
          await fs.write(`${dir}/a.txt/new`, 'new\n')
        }
      })
    } catch (e) {
      error = e
    }
    expect(created).toBe(true)
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.CheckoutConflictError.code)
    expect(await fs.read(`${dir}/a.txt/new`, 'utf8')).toBe('new\n')
    expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])

    // A blob that cannot be written leaves the stages in the index.
    await fs.rm(`${dir}/a.txt/new`)
    const { oid } = await hashBlob({ object: 'ours\n' })
    await fs.rm(
      `${gitdirsmfullpath}/objects/${oid.slice(0, 2)}/${oid.slice(2)}`
    )
    error = null
    try {
      await checkoutA()
    } catch (e) {
      error = e
    }
    expect(error).not.toBeNull()
    expect(await unmergedPaths()).toEqual(['a.txt', 'c.txt'])
  })

  it('checkout compares an unmerged path with the commit by all of its stages', async () => {
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await makeModeConflict({ fs, dir, gitdir })
    const unmergedPaths = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => index.unmergedPaths
      )
    const stagedModes = () =>
      GitIndexManager.acquire(
        { fs, gitdir: gitdirsmfullpath, cache: {} },
        async index => {
          const staged = {}
          for (const entry of index) {
            staged[entry.path] = entry.stages
              .map((stage, i) => stage && `${i} ${stage.mode.toString(8)}`)
              .filter(Boolean)
          }
          return staged
        }
      )
    // x.sh: executable at the base, deleted by us, made non-executable by
    // them. Its stage 1 matches `base` exactly and stage 3 matches `theirs`.

    // A path visited only to reach a selected path under it is left alone.
    await checkout({
      fs,
      dir,
      gitdir,
      ref: 'theirs',
      filepaths: ['x.sh/inside'],
      noUpdateHead: true,
    })
    expect(await unmergedPaths()).toEqual(['x.sh'])

    // `git checkout -f base` replaces x.sh and drops its stages.
    await checkout({ fs, dir, gitdir, ref: 'base', force: true })
    expect(await currentBranch({ fs, dir, gitdir })).toBe('base')
    expect(await unmergedPaths()).toEqual([])
    expect(await stagedModes()).toEqual({ 'x.sh': ['0 100755'] })
  })
})

const author = {
  name: 'Mr. Test',
  email: 'mrtest@example.com',
  timestamp: 1262356920,
  timezoneOffset: -0,
}

/**
 * Leave a merge stopped on conflicts: master and `theirs` both change a.txt,
 * master deletes c.txt and `theirs` changes it. `theirs` also changes b.txt,
 * and `other` stays at the base commit.
 */
async function makeConflict({ fs, dir, gitdir }) {
  await fs.write(`${dir}/a.txt`, 'base\n')
  await fs.write(`${dir}/b.txt`, 'base\n')
  await fs.write(`${dir}/c.txt`, 'base\n')
  await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.txt', 'c.txt'] })
  const base = await commit({ fs, dir, gitdir, message: 'base', author })
  await branch({ fs, dir, gitdir, ref: 'other' })

  await fs.write(`${dir}/a.txt`, 'ours\n')
  await add({ fs, dir, gitdir, filepath: 'a.txt' })
  await fs.rm(`${dir}/c.txt`)
  await remove({ fs, dir, gitdir, filepath: 'c.txt' })
  await commit({ fs, dir, gitdir, message: 'ours', author })

  await fs.write(`${dir}/a.txt`, 'theirs\n')
  await fs.write(`${dir}/b.txt`, 'theirs\n')
  await fs.write(`${dir}/c.txt`, 'theirs\n')
  await add({ fs, dir, gitdir, filepath: ['a.txt', 'b.txt', 'c.txt'] })
  await commit({
    fs,
    dir,
    gitdir,
    ref: 'refs/heads/theirs',
    parent: [base],
    message: 'theirs',
    author,
  })

  await expectMergeConflict({ fs, dir, gitdir })
}

/**
 * Leave a merge stopped on a modify/delete conflict that only changes a mode:
 * x.sh is executable at `base`, master deletes it and `theirs` makes it
 * non-executable. The trees are built directly, so the modes do not depend on
 * the file system.
 */
async function makeModeConflict({ fs, dir, gitdir }) {
  const oid = await writeBlob({ fs, dir, gitdir, blob: Buffer.from('x\n') })
  const makeCommit = async (ref, entries, parent) =>
    commit({
      fs,
      dir,
      gitdir,
      ref: `refs/heads/${ref}`,
      parent,
      message: ref,
      author,
      tree: await writeTree({
        fs,
        dir,
        gitdir,
        tree: entries.map(mode => ({ mode, path: 'x.sh', oid, type: 'blob' })),
      }),
    })
  const base = await makeCommit('base', ['100755'], [])
  await makeCommit('master', [], [base])
  await makeCommit('theirs', ['100644'], [base])
  await expectMergeConflict({ fs, dir, gitdir })
}

async function expectMergeConflict({ fs, dir, gitdir }) {
  let error = null
  try {
    await merge({
      fs,
      dir,
      gitdir,
      ours: 'master',
      theirs: 'theirs',
      abortOnConflict: false,
      author,
    })
  } catch (e) {
    error = e
  }
  expect(error.code).toBe(Errors.MergeConflictError.code)
}
