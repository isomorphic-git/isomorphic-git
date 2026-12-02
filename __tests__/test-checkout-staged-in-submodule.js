/* eslint-env node, browser, jasmine */

import {
  Errors,
  add,
  annotatedTag,
  branch,
  checkout,
  commit,
  currentBranch,
  init,
  merge,
  resolveRef,
  statusMatrix,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

const author = {
  name: 'Mr. Test',
  email: 'mrtest@example.com',
  timestamp: 1262356920,
  timezoneOffset: 0,
}

async function write(fs, dir, filepath, contents) {
  await fs.write(`${dir}/${filepath}`, contents, 'utf8')
}

describe('checkout staged edits', () => {
  async function twoCommits() {
    const { fs, dir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir })
    await write(fs, dir, 'same.txt', 'base')
    await write(fs, dir, 'moved.txt', 'base')
    await add({ fs, dir, filepath: 'same.txt' })
    await add({ fs, dir, filepath: 'moved.txt' })
    const baseOid = await commit({ fs, dir, author, message: 'base' })
    await branch({ fs, dir, ref: 'other' })
    await write(fs, dir, 'moved.txt', 'remote')
    await add({ fs, dir, filepath: 'moved.txt' })
    await commit({ fs, dir, author, message: 'move on master' })
    return { fs, dir, baseOid }
  }

  it('keeps a staged edit and still updates a file the other branch changed', async () => {
    const { fs, dir } = await twoCommits()
    await write(fs, dir, 'same.txt', 'staged')
    await add({ fs, dir, filepath: 'same.txt' })

    await checkout({ fs, dir, ref: 'other' })

    expect(await fs.read(`${dir}/same.txt`, 'utf8')).toBe('staged')
    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('base')
    expect(await currentBranch({ fs, dir })).toBe('other')
    expect(
      await statusMatrix({ fs, dir, filepaths: ['same.txt', 'moved.txt'] })
    ).toEqual([
      ['moved.txt', 1, 1, 1],
      ['same.txt', 1, 2, 2],
    ])
  })

  it('conflicts when the index and the other branch both changed the file', async () => {
    const { fs, dir } = await twoCommits()
    await write(fs, dir, 'moved.txt', 'local')
    await add({ fs, dir, filepath: 'moved.txt' })

    let error = null
    try {
      await checkout({ fs, dir, ref: 'other' })
    } catch (e) {
      error = e
    }

    expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
    expect(error.data.filepaths).toEqual(['moved.txt'])
    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('local')
    expect(await currentBranch({ fs, dir })).toBe('master')
  })

  it('peels an annotated tag baseline that points at the checkout target', async () => {
    const { fs, dir } = await twoCommits()
    await checkout({ fs, dir, ref: 'other' })
    await merge({
      fs,
      dir,
      ours: 'other',
      theirs: 'master',
      fastForward: true,
      author,
    })
    await annotatedTag({
      fs,
      dir,
      ref: 'target-tag',
      message: 'target',
      tagger: author,
    })

    await checkout({ fs, dir, ref: 'other', baseline: 'target-tag' })

    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('remote')
  })

  it('updates files when HEAD already names the commit being checked out', async () => {
    const { fs, dir } = await twoCommits()
    await checkout({ fs, dir, ref: 'other' })
    await merge({
      fs,
      dir,
      ours: 'other',
      theirs: 'master',
      fastForward: true,
      author,
    })

    await checkout({ fs, dir, ref: 'other' })

    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('remote')
    expect(await fs.read(`${dir}/same.txt`, 'utf8')).toBe('base')
  })

  it('conflicts when both branches added the same new path', async () => {
    const { fs, dir } = await makeFixtureAsSubmodule('test-init')
    await init({ fs, dir })
    await write(fs, dir, 'same.txt', 'base')
    await add({ fs, dir, filepath: 'same.txt' })
    await commit({ fs, dir, author, message: 'base' })
    await branch({ fs, dir, ref: 'other' })
    await write(fs, dir, 'added.txt', 'remote')
    await add({ fs, dir, filepath: 'added.txt' })
    await commit({ fs, dir, author, message: 'add on master' })
    await checkout({ fs, dir, ref: 'other' })
    await write(fs, dir, 'added.txt', 'local')
    await add({ fs, dir, filepath: 'added.txt' })

    let error = null
    try {
      await checkout({ fs, dir, ref: 'master' })
    } catch (e) {
      error = e
    }

    expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
    expect(error.data.filepaths).toEqual(['added.txt'])
    expect(await fs.read(`${dir}/added.txt`, 'utf8')).toBe('local')
  })

  it('refuses the incoming commit before a fast-forward moves the branch', async () => {
    const { fs, dir } = await twoCommits()
    await checkout({ fs, dir, ref: 'other' })
    await write(fs, dir, 'moved.txt', 'local')
    await add({ fs, dir, filepath: 'moved.txt' })
    const head = await resolveRef({ fs, dir, ref: 'HEAD' })

    let error = null
    try {
      await checkout({
        fs,
        dir,
        ref: 'master',
        baseline: head,
        dryRun: true,
        noUpdateHead: true,
      })
    } catch (e) {
      error = e
    }

    expect(error).toBeInstanceOf(Errors.CheckoutConflictError)
    expect(error.data.filepaths).toEqual(['moved.txt'])
    expect(await resolveRef({ fs, dir, ref: 'HEAD' })).toBe(head)
    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('local')
  })

  it('force replaces a staged edit with the other branch', async () => {
    const { fs, dir } = await twoCommits()
    await write(fs, dir, 'same.txt', 'staged')
    await add({ fs, dir, filepath: 'same.txt' })

    await checkout({ fs, dir, ref: 'other', force: true })

    expect(await fs.read(`${dir}/same.txt`, 'utf8')).toBe('base')
    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('base')
    expect(
      await statusMatrix({ fs, dir, filepaths: ['same.txt', 'moved.txt'] })
    ).toEqual([
      ['moved.txt', 1, 1, 1],
      ['same.txt', 1, 1, 1],
    ])
  })

  it('keeps a staged edit when the branch ref already points at the new commit', async () => {
    const { fs, dir, baseOid } = await twoCommits()
    await checkout({ fs, dir, ref: 'other' })
    await write(fs, dir, 'same.txt', 'staged')
    await add({ fs, dir, filepath: 'same.txt' })
    await merge({
      fs,
      dir,
      ours: 'other',
      theirs: 'master',
      fastForward: true,
      author,
    })
    expect(await resolveRef({ fs, dir, ref: 'HEAD' })).not.toBe(baseOid)

    await checkout({ fs, dir, ref: 'other', baseline: baseOid })

    expect(await fs.read(`${dir}/same.txt`, 'utf8')).toBe('staged')
    expect(await fs.read(`${dir}/moved.txt`, 'utf8')).toBe('remote')
    expect(
      await statusMatrix({ fs, dir, filepaths: ['same.txt', 'moved.txt'] })
    ).toEqual([
      ['moved.txt', 1, 1, 1],
      ['same.txt', 1, 2, 2],
    ])
  })
})
