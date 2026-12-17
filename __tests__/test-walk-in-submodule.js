// @ts-nocheck
/* eslint-env node, browser, jasmine */
import {
  walk,
  WORKDIR,
  TREE,
  STAGE,
  setConfig,
  add,
  commit,
  hashBlob,
  updateIndex,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('walk', () => {
  it('can walk using WORKDIR, TREE, and STAGE', async () => {
    // Setup
    const { fs, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')
    // Test
    const matrix = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR(), TREE(), STAGE()],
      map: (filepath, [workdir, tree, stage]) => [
        filepath,
        !!workdir,
        !!tree,
        !!stage,
      ],
    })
    expect(matrix).toEqual([
      ['.', true, true, true],
      ['.git', true, false, false],
      ['a.txt', true, true, true],
      ['b.txt', true, true, true],
      ['c.txt', false, true, true],
      ['d.txt', true, false, false],
      ['folder', true, true, true],
      ['folder/1.txt', true, true, true],
      ['folder/2.txt', true, false, false],
      ['folder/3.txt', true, false, true],
    ])
  })

  it('can populate type, mode, oid, and content', async () => {
    // Setup
    const { fs, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')

    // BrowserFS has a design quirk where HTTPRequestFS has a default mode of 555 for everything,
    // meaning that files have the executable bit set by default!
    const isBrowserFS = !!fs._original_unwrapped_fs.getRootFS
    const FILEMODE = isBrowserFS ? 0o100755 : 0o100644
    const SYMLINKMODE = isBrowserFS ? 0o100755 : 0o120000

    // Test
    const matrix = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR(), TREE({ ref: 'HEAD' }), STAGE()],
      map: async (filepath, [workdir, tree, stage]) => [
        filepath,
        workdir && {
          type: await workdir.type(),
          mode: await workdir.mode(),
          oid: await workdir.oid(),
          content:
            (await workdir.content()) &&
            Buffer.from(await workdir.content()).toString('utf8'),
          hasStat: !!(await workdir.stat()),
        },
        tree && {
          type: await tree.type(),
          mode: await tree.mode(),
          oid: await tree.oid(),
          content:
            (await tree.content()) &&
            Buffer.from(await tree.content()).toString('utf8'),
          hasStat: !!(await tree.stat()),
        },
        stage && {
          type: await stage.type(),
          mode: await stage.mode(),
          oid: await stage.oid(),
          content:
            (await stage.content()) &&
            Buffer.from(await stage.content()).toString('utf8'),
          hasStat: !!(await stage.stat()),
        },
      ],
    })
    expect(matrix).toEqual([
      [
        '.',
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: undefined,
          hasStat: true,
        },
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: '49a23584c8bc3a928250e5fd164131f2eb0f2e4c',
          hasStat: false,
        },
        {
          type: 'tree',
          mode: undefined,
          content: undefined,
          oid: undefined,
          hasStat: false,
        },
      ],
      [
        '.git',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'gitdir: ../.git/modules/mysubmodule\n',
          oid: 'fcef7abb5d2b9a5d89a44d8d5b487349018ba04b',
          hasStat: true,
        },
        null,
        null,
      ],
      [
        'a.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'Hello\n',
          oid: 'e965047ad7c57865823c7d992b1d046ea66edf78',
          hasStat: true,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: 'Hello\n',
          oid: 'e965047ad7c57865823c7d992b1d046ea66edf78',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: 'e965047ad7c57865823c7d992b1d046ea66edf78',
          hasStat: true,
        },
      ],
      [
        'b.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'world!!!',
          oid: '77787b8f756d76b1d470f0dbb919d5d35dc55ef8',
          hasStat: true,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: 'world!',
          oid: 'c944ebc28f05731ef588ac6298485ba5e8bf3704',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: 'c944ebc28f05731ef588ac6298485ba5e8bf3704',
          hasStat: true,
        },
      ],
      [
        'c.txt',
        null,
        {
          type: 'blob',
          mode: 0o100644,
          content: '!!!',
          oid: '08faabdc782b92e1e8d371fdd13b30c0a3f54676',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: '08faabdc782b92e1e8d371fdd13b30c0a3f54676',
          hasStat: true,
        },
      ],
      [
        'd.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'Hello again',
          oid: '895a23b41a53a99670b5fd4092e4199e3a328e02',
          hasStat: true,
        },
        null,
        null,
      ],
      [
        'folder',
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: undefined,
          hasStat: true,
        },
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: '341e54913a3a43069f2927cc0f703e5a9f730df1',
          hasStat: false,
        },
        {
          type: 'tree',
          mode: undefined,
          content: undefined,
          oid: undefined,
          hasStat: false,
        },
      ],
      [
        'folder/1.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: '',
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: true,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: '',
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: true,
        },
      ],
      [
        'folder/2.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: '',
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: true,
        },
        null,
        null,
      ],
      [
        'folder/3.txt',
        {
          type: 'blob',
          mode: SYMLINKMODE,
          content: '1.txt',
          oid: '7999426c516ffbbae9136d93dc44e89091d35a13',
          hasStat: true,
        },
        null,
        {
          type: 'blob',
          mode: 0o120000,
          content: undefined,
          oid: '7999426c516ffbbae9136d93dc44e89091d35a13',
          hasStat: true,
        },
      ],
    ])
  })

  it('autocrlf respected when gitconfig changes', async () => {
    // Setup
    const { fs, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')
    // BrowserFS has a design quirk where HTTPRequestFS has a default mode of 555 for everything,
    // meaning that files have the executable bit set by default!

    const isBrowserFS = !!fs._original_unwrapped_fs.getRootFS
    const FILEMODE = isBrowserFS ? 0o100755 : 0o100644
    const SYMLINKMODE = isBrowserFS ? 0o100755 : 0o120000
    const toWalkerResult = async walker => {
      return {
        type: await walker.type(),
        mode: await walker.mode(),
        oid: await walker.oid(),
        content:
          (await walker.content()) &&
          Buffer.from(await walker.content()).toString('utf8'),
        hasStat: !!(await walker.stat()),
      }
    }

    // Test
    let matrix = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR(), TREE({ ref: 'HEAD' }), STAGE()],
      map: async (filepath, [workdir, tree, stage]) => [
        filepath,
        workdir && (await toWalkerResult(workdir)),
        tree && (await toWalkerResult(tree)),
        stage && (await toWalkerResult(stage)),
      ],
    })

    const expectedMatrix = [
      [
        '.',
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: undefined,
          hasStat: true,
        },
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: '49a23584c8bc3a928250e5fd164131f2eb0f2e4c',
          hasStat: false,
        },
        {
          type: 'tree',
          mode: undefined,
          content: undefined,
          oid: undefined,
          hasStat: false,
        },
      ],
      [
        '.git',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'gitdir: ../.git/modules/mysubmodule\n',
          oid: 'fcef7abb5d2b9a5d89a44d8d5b487349018ba04b',
          hasStat: true,
        },
        null,
        null,
      ],
      [
        'a.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'Hello\n',
          oid: 'e965047ad7c57865823c7d992b1d046ea66edf78',
          hasStat: true,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: 'Hello\n',
          oid: 'e965047ad7c57865823c7d992b1d046ea66edf78',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: 'e965047ad7c57865823c7d992b1d046ea66edf78',
          hasStat: true,
        },
      ],
      [
        'b.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'world!!!',
          oid: '77787b8f756d76b1d470f0dbb919d5d35dc55ef8',
          hasStat: true,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: 'world!',
          oid: 'c944ebc28f05731ef588ac6298485ba5e8bf3704',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: 'c944ebc28f05731ef588ac6298485ba5e8bf3704',
          hasStat: true,
        },
      ],
      [
        'c.txt',
        null,
        {
          type: 'blob',
          mode: 0o100644,
          content: '!!!',
          oid: '08faabdc782b92e1e8d371fdd13b30c0a3f54676',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: '08faabdc782b92e1e8d371fdd13b30c0a3f54676',
          hasStat: true,
        },
      ],
      [
        'd.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: 'Hello again',
          oid: '895a23b41a53a99670b5fd4092e4199e3a328e02',
          hasStat: true,
        },
        null,
        null,
      ],
      [
        'folder',
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: undefined,
          hasStat: true,
        },
        {
          type: 'tree',
          mode: 0o40000,
          content: undefined,
          oid: '341e54913a3a43069f2927cc0f703e5a9f730df1',
          hasStat: false,
        },
        {
          type: 'tree',
          mode: undefined,
          content: undefined,
          oid: undefined,
          hasStat: false,
        },
      ],
      [
        'folder/1.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: '',
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: true,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: '',
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: false,
        },
        {
          type: 'blob',
          mode: 0o100644,
          content: undefined,
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: true,
        },
      ],
      [
        'folder/2.txt',
        {
          type: 'blob',
          mode: FILEMODE,
          content: '',
          oid: 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391',
          hasStat: true,
        },
        null,
        null,
      ],
      [
        'folder/3.txt',
        {
          type: 'blob',
          mode: SYMLINKMODE,
          content: '1.txt',
          oid: '7999426c516ffbbae9136d93dc44e89091d35a13',
          hasStat: true,
        },
        null,
        {
          type: 'blob',
          mode: 0o120000,
          content: undefined,
          oid: '7999426c516ffbbae9136d93dc44e89091d35a13',
          hasStat: true,
        },
      ],
    ]
    expect(matrix).toEqual(expectedMatrix)

    // Check oid + content updates when changing autocrlf to true
    await setConfig({
      fs,
      gitdir: gitdirsmfullpath,
      path: 'core.autocrlf',
      value: true,
    })
    await fs.write(dir + '/a.txt', 'Hello\r\nagain', {
      mode: 0o666,
    })

    matrix = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR(), TREE({ ref: 'HEAD' }), STAGE()],
      map: async (filepath, [workdir, tree, stage]) => [
        filepath,
        workdir && (await toWalkerResult(workdir)),
        tree && (await toWalkerResult(tree)),
        stage && (await toWalkerResult(stage)),
      ],
    })

    // core.autocrlf is true \r\n should be replaced with \n
    expectedMatrix[2][1] = {
      type: 'blob',
      mode: 0o100644,
      content: 'Hello\nagain',
      oid: 'e855bd8b67cc7ee321e4dec1b9e5b17e13aec8e1',
      hasStat: true,
    }
    expectedMatrix[2][3].mode = FILEMODE
    expectedMatrix[7][3].mode = FILEMODE
    expect(matrix).toEqual(expectedMatrix)

    // Check oid + content updates when changing autocrlf back to false
    await setConfig({
      fs,
      gitdir: gitdirsmfullpath,
      path: 'core.autocrlf',
      value: false,
    })

    matrix = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR(), TREE({ ref: 'HEAD' }), STAGE()],
      map: async (filepath, [workdir, tree, stage]) => [
        filepath,
        workdir && (await toWalkerResult(workdir)),
        tree && (await toWalkerResult(tree)),
        stage && (await toWalkerResult(stage)),
      ],
    })

    // core.autocrlf is false \r\n should not be replaced with \n
    expectedMatrix[2][1] = {
      type: 'blob',
      mode: 0o100644,
      content: 'Hello\r\nagain',
      oid: '8d4f7af538be6af26291dc33eb1fde39b558dbea',
      hasStat: true,
    }
    expect(matrix).toEqual(expectedMatrix)
  })

  it('symlink content returns target path, not target file content', async () => {
    const { fs, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')

    // BrowserFS has a design quirk where HTTPRequestFS has a default mode of 555 for everything,
    // meaning that files have the executable bit set by default!
    const isBrowserFS = !!fs._original_unwrapped_fs.getRootFS
    const SYMLINKMODE = isBrowserFS ? 0o100755 : 0o120000

    await fs._symlink('a.txt', `${dir}/link-to-a.txt`)

    const result = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR()],
      map: async (filepath, [workdir]) => {
        if (filepath === 'link-to-a.txt' && workdir) {
          return {
            type: await workdir.type(),
            mode: await workdir.mode(),
            content: Buffer.from(await workdir.content()).toString('utf8'),
          }
        }
      },
    })

    const entry = result.find(Boolean)
    expect(entry).toBeDefined()
    expect(entry.type).toBe('blob')
    expect(entry.mode).toBe(SYMLINKMODE)
    expect(entry.content).toBe('a.txt')
  })

  it('symlink oid works for non-existent targets', async () => {
    const { fs, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')

    // BrowserFS has a design quirk where HTTPRequestFS has a default mode of 555 for everything,
    // meaning that files have the executable bit set by default!
    const isBrowserFS = !!fs._original_unwrapped_fs.getRootFS
    const SYMLINKMODE = isBrowserFS ? 0o100755 : 0o120000

    await fs._symlink('non-existent-file.txt', `${dir}/broken-link.txt`)

    const result = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR()],
      map: async (filepath, [workdir]) => {
        if (filepath === 'broken-link.txt' && workdir) {
          return {
            type: await workdir.type(),
            mode: await workdir.mode(),
            content: Buffer.from(await workdir.content()).toString('utf8'),
            oid: await workdir.oid(),
          }
        }
      },
    })

    const entry = result.find(Boolean)
    expect(entry).toBeDefined()
    expect(entry.type).toBe('blob')
    expect(entry.mode).toBe(SYMLINKMODE)
    expect(entry.content).toBe('non-existent-file.txt')
    expect(entry.oid).toBeDefined()
  })

  it('symlink content matches what git stores (target path, not dereferenced content)', async () => {
    const { fs, dir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')

    // Create and commit a symlink so it exists in TREE
    await fs._symlink('a.txt', `${dir}/link-to-a.txt`)
    await add({ fs, dir, gitdir: gitdirsmfullpath, filepath: 'link-to-a.txt' })
    await commit({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      message: 'add symlink',
      author: { name: 'test', email: 'test@test.com' },
    })

    // Git stores symlinks as blobs containing the target PATH, not the target's content.
    // This matches `git cat-file blob <symlink-oid>` behavior.
    const result = await walk({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
      trees: [WORKDIR(), TREE({ ref: 'HEAD' })],
      map: async (filepath, [workdir, tree]) => {
        if (filepath === 'link-to-a.txt' && workdir && tree) {
          return {
            filepath,
            workdir: {
              oid: await workdir.oid(),
              content: Buffer.from(await workdir.content()).toString('utf8'),
            },
            tree: {
              oid: await tree.oid(),
              content: Buffer.from(await tree.content()).toString('utf8'),
            },
          }
        }
      },
    })

    const entry = result.find(Boolean)
    expect(entry).toBeDefined()
    expect(entry.workdir.oid).toBe(entry.tree.oid)
    expect(entry.workdir.content).toBe(entry.tree.content)
    expect(entry.tree.content).toBe('a.txt')

    const computedOid = (
      await hashBlob({
        object: entry.workdir.content,
      })
    ).oid
    expect(computedOid).toBe(entry.workdir.oid)
  })

  it('writes a stat refresh asked for after the walk has finished', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-walk')
    // A tracked, unmodified file with blank stat info in the index
    await fs.write(`${dir}/e.txt`, 'e')
    const { oid } = await hashBlob({ object: 'e' })
    await updateIndex({ fs, dir, gitdir, filepath: 'e.txt', oid, add: true })
    // Count the writes to the index file
    let indexWrites = 0
    const write = fs.write.bind(fs)
    fs.write = (filepath, ...args) => {
      if (filepath === `${gitdirsmfullpath}/index`) indexWrites++
      return write(filepath, ...args)
    }
    // Test
    const [entry] = await walk({
      fs,
      dir,
      gitdir,
      trees: [WORKDIR()],
      map: async (filepath, [workdir]) =>
        filepath === 'e.txt' ? workdir : undefined,
    })
    // Nothing asked for the oid during the walk, so there was nothing to write
    expect(indexWrites).toBe(0)
    // The walk is over, so this refresh is written right away
    expect(await entry.oid()).toBe(oid)
    expect(indexWrites).toBe(1)
    // The stat info is up to date now, so the next walk has nothing to write
    await walk({
      fs,
      dir,
      gitdir,
      trees: [WORKDIR()],
      map: async (filepath, [workdir]) =>
        filepath === 'e.txt' ? workdir.oid() : undefined,
    })
    expect(indexWrites).toBe(1)
  })

  it('does not refresh an entry that changed during the walk', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('test-walk')
    // A tracked, unmodified file with blank stat info in the index
    await fs.write(`${dir}/e.txt`, 'e')
    const { oid } = await hashBlob({ object: 'e' })
    await updateIndex({ fs, dir, gitdir, filepath: 'e.txt', oid, add: true })
    // Test
    await walk({
      fs,
      dir,
      gitdir,
      trees: [WORKDIR()],
      map: async (filepath, [workdir]) => {
        if (filepath !== 'e.txt') return
        // Queue a refresh for the old content, then stage new content
        // before the walk ends and the queue is written.
        await workdir.oid()
        await fs.write(`${dir}/e.txt`, 'changed')
        await add({ fs, dir, gitdir, filepath: 'e.txt' })
      },
    })
    // The queued refresh must not overwrite the newer entry
    const { oid: changed } = await hashBlob({ object: 'changed' })
    const [staged] = await walk({
      fs,
      dir,
      gitdir,
      trees: [STAGE()],
      map: async (filepath, [stage]) =>
        filepath === 'e.txt' ? stage.oid() : undefined,
    })
    expect(staged).toBe(changed)
  })

  it('checks the index once per walk, changed files included', async () => {
    // Setup
    const {
      fs,
      dir,
      gitdirsmfullpath: gitdir,
    } = await makeFixtureAsSubmodule('test-walk')
    const files = ['f1.txt', 'f2.txt', 'f3.txt', 'f4.txt', 'f5.txt']
    for (const filepath of files) {
      await fs.write(`${dir}/${filepath}`, filepath)
      await add({ fs, dir, gitdir, filepath })
    }
    // A tracked, unmodified file with blank stat info in the index
    await fs.write(`${dir}/e.txt`, 'e')
    const { oid } = await hashBlob({ object: 'e' })
    await updateIndex({ fs, dir, gitdir, filepath: 'e.txt', oid, add: true })
    let indexChecks = 0
    const lstat = fs.lstat.bind(fs)
    fs.lstat = (filepath, ...args) => {
      if (filepath === `${gitdir}/index`) indexChecks++
      return lstat(filepath, ...args)
    }
    // Test
    await walk({
      fs,
      dir,
      gitdir,
      // No stat refresh, so `flush` does not check the index
      trees: [WORKDIR({ refresh: false })],
      map: async (filepath, [workdir]) =>
        files.includes(filepath) || filepath === 'e.txt'
          ? workdir.oid()
          : undefined,
    })
    expect(indexChecks).toBe(1)
  })
  it('hashes at most 8 changed files at a time', async () => {
    // Setup
    const {
      fs,
      dir,
      gitdirsmfullpath: gitdir,
    } = await makeFixtureAsSubmodule('test-walk')
    // Tracked, unmodified files with blank stat info in the index
    const files = []
    for (let i = 0; i < 40; i++) {
      const filepath = `h${i}.txt`
      files.push(filepath)
      await fs.write(`${dir}/${filepath}`, filepath)
      const { oid } = await hashBlob({ object: filepath })
      await updateIndex({ fs, dir, gitdir, filepath, oid, add: true })
    }
    let reading = 0
    let maxReading = 0
    // Hold reads until 8 are in flight, so the count does not depend on
    // how fast each read is. With a lower limit the test times out.
    let saturated
    const allSlotsUsed = new Promise(resolve => (saturated = resolve))
    const read = fs.read.bind(fs)
    fs.read = async (filepath, ...args) => {
      const hashed = files.some(f => filepath.endsWith(`/${f}`))
      if (hashed) {
        maxReading = Math.max(maxReading, ++reading)
        if (reading >= 8) saturated()
        await allSlotsUsed
      }
      try {
        return await read(filepath, ...args)
      } finally {
        if (hashed) reading--
      }
    }
    // Test
    const firstOids = []
    let firstBatchDone
    const firstBatch = new Promise(resolve => (firstBatchDone = resolve))
    setTimeout(async function check() {
      if (firstOids.length < 20) return setTimeout(check, 1)
      await Promise.all(firstOids)
      firstBatchDone()
    }, 1)
    await walk({
      fs,
      dir,
      gitdir,
      trees: [WORKDIR({ refresh: false })],
      // The second batch asks only once the first is done, so it needs
      // the slots the first batch gave back
      map: async (filepath, [workdir]) => {
        const i = files.indexOf(filepath)
        if (i === -1) return
        if (i >= 20) await firstBatch
        const oid = workdir.oid()
        if (i < 20) firstOids.push(oid)
        return oid
      },
    })
    // In parallel, but bounded so memory does not grow with the tree
    expect(maxReading).toBe(8)
  })
  it('writes stat refreshes that finish after the walk', async () => {
    // Setup
    const {
      fs,
      dir,
      gitdirsmfullpath: gitdir,
    } = await makeFixtureAsSubmodule('test-walk')
    // Tracked, unmodified files with blank stat info in the index
    const files = []
    // No more files than hash slots: every read is held until the walk ends
    for (let i = 0; i < 8; i++) {
      const filepath = `r${i}.txt`
      files.push(filepath)
      await fs.write(`${dir}/${filepath}`, filepath)
      const { oid } = await hashBlob({ object: filepath })
      await updateIndex({ fs, dir, gitdir, filepath, oid, add: true })
    }
    // Hold each file read until the walk has finished
    let release
    const walkDone = new Promise(resolve => (release = resolve))
    const readStarted = new Map()
    const started = new Map(
      files.map(f => [f, new Promise(resolve => readStarted.set(f, resolve))])
    )
    const read = fs.read.bind(fs)
    fs.read = async (filepath, ...args) => {
      const f = files.find(f => filepath.endsWith(`/${f}`))
      if (f) {
        readStarted.get(f)()
        await walkDone
      }
      return read(filepath, ...args)
    }
    // Test
    // One cache, so the late refreshes see the index that is staged below
    const cache = {}
    const pending = []
    await walk({
      fs,
      dir,
      gitdir,
      cache,
      trees: [WORKDIR()],
      // Start hashing, but let the walk finish before any hash does
      map: async (filepath, [workdir]) => {
        if (!files.includes(filepath)) return
        pending.push(workdir.oid())
        await started.get(filepath)
      },
    })
    const { oid: stagedOid } = await hashBlob({ object: 'staged' })
    await updateIndex({
      fs,
      dir,
      gitdir,
      cache,
      filepath: files[0],
      oid: stagedOid,
    })
    release()
    await Promise.all(pending)
    // The late refresh did not put the old oid back
    const [stagedNow] = await walk({
      fs,
      dir,
      gitdir,
      cache,
      trees: [STAGE()],
      map: async (filepath, [stage]) =>
        filepath === files[0] ? stage.oid() : undefined,
    })
    expect(stagedNow).toBe(stagedOid)
    // Every refresh reached .git/index, so a second walk has none to write
    let indexWrites = 0
    const write = fs.write.bind(fs)
    fs.write = (filepath, ...args) => {
      if (filepath === `${gitdir}/index`) indexWrites++
      return write(filepath, ...args)
    }
    await walk({
      fs,
      dir,
      gitdir,
      trees: [WORKDIR()],
      map: async (filepath, [workdir]) =>
        files.includes(filepath) ? workdir.oid() : undefined,
    })
    expect(indexWrites).toBe(0)
  })
})
