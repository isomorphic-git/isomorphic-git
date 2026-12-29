/* eslint-env node, browser, jasmine */
import {
  commit,
  listNotes,
  readTree,
  resolveRef,
  writeTree,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'
import { fanOutNotes } from './__helpers__/fanOutNotes.js'

describe('listNotes', () => {
  it('from default branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listNotes')
    // Test
    const notes = await listNotes({
      fs,
      gitdir,
    })
    expect(notes.length).toBe(3)
    expect(notes).toEqual([
      {
        note: '0bd2dc08e06dafbcdfe1c97fc64a99d0f206ef78',
        target: '199948939a0b95c6f27668689102496574b2c332',
      },
      {
        note: '6e2160d80f201db57a02415c47da5037ecc7c27f',
        target: '68aba62e560c0ebc3396e8ae9335232cd93a3f60',
      },
      {
        note: '40f0ba45e23b41630eabae9f4fc8d5007e37fcd6',
        target: 'f6d51b1f9a449079f6999be1fb249c359511f164',
      },
    ])
  })
  it('from alternate branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listNotes')
    // Test
    const notes = await listNotes({
      fs,
      gitdir,
      ref: 'refs/notes/alt',
    })
    expect(notes.length).toBe(1)
    expect(notes).toEqual([
      {
        note: '73ec9c00618d8ebb2648c47c9b05d78227569728',
        target: 'f6d51b1f9a449079f6999be1fb249c359511f164',
      },
    ])
  })
  it('from non-existant branch', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listNotes')
    // Test
    const notes = await listNotes({
      fs,
      gitdir,
      ref: 'refs/notes/alt2',
    })
    expect(notes.length).toBe(0)
    expect(notes).toEqual([])
  })
  it.each([1, 2])('from %i levels of directories', async depth => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listNotes')
    const notes = await listNotes({ fs, gitdir })
    await fanOutNotes({ fs, gitdir, depth })
    // Test
    expect(notes.length).toBe(3)
    expect(await listNotes({ fs, gitdir })).toEqual(notes)
  })
  it('skips files that are not notes', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-listNotes')
    const notes = await listNotes({ fs, gitdir })
    const { tree } = await readTree({
      fs,
      gitdir,
      oid: await resolveRef({ fs, gitdir, ref: 'refs/notes/commits' }),
    })
    const readme = { ...tree[0], path: 'README' }
    await commit({
      fs,
      gitdir,
      ref: 'refs/notes/commits',
      message: 'Add a file that is not a note',
      tree: await writeTree({ fs, gitdir, tree: [...tree, readme] }),
      author: {
        name: 'William Hilton',
        email: 'wmhilton@gmail.com',
        timestamp: 1578937310,
        timezoneOffset: 300,
      },
    })
    // Test
    expect(await listNotes({ fs, gitdir })).toEqual(notes)
  })
})
