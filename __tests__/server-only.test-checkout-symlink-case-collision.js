/* eslint-env node, jasmine */
import * as _fs from 'fs'
import { promises as fsp } from 'fs'
import * as os from 'os'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { makeCaseInsensitiveFS } from './__helpers__/makeCaseInsensitiveFS.js'

// On a case-insensitive filesystem (Windows, macOS by default) the tracked
// paths `X` and `x` are one file. When `X` is a symlink, checkout must not
// write the regular file `x` through it. (node-only: needs real symlinks.)
function probeTmpdir(check) {
  const probe = _fs.mkdtempSync(join(os.tmpdir(), 'case-probe-'))
  try {
    return check(probe)
  } catch (e) {
    return false
  } finally {
    _fs.rmSync(probe, { recursive: true, force: true })
  }
}

// Windows refuses symlinks without Developer Mode or admin rights.
const canSymlink = probeTmpdir(probe => {
  _fs.symlinkSync('target', join(probe, 'link'))
  return true
})
const tmpdirIsCaseInsensitive = probeTmpdir(probe => {
  _fs.writeFileSync(join(probe, 'a'), '')
  return _fs.existsSync(join(probe, 'A'))
})

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }
const PAYLOAD = 'payload\n'
const SENTINEL = 'outside\n'

async function setup(name, wrapFs) {
  const { _fs: rawFs, dir, gitdir } = await makeFixture(name)
  const fs = wrapFs(rawFs, dir)
  const victim = `${dir}-victim`
  await fsp.writeFile(victim, SENTINEL)
  await git.init({ fs, dir, gitdir })
  await git.setConfig({ fs, dir, gitdir, path: 'core.symlinks', value: true })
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
  // Look at the working tree through the same fs checkout used.
  const disk = fs.promises
  const lstat = name => disk.lstat(`${dir}/${name}`)
  const read = name => disk.readFile(`${dir}/${name}`, 'utf8')
  return { dir, disk, victim, commit, checkout, link, file, lstat, read }
}

const filesystems = [
  // Runs everywhere, so Linux CI covers the collision too.
  ['emulated case-insensitive fs', canSymlink, makeCaseInsensitiveFS],
  ['real fs', canSymlink && tmpdirIsCaseInsensitive, rawFs => rawFs],
]

for (const [label, enabled, wrapFs] of filesystems) {
  const describeIf = enabled ? describe : describe.skip
  describeIf(`checkout symlink case collision (${label})`, () => {
    for (const nonBlocking of [false, true]) {
      it(`does not write a new file through a symlink whose name differs only in case (nonBlocking: ${nonBlocking})`, async () => {
        const { victim, commit, checkout, link, file, lstat, read } =
          await setup('test-checkout-symlink-case-collision', wrapFs)
        // The first checkout puts the symlink `X` on disk; the second adds `x`.
        const first = await commit([await link('X')], [])
        await checkout(first, nonBlocking)
        expect((await lstat('X')).isSymbolicLink()).toBe(true)

        await checkout(
          await commit([await link('X'), await file('x')], [first]),
          nonBlocking
        )

        expect(await fsp.readFile(victim, 'utf8')).toBe(SENTINEL)
        expect((await lstat('x')).isSymbolicLink()).toBe(false)
        expect(await read('x')).toBe(PAYLOAD)
      })

      it(`does not write through a symlink checked out at the same time (nonBlocking: ${nonBlocking})`, async () => {
        const { victim, commit, checkout, link, file, lstat, read } =
          await setup('test-checkout-symlink-case-collision', wrapFs)
        // Several colliding pairs in one tree. The files are written first,
        // then each symlink finds its name taken, and checkout reports that.
        const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
        const tree = []
        for (const name of names) {
          tree.push(await link(name.toUpperCase()), await file(name))
        }
        let error
        try {
          await checkout(await commit(tree, []), nonBlocking)
        } catch (e) {
          error = e
        }
        expect(await fsp.readFile(victim, 'utf8')).toBe(SENTINEL)
        expect(error && error.code).toBe('MultipleGitError')
        expect(error.errors.map(e => e.code)).toEqual(names.map(() => 'EEXIST'))
        for (const name of names) {
          expect((await lstat(name)).isSymbolicLink()).toBe(false)
          expect(await read(name)).toBe(PAYLOAD)
        }
      })

      it(`does not delete a regular file written in the same checkout when force-replacing a colliding symlink (nonBlocking: ${nonBlocking})`, async () => {
        const { dir, disk, victim, commit, checkout, link, file, lstat, read } =
          await setup('test-checkout-symlink-collision-force', wrapFs)
        const first = await commit([await link('X')], [])
        await checkout(first, nonBlocking)
        // Simulate regular file `X` replacing symlink `X` on disk while index still holds `120000`.
        await disk.unlink(`${dir}/X`)
        await disk.writeFile(`${dir}/X`, victim, 'utf8')

        let error
        try {
          await checkout(
            await commit([await link('X'), await file('x')], [first]),
            nonBlocking
          )
        } catch (e) {
          error = e
        }
        expect(await fsp.readFile(victim, 'utf8')).toBe(SENTINEL)
        if (
          label === 'emulated case-insensitive fs' ||
          tmpdirIsCaseInsensitive
        ) {
          expect(error && error.code).toBe('MultipleGitError')
          expect(error.errors.map(e => e.code)).toEqual(['EEXIST'])
          expect((await lstat('x')).isSymbolicLink()).toBe(false)
          expect(await read('x')).toBe(PAYLOAD)
        }
      })
    }
  })
}
