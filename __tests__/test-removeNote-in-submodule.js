/* eslint-env node, browser, jasmine */
import {
  listNotes,
  readTree,
  removeNote,
  writeBlob,
  writeTree,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'
import { commitNotesTree, fanOutNotes } from './__helpers__/fanOutNotes.js'

describe('removeNote', () => {
  it('from default branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-removeNote')
    // Test
    let notes = await listNotes({
      fs,
      gitdir,
    })
    expect(notes.length).toBe(3)
    const oid = await removeNote({
      fs,
      gitdir,
      author: {
        name: 'William Hilton',
        email: 'wmhilton@gmail.com',
        timestamp: 1578937310,
        timezoneOffset: 300,
      },
      oid: '199948939a0b95c6f27668689102496574b2c332',
    })
    notes = await listNotes({
      fs,
      gitdir,
    })
    expect(notes.length).toBe(2)
    expect(oid).toBe('96cc0598c9f2eaac733d0817981039596c0c410f')
  })
  it('from alternate branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-removeNote')
    // Test
    let notes = await listNotes({
      fs,
      gitdir,
      ref: 'refs/notes/alt',
    })
    expect(notes.length).toBe(1)
    const oid = await removeNote({
      fs,
      gitdir,
      author: {
        name: 'William Hilton',
        email: 'wmhilton@gmail.com',
        timestamp: 1578937310,
        timezoneOffset: 300,
      },
      ref: 'refs/notes/alt',
      oid: 'f6d51b1f9a449079f6999be1fb249c359511f164',
    })
    notes = await listNotes({
      fs,
      gitdir,
      ref: 'refs/notes/alt',
    })
    expect(notes.length).toBe(0)
    expect(oid).toBe('cfab6e154843d83173626d8d39d1dbe0f603921b')
  })
  it.each([1, 2])('from %i levels of directories', async depth => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-removeNote')
    await fanOutNotes({ fs, gitdir, depth })
    // Test
    const oid = await removeNote({
      fs,
      gitdir,
      author: {
        name: 'William Hilton',
        email: 'wmhilton@gmail.com',
        timestamp: 1578937310,
        timezoneOffset: 300,
      },
      oid: '199948939a0b95c6f27668689102496574b2c332',
    })
    const notes = await listNotes({ fs, gitdir })
    expect(notes.map(note => note.target)).toEqual([
      '68aba62e560c0ebc3396e8ae9335232cd93a3f60',
      'f6d51b1f9a449079f6999be1fb249c359511f164',
    ])
    // The directory of the removed note is gone too
    const { tree } = await readTree({ fs, gitdir, oid })
    expect(tree.map(entry => entry.path)).toEqual(['68', 'f6'])
  })
  it('keeps a directory that has the name of a note', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-removeNote')
    const readme = await writeBlob({ fs, gitdir, blob: Buffer.from('Hi') })
    const directory = await writeTree({
      fs,
      gitdir,
      tree: [{ mode: '100644', path: 'README', oid: readme, type: 'blob' }],
    })
    const target = 'f6d51b1f9a449079f6999be1fb249c359511f165'
    const tree = [
      { mode: '040000', path: target, oid: directory, type: 'tree' },
    ]
    await commitNotesTree({ fs, gitdir, tree })
    // Test
    const oid = await removeNote({
      fs,
      gitdir,
      author: {
        name: 'William Hilton',
        email: 'wmhilton@gmail.com',
        timestamp: 1578937310,
        timezoneOffset: 300,
      },
      oid: target,
    })
    const result = await readTree({ fs, gitdir, oid })
    expect(result.tree).toEqual(tree)
  })
})
