/* eslint-env node, browser, jasmine */
import { Errors, readNote, writeBlob } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'
import { commitNotesTree, fanOutNotes } from './__helpers__/fanOutNotes.js'

describe('readNote', () => {
  it('to a commit', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    // Test
    const note = await readNote({
      fs,
      gitdir,
      oid: 'f6d51b1f9a449079f6999be1fb249c359511f164',
    })
    expect(Buffer.from(note).toString('utf8')).toEqual(
      'This is a note about a commit.\n'
    )
  })
  it('to a tree', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    // Test
    const note = await readNote({
      fs,
      gitdir,
      oid: '199948939a0b95c6f27668689102496574b2c332',
    })
    expect(Buffer.from(note).toString('utf8')).toEqual(
      'This is a note about a tree.\n'
    )
  })
  it('to a blob', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    // Test
    const note = await readNote({
      fs,
      gitdir,
      oid: '68aba62e560c0ebc3396e8ae9335232cd93a3f60',
    })
    expect(Buffer.from(note).toString('utf8')).toEqual(
      'This is a note about a blob.\n'
    )
  })
  it('from an alternate branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    // Test
    const note = await readNote({
      fs,
      gitdir,
      ref: 'refs/notes/alt',
      oid: 'f6d51b1f9a449079f6999be1fb249c359511f164',
    })
    expect(Buffer.from(note).toString('utf8')).toEqual(
      'This is alternate note about a commit.\n'
    )
  })
  it.each([1, 2])('from %i levels of directories', async depth => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    await fanOutNotes({ fs, gitdir, depth })
    // Test
    const note = await readNote({
      fs,
      gitdir,
      oid: 'f6d51b1f9a449079f6999be1fb249c359511f164',
    })
    expect(Buffer.from(note).toString('utf8')).toEqual(
      'This is a note about a commit.\n'
    )
  })
  it('throws if there is no note in the directories', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    await fanOutNotes({ fs, gitdir })
    // Test
    let error = null
    try {
      await readNote({
        fs,
        gitdir,
        oid: 'f6d51b1f9a449079f6999be1fb249c359511f165',
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.NotFoundError).toBe(true)
  })
  it('throws if a symbolic link has the name of the note', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-readNote')
    const target = 'f6d51b1f9a449079f6999be1fb249c359511f165'
    const oid = await writeBlob({ fs, gitdir, blob: Buffer.from('a link') })
    await commitNotesTree({
      fs,
      gitdir,
      tree: [{ mode: '120000', path: target, oid, type: 'blob' }],
    })
    // Test
    let error = null
    try {
      await readNote({ fs, gitdir, oid: target })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error instanceof Errors.NotFoundError).toBe(true)
  })
})
