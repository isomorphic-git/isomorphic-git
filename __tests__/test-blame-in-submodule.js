/* eslint-env node, browser, jasmine */
import { Errors, blame } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'
import { parseBlamePorcelain } from './__helpers__/parseBlamePorcelain.js'

// The fixture was made with canonical git. Next to it is what
// `git blame --first-parent --porcelain` prints for each file.
async function gitBlame(fs, dir, name) {
  const output = await fs.read(`${dir}/${name}.porcelain`, 'utf8')
  return parseBlamePorcelain(output)
}

describe('blame', () => {
  it('finds the commit that last changed each line', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'lines.txt' })
    expect(lines.length).toBe(10)
    // a line added by the second commit
    expect(lines[4]).toEqual({
      text: 'india',
      oid: '0c7c744d93c00e1c317c06b30766b3002e34b49c',
      originalLine: 3,
      author: {
        name: 'Bob',
        email: 'bob@example.com',
        timestamp: 1700172800,
        timezoneOffset: 300,
      },
      committer: {
        name: 'Alice',
        email: 'alice@example.com',
        timestamp: 1700176400,
        timezoneOffset: -120,
      },
    })
    // lines from the root commit, added, changed and moved lines,
    // and a line that came in through a merge
    expect(lines).toEqual(await gitBlame(fs, dir, 'lines.txt'))
  })
  it('starts from ref', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({
      fs,
      gitdir,
      filepath: 'lines.txt',
      ref: 'side',
    })
    expect(lines).toEqual(await gitBlame(fs, dir, 'lines.txt.side'))
  })
  it('a file in a subdirectory', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'dir/sub/nested.txt' })
    expect(lines[3].text).toBe('naïve café')
    expect(lines).toEqual(await gitBlame(fs, dir, 'nested.txt'))
  })
  it('a file with CRLF line endings', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'crlf.txt' })
    expect(lines.map(line => line.text)).toEqual(['one\r', 'TWO\r', 'three\r'])
    expect(lines).toEqual(await gitBlame(fs, dir, 'crlf.txt'))
  })
  it('a file with no newline at the end', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'noeol.txt' })
    expect(lines.map(line => line.text)).toEqual(['top', 'bottom', 'last'])
    expect(lines).toEqual(await gitBlame(fs, dir, 'noeol.txt'))
  })
  it('an empty file', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'empty.txt' })
    expect(lines).toEqual([])
  })
  it('stops at the boundary of a shallow clone', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-blame')
    // what `git clone --depth 4` leaves in the shallow file
    await fs.write(
      `${gitdirsmfullpath}/shallow`,
      '50f68079d26c621af95a1112e38a9969dd94a913\n'
    )
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'lines.txt' })
    expect(lines).toEqual(await gitBlame(fs, dir, 'lines.txt.shallow'))
  })
  it('a file that was a submodule before', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({ fs, gitdir, filepath: 'was-module' })
    expect(lines).toEqual(await gitBlame(fs, dir, 'was-module'))
  })
  it('a symlink that was a file before, and a file that was a symlink', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    for (const filepath of ['was-file', 'was-link']) {
      const lines = await blame({ fs, gitdir, filepath, ref: 'types' })
      expect(lines).toEqual(await gitBlame(fs, dir, filepath))
    }
  })
  it('a file that became executable', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    const lines = await blame({
      fs,
      gitdir,
      filepath: 'script.sh',
      ref: 'types',
    })
    expect(lines).toEqual(await gitBlame(fs, dir, 'script.sh'))
  })
  it('a file that does not exist', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    let error = null
    try {
      await blame({ fs, gitdir, filepath: 'missing.txt' })
    } catch (err) {
      error = err
    }
    expect(error instanceof Errors.NotFoundError).toBe(true)
    expect(error.caller).toBe('git.blame')
  })
  it('a binary file', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    let error = null
    try {
      await blame({ fs, gitdir, filepath: 'binary.bin' })
    } catch (err) {
      error = err
    }
    expect(error instanceof Errors.BlameBinaryFileError).toBe(true)
    expect(error.data).toEqual({ filepath: 'binary.bin' })
  })
  it('a directory or a submodule', async () => {
    // Setup
    const { fs, gitdir } = await makeFixtureAsSubmodule('test-blame')
    // Test
    for (const filepath of ['dir', 'module']) {
      let error = null
      try {
        await blame({ fs, gitdir, filepath })
      } catch (err) {
        error = err
      }
      expect(error instanceof Errors.ObjectTypeError).toBe(true)
      expect(error.data.filepath).toBe(filepath)
    }
  })
})
