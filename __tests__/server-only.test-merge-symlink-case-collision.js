/* eslint-env node, jasmine */
import * as _fs from 'fs'
import { promises as fsp } from 'fs'
import * as os from 'os'
import { join } from 'path'

import * as git from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'
import { makeCaseInsensitiveFS } from './__helpers__/makeCaseInsensitiveFS.js'

// With `abortOnConflict: false`, merge writes the merged tree to the working
// directory. On a case-insensitive filesystem (Windows, macOS by default) the
// tracked paths `X` and `x` are one file, so when `X` is a symlink the file `x`
// must not be written through it. (node-only: needs real symlinks.)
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

/**
 * The writes in the working tree can run concurrently, and the race only shows
 * now and then. Make it happen every time: a symlink is created only once a
 * write or mkdir at the same path (ignoring case) has started, and that write
 * or mkdir goes on once the symlink exists. Either side stops waiting after
 * 500 ms.
 */
function makeCollidingFS(wrapped, dir) {
  const fs = wrapped.promises
  const events = new Map()
  const event = name => {
    if (!events.has(name)) {
      let done
      const promise = new Promise(resolve => (done = resolve))
      events.set(name, { promise, resolve: done })
    }
    return events.get(name)
  }
  const key = filepath => filepath.slice(dir.length + 1).toLowerCase()
  const waitFor = name =>
    Promise.race([
      event(name).promise,
      new Promise(resolve => setTimeout(resolve, 500)),
    ])
  const heldUntilLinked =
    method =>
    async (filepath, ...args) => {
      if (filepath.startsWith(`${dir}/`)) {
        event(`write ${key(filepath)}`).resolve()
        await waitFor(`link ${key(filepath)}`)
      }
      return fs[method](filepath, ...args)
    }
  return {
    promises: {
      ...fs,
      writeFile: heldUntilLinked('writeFile'),
      mkdir: heldUntilLinked('mkdir'),
      symlink: async (target, filepath, ...args) => {
        await waitFor(`write ${key(filepath)}`)
        await fs.symlink(target, filepath, ...args)
        event(`link ${key(filepath)}`).resolve()
      },
    },
  }
}

const author = { name: 't', email: 't@t', timestamp: 1000, timezoneOffset: 0 }
const PAYLOAD = 'payload\n'
const SENTINEL = 'outside\n'

/**
 * `conf` conflicts, so merging `theirs` into `main` stops and writes the
 * merged tree, with the entries `theirEntries` adds, to the working tree.
 */
async function mergeWith(wrapFs, theirEntries) {
  const {
    _fs: rawFs,
    dir,
    gitdir,
  } = await makeFixture('test-merge-symlink-case-collision')
  const disk = wrapFs(rawFs, dir)
  const fs = makeCollidingFS(disk, dir)
  const outside = `${dir}-outside`
  await fsp.mkdir(outside)
  const victim = `${outside}/victim`
  await fsp.writeFile(victim, SENTINEL)
  await git.init({ fs, dir, gitdir, defaultBranch: 'main' })

  const blob = s => git.writeBlob({ fs, dir, gitdir, blob: Buffer.from(s) })
  const tree = entries => git.writeTree({ fs, dir, gitdir, tree: entries })
  const commit = async (entries, parent) =>
    git.writeCommit({
      fs,
      dir,
      gitdir,
      commit: {
        message: 'm\n',
        tree: await tree(entries),
        parent,
        author,
        committer: author,
      },
    })
  const entry = async (mode, path, content) => ({
    mode,
    path,
    oid: await blob(content),
    type: 'blob',
  })
  const conf = content => entry('100644', 'conf', content)
  const base = await commit([await conf('base\n')], [])
  const ours = await commit([await conf('ours\n')], [base])
  const theirs = await commit(
    [
      await conf('theirs\n'),
      ...(await theirEntries({ entry, tree, outside, victim })),
    ],
    [base]
  )
  for (const [ref, value] of [
    ['refs/heads/main', ours],
    ['refs/heads/theirs', theirs],
  ]) {
    await git.writeRef({ fs, dir, gitdir, ref, value, force: true })
  }
  await git.checkout({ fs, dir, gitdir, ref: 'main', force: true })

  let error
  try {
    await git.merge({
      fs,
      dir,
      gitdir,
      ours: 'main',
      theirs: 'theirs',
      abortOnConflict: false,
      author,
    })
  } catch (e) {
    error = e
  }
  return { error, disk: disk.promises, dir, outside, victim }
}

const filesystems = [
  // Runs everywhere, so Linux CI covers the collision too.
  ['emulated case-insensitive fs', canSymlink, makeCaseInsensitiveFS],
  ['real fs', canSymlink && tmpdirIsCaseInsensitive, rawFs => rawFs],
]

for (const [label, enabled, wrapFs] of filesystems) {
  const describeIf = enabled ? describe : describe.skip
  describeIf(`merge symlink case collision (${label})`, () => {
    it('does not write a file through a symlink whose name differs only in case', async () => {
      const names = ['a', 'b']
      const { error, disk, dir, victim } = await mergeWith(
        wrapFs,
        async ({ entry, victim }) => {
          const pairs = []
          for (const name of names) {
            pairs.push(
              await entry('120000', name.toUpperCase(), victim),
              await entry('100644', name, PAYLOAD)
            )
          }
          return pairs
        }
      )

      expect(await fsp.readFile(victim, 'utf8')).toBe(SENTINEL)
      expect(error && error.code).toBe('MergeConflictError')
      for (const name of names) {
        const path = `${dir}/${name}`
        expect((await disk.lstat(path)).isSymbolicLink()).toBe(false)
        expect(await disk.readFile(path, 'utf8')).toBe(PAYLOAD)
      }
    })

    it('does not write below a symlink whose name differs only in case', async () => {
      // `X` points at a directory outside; `x/L` would be created in it.
      const { error, outside } = await mergeWith(
        wrapFs,
        async ({ entry, tree, outside }) => [
          await entry('120000', 'X', outside),
          {
            mode: '040000',
            path: 'x',
            oid: await tree([await entry('120000', 'L', 'anywhere')]),
            type: 'tree',
          },
        ]
      )

      expect(await fsp.readdir(outside)).toEqual(['victim'])
      expect(error && error.code).toBe('UnsafeFilepathError')
    })
  })
}
