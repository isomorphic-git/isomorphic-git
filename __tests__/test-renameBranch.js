/* eslint-env node, browser, jasmine */
import * as path from 'path'

import {
  Errors,
  renameBranch,
  currentBranch,
  getConfig,
  listBranches,
  setConfig,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { makeFailingFS } from './__helpers__/makeFailingFS.js'

describe('renameBranch', () => {
  it('branch already exists', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    let error = null
    // Test
    try {
      await renameBranch({
        fs,
        dir,
        gitdir,
        oldref: 'test-branch',
        ref: 'existing-branch',
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.AlreadyExistsError).toBe(true)
  })

  it('invalid new branch name', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    let error = null
    // Test
    try {
      await renameBranch({
        fs,
        dir,
        gitdir,
        oldref: 'test-branch',
        ref: 'inv@{id..branch.lock',
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.InvalidRefNameError).toBe(true)
  })

  it('invalid old branch name', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    let error = null
    // Test
    try {
      await renameBranch({
        fs,
        dir,
        gitdir,
        ref: 'other-branch',
        oldref: 'inv@{id..branch.lock',
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.InvalidRefNameError).toBe(true)
  })

  it('missing ref argument', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    let error = null
    // Test
    try {
      // @ts-ignore
      await renameBranch({ fs, dir, gitdir, oldref: 'test-branch' })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.MissingParameterError).toBe(true)
  })

  it('missing oldref argument', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    let error = null
    // Test
    try {
      // @ts-ignore
      await renameBranch({ fs, dir, gitdir, ref: 'other-branch' })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.MissingParameterError).toBe(true)
  })

  it('rename branch', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    // Test
    await renameBranch({
      fs,
      dir,
      gitdir,
      oldref: 'test-branch',
      ref: 'other-branch',
    })
    const files = await fs.readdir(path.resolve(gitdir, 'refs', 'heads'))
    expect(files.includes('test-branch')).toBe(false)
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('master')
  })

  it('rename branch and checkout', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    // Test
    await renameBranch({
      fs,
      dir,
      gitdir,
      oldref: 'test-branch-2',
      ref: 'other-branch-2',
      checkout: true,
    })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('other-branch-2')
  })

  it('rename current branch', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-renameBranch')
    // Test
    await renameBranch({
      fs,
      dir,
      gitdir,
      oldref: 'master',
      ref: 'other-branch',
    })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('other-branch')

    await renameBranch({
      fs,
      dir,
      gitdir,
      oldref: 'other-branch',
      ref: 'master',
    })
    expect(await currentBranch({ fs, dir, gitdir })).toEqual('master')
  })

  it('moves the config of the branch to the new name', async () => {
    // Setup
    const { fs, gitdir } = await makeFixture('test-renameBranch')
    await setConfig({
      fs,
      gitdir,
      path: 'branch.test-branch.remote',
      value: 'origin',
    })
    await setConfig({
      fs,
      gitdir,
      path: 'branch.test-branch.merge',
      value: 'refs/heads/test-branch',
    })
    // Test
    await renameBranch({
      fs,
      gitdir,
      oldref: 'test-branch',
      ref: 'other-branch',
    })
    expect(
      await getConfig({ fs, gitdir, path: 'branch.other-branch.remote' })
    ).toBe('origin')
    expect(
      await getConfig({ fs, gitdir, path: 'branch.other-branch.merge' })
    ).toBe('refs/heads/test-branch')
    expect(
      await getConfig({ fs, gitdir, path: 'branch.test-branch.remote' })
    ).toBeUndefined()
    expect(
      await getConfig({ fs, gitdir, path: 'branch.test-branch.merge' })
    ).toBeUndefined()
  })

  it('rename a branch without config does not write the config', async () => {
    // Setup
    const { _fs, fs, gitdir } = await makeFixture('test-renameBranch')
    const configReadOnlyFs = makeFailingFS(
      _fs,
      filepath => /[\\/]config$/.test(filepath),
      filepath =>
        new DOMException(`Blocked write to '${filepath}'`, 'SecurityError'),
      ['writeFile']
    )
    // Test
    await renameBranch({
      fs: configReadOnlyFs,
      gitdir,
      oldref: 'test-branch',
      ref: 'other-branch',
    })
    const branches = await listBranches({ fs, gitdir })
    expect(branches.includes('test-branch')).toBe(false)
    expect(branches.includes('other-branch')).toBe(true)
  })
})
