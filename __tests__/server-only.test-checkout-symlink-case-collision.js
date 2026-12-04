/* eslint-env node, jasmine */
import * as _fs from 'fs'
import { promises as fsp } from 'fs'
import * as os from 'os'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

// On a case-insensitive filesystem (Windows, macOS by default) the tracked
// paths `X` and `x` are one file. When `X` is a symlink, checkout must not
// write the regular file `x` through it. (node-only: needs real symlinks.
// Skipped where the filesystem holding the fixtures is case-sensitive.)
function tmpdirIsCaseInsensitive() {
  const probe = _fs.mkdtempSync(join(os.tmpdir(), 'case-probe-'))
  try {
    _fs.writeFileSync(join(probe, 'a'), '')
    return _fs.existsSync(join(probe, 'A'))
  } finally {
    _fs.rmSync(probe, { recursive: true, force: true })
  }
}

const describeIfCaseInsensitive = tmpdirIsCaseInsensitive()
  ? describe
  : describe.skip

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }
const PAYLOAD = 'payload\n'
const SENTINEL = 'outside\n'

async function setup(name) {
  const { fs, dir, gitdir } = await makeFixture(name)
  const victim = `${dir}-victim`
  await fsp.writeFile(victim, SENTINEL)
  await git.init({ fs, dir, gitdir })
  const blob = s => git.writeBlob({ fs, dir, gitdir, blob: Buffer.from(s) })
  const commit = async (tree, parent) =>
    git.writeCommit({
      fs,
      dir,
      gitdir,
      commit: {
        message: 'm\n',
        tree: await git.writeTree({ fs, dir, gitdir, tree }),
        parent,
        author,
        committer: author,
      },
    })
  const checkout = async (value, nonBlocking) => {
    await git.writeRef({
      fs,
      dir,
      gitdir,
      ref: 'refs/heads/master',
      value,
      force: true,
    })
    await git.checkout({
      fs,
      dir,
      gitdir,
      ref: 'master',
      force: true,
      nonBlocking,
    })
  }
  const link = async name => ({
    mode: '120000',
    path: name,
    oid: await blob(victim),
    type: 'blob',
  })
  const file = async name => ({
    mode: '100644',
    path: name,
    oid: await blob(PAYLOAD),
    type: 'blob',
  })
  return { dir, victim, commit, checkout, link, file }
}

describeIfCaseInsensitive('checkout symlink case collision', () => {
  for (const nonBlocking of [false, true]) {
    it(`does not write a new file through a symlink whose name differs only in case (nonBlocking: ${nonBlocking})`, async () => {
      const { dir, victim, commit, checkout, link, file } = await setup(
        'test-checkout-symlink-case-collision'
      )
      // The first checkout puts the symlink `X` on disk; the second adds `x`.
      const first = await commit([await link('X')], [])
      await checkout(first, nonBlocking)
      expect((await fsp.lstat(join(dir, 'X'))).isSymbolicLink()).toBe(true)

      await checkout(
        await commit([await link('X'), await file('x')], [first]),
        nonBlocking
      )

      expect(await fsp.readFile(victim, 'utf8')).toBe(SENTINEL)
      const x = await fsp.lstat(join(dir, 'x'))
      expect(x.isSymbolicLink()).toBe(false)
      expect(await fsp.readFile(join(dir, 'x'), 'utf8')).toBe(PAYLOAD)
    })

    it(`does not write through a symlink checked out at the same time (nonBlocking: ${nonBlocking})`, async () => {
      const { dir, victim, commit, checkout, link, file } = await setup(
        'test-checkout-symlink-case-collision'
      )
      // Several colliding pairs in one tree. Whether checkout succeeds or
      // reports the collision, the files must be written inside the working
      // tree and nothing outside it.
      const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
      const tree = []
      for (const name of names) {
        tree.push(await link(name.toUpperCase()), await file(name))
      }
      try {
        await checkout(await commit(tree, []), nonBlocking)
      } catch (e) {}
      expect(await fsp.readFile(victim, 'utf8')).toBe(SENTINEL)
      for (const name of names) {
        expect((await fsp.lstat(join(dir, name))).isSymbolicLink()).toBe(false)
        expect(await fsp.readFile(join(dir, name), 'utf8')).toBe(PAYLOAD)
      }
    })
  }
})
