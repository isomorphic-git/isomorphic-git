/* eslint-env node, browser, jasmine */
import * as path from 'path'

import {
  statusMatrix,
  add,
  commit,
  remove,
  hashBlob,
  updateIndex,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

describe('statusMatrix', () => {
  it('statusMatrix', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix')
    // Test
    let matrix = await statusMatrix({ fs, dir, gitdir })
    expect(matrix).toEqual([
      ['a.txt', 1, 1, 1],
      ['b.txt', 1, 2, 1],
      ['c.txt', 1, 0, 1],
      ['d.txt', 0, 2, 0],
    ])

    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await add({ fs, dir, gitdir, filepath: 'b.txt' })
    await remove({ fs, dir, gitdir, filepath: 'c.txt' })
    await add({ fs, dir, gitdir, filepath: 'd.txt' })
    matrix = await statusMatrix({ fs, dir, gitdir })
    expect(matrix).toEqual([
      ['a.txt', 1, 1, 1],
      ['b.txt', 1, 2, 2],
      ['c.txt', 1, 0, 0],
      ['d.txt', 0, 2, 2],
    ])

    // And finally the weirdo cases
    const acontent = await fs.read(path.join(dir, 'a.txt'))
    await fs.write(path.join(dir, 'a.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'a.txt' })
    await fs.write(path.join(dir, 'a.txt'), acontent)
    matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['a.txt'] })
    expect(matrix).toEqual([['a.txt', 1, 1, 3]])

    await remove({ fs, dir, gitdir, filepath: 'a.txt' })
    matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['a.txt'] })
    expect(matrix).toEqual([['a.txt', 1, 1, 0]])

    await fs.write(path.join(dir, 'e.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'e.txt' })
    await fs.rm(path.join(dir, 'e.txt'))
    matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['e.txt'] })
    expect(matrix).toEqual([['e.txt', 0, 0, 3]])
  })

  it('statusMatrix in an fresh git repo with no commits', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(path.join(dir, 'a.txt'), 'Hi')
    await fs.write(path.join(dir, 'b.txt'), 'Hi')
    await add({ fs, dir, gitdir, filepath: 'b.txt' })
    // Test
    const a = await statusMatrix({ fs, dir, gitdir, filepaths: ['a.txt'] })
    expect(a).toEqual([['a.txt', 0, 2, 0]])
    const b = await statusMatrix({ fs, dir, gitdir, filepaths: ['b.txt'] })
    expect(b).toEqual([['b.txt', 0, 2, 2]])
  })

  it('statusMatrix in an fresh git repo with no commits and .gitignore', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(path.join(dir, '.gitignore'), 'ignoreme.txt\n')
    await fs.write(path.join(dir, 'ignoreme.txt'), 'ignored')
    await add({ fs, dir, gitdir, filepath: '.' })
    // Test
    const a = await statusMatrix({ fs, dir, gitdir })
    expect(a).toEqual([['.gitignore', 0, 2, 2]])
  })

  it('does not return ignored files already in the index', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(path.join(dir, '.gitignore'), 'ignoreme.txt\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    await fs.write(path.join(dir, 'ignoreme.txt'), 'ignored')

    // Test
    const a = await statusMatrix({ fs, dir, gitdir })
    expect(a).toEqual([['.gitignore', 0, 2, 2]])
  })

  it('returns ignored files already in the index if ignored:true', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(path.join(dir, '.gitignore'), 'ignoreme.txt\n')
    await add({ fs, dir, gitdir, filepath: '.' })
    await fs.write(path.join(dir, 'ignoreme.txt'), 'ignored')

    // Test
    const a = await statusMatrix({ fs, dir, gitdir, ignored: true })
    expect(a).toEqual([
      ['.gitignore', 0, 2, 2],
      ['ignoreme.txt', 0, 2, 0],
    ])
  })

  it('ignored:true works with multiple added files ', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(
      path.join(dir, '.gitignore'),
      'ignoreme.txt\nignoreme2.txt\n'
    )
    await add({ fs, dir, gitdir, filepath: '.' })
    await fs.write(path.join(dir, 'ignoreme.txt'), 'ignored')
    await fs.write(path.join(dir, 'ignoreme2.txt'), 'ignored')

    // Test
    const a = await statusMatrix({ fs, dir, gitdir, ignored: true })
    expect(a).toEqual([
      ['.gitignore', 0, 2, 2],
      ['ignoreme.txt', 0, 2, 0],
      ['ignoreme2.txt', 0, 2, 0],
    ])
  })

  describe('ignored:true works supports multiple filepaths', () => {
    let fs, dir, gitdir
    const ignoredFolder = 'ignoreThisFolder'
    const nonIgnoredFolder = 'nonIgnoredFolder'

    beforeAll(async () => {
      // Setup
      const output = await makeFixture('test-empty')
      fs = output.fs
      dir = output.dir
      gitdir = output.gitdir

      await fs.write(path.join(dir, '.gitignore'), `${ignoredFolder}/*\n`)
      await add({ fs, dir, gitdir, filepath: '.' })
      await fs.mkdir(path.join(dir, ignoredFolder))
      await fs.mkdir(path.join(dir, nonIgnoredFolder))
      await fs.write(
        path.join(dir, nonIgnoredFolder, 'notIgnored.txt'),
        'notIgnored'
      )
      await fs.write(path.join(dir, ignoredFolder, 'ignoreme.txt'), 'ignored')
      await fs.write(path.join(dir, 'notIgnored.txt'), 'notIgnored')
    })

    it('base case: no filepaths', async () => {
      const result = await statusMatrix({
        fs,
        dir,
        gitdir,
        ignored: true,
      })
      expect(result).toEqual([
        ['.gitignore', 0, 2, 2],
        [`${ignoredFolder}/ignoreme.txt`, 0, 2, 0],
        [`${nonIgnoredFolder}/notIgnored.txt`, 0, 2, 0],
        ['notIgnored.txt', 0, 2, 0],
      ])
    })

    it('filepaths on ignored folder should return empty', async () => {
      const result = await statusMatrix({
        fs,
        dir,
        gitdir,
        filepaths: [ignoredFolder],
      })
      expect(result).toEqual([])
    })

    it('shows nonignored file and folder', async () => {
      const result = await statusMatrix({
        fs,
        dir,
        gitdir,
        filepaths: [ignoredFolder, 'notIgnored.txt', nonIgnoredFolder],
      })
      expect(result).toEqual([
        [`${nonIgnoredFolder}/notIgnored.txt`, 0, 2, 0],
        ['notIgnored.txt', 0, 2, 0],
      ])
    })

    it('filepaths on ignored folder and non-ignored file should show all files with ignored:true ', async () => {
      const result = await statusMatrix({
        fs,
        dir,
        gitdir,
        filepaths: [ignoredFolder, 'notIgnored.txt', nonIgnoredFolder],
        ignored: true,
      })
      expect(result).toEqual([
        [`${ignoredFolder}/ignoreme.txt`, 0, 2, 0],
        [`${nonIgnoredFolder}/notIgnored.txt`, 0, 2, 0],
        ['notIgnored.txt', 0, 2, 0],
      ])
    })

    describe('all files, ignored:true, test order permutation', () => {
      it('file, ignored, notignored', async () => {
        const result = await statusMatrix({
          fs,
          dir,
          gitdir,
          filepaths: ['notIgnored.txt', ignoredFolder, nonIgnoredFolder],
          ignored: true,
        })
        expect(result).toEqual([
          [`${ignoredFolder}/ignoreme.txt`, 0, 2, 0],
          [`${nonIgnoredFolder}/notIgnored.txt`, 0, 2, 0],
          ['notIgnored.txt', 0, 2, 0],
        ])
      })
      it('ignored, notignored, file', async () => {
        const result = await statusMatrix({
          fs,
          dir,
          gitdir,
          filepaths: [ignoredFolder, nonIgnoredFolder, 'notIgnored.txt'],
          ignored: true,
        })
        expect(result).toEqual([
          [`${ignoredFolder}/ignoreme.txt`, 0, 2, 0],
          [`${nonIgnoredFolder}/notIgnored.txt`, 0, 2, 0],
          ['notIgnored.txt', 0, 2, 0],
        ])
      })
      it('notignored, ignored, file', async () => {
        const result = await statusMatrix({
          fs,
          dir,
          gitdir,
          filepaths: [nonIgnoredFolder, ignoredFolder, 'notIgnored.txt'],
          ignored: true,
        })
        expect(result).toEqual([
          [`${ignoredFolder}/ignoreme.txt`, 0, 2, 0],
          [`${nonIgnoredFolder}/notIgnored.txt`, 0, 2, 0],
          ['notIgnored.txt', 0, 2, 0],
        ])
      })
    })
  })
  it('ignored: true has no impact when file is already in index', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await fs.write(path.join(dir, '.gitignore'), 'ignoreme.txt\n')
    await fs.write(path.join(dir, 'ignoreme.txt'), 'ignored')
    await add({ fs, dir, gitdir, filepath: '.', force: true })
    // Test
    const a = await statusMatrix({ fs, dir, gitdir, ignored: true })
    expect(a).toEqual([
      ['.gitignore', 0, 2, 2],
      ['ignoreme.txt', 0, 2, 2],
    ])
    // Test
    const b = await statusMatrix({ fs, dir, gitdir, ignored: false })
    expect(b).toEqual([
      ['.gitignore', 0, 2, 2],
      ['ignoreme.txt', 0, 2, 2],
    ])
  })

  it('statusMatrix with filepaths', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix-filepath')
    // Test
    let matrix = await statusMatrix({ fs, dir, gitdir })
    expect(matrix).toEqual([
      ['a.txt', 1, 1, 1],
      ['b.txt', 1, 2, 1],
      ['c.txt', 1, 0, 1],
      ['d.txt', 0, 2, 0],
      ['g/g.txt', 0, 2, 0],
      ['h/h.txt', 0, 2, 0],
      ['i/.gitignore', 0, 2, 0],
      ['i/i.txt', 0, 2, 0],
    ])

    matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['i'] })
    expect(matrix).toEqual([
      ['i/.gitignore', 0, 2, 0],
      ['i/i.txt', 0, 2, 0],
    ])

    matrix = await statusMatrix({ fs, dir, gitdir, filepaths: [] })
    expect(matrix).toBeUndefined()

    matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['i', 'h'] })
    expect(matrix).toEqual([
      ['h/h.txt', 0, 2, 0],
      ['i/.gitignore', 0, 2, 0],
      ['i/i.txt', 0, 2, 0],
    ])
  })

  it('statusMatrix with filepaths stops at a path component boundary', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix-filepath')
    // Siblings whose names start with the requested path, but which are
    // neither the path itself nor anything under it.
    await fs.write(path.join(dir, 'index.js'), 'sibling file')
    await fs.mkdir(path.join(dir, 'i2'))
    await fs.write(path.join(dir, 'i2', 'i2.txt'), 'sibling directory')

    // Test
    const matrix = await statusMatrix({ fs, dir, gitdir, filepaths: ['i'] })
    expect(matrix).toEqual([
      ['i/.gitignore', 0, 2, 0],
      ['i/i.txt', 0, 2, 0],
    ])
  })

  it('statusMatrix with a trailing slash on the filepath', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix-filepath')

    // Test
    expect(await statusMatrix({ fs, dir, gitdir, filepaths: ['i/'] })).toEqual([
      ['i/.gitignore', 0, 2, 0],
      ['i/i.txt', 0, 2, 0],
    ])

    // './' names the repository root, the same as '.'
    expect(await statusMatrix({ fs, dir, gitdir, filepaths: ['./'] })).toEqual(
      await statusMatrix({ fs, dir, gitdir, filepaths: ['.'] })
    )
  })

  describe('statusMatrix with filepaths opens only the folders that lead to them', () => {
    let fs, dir, gitdir, listed

    beforeAll(async () => {
      // Setup
      ;({ fs, dir, gitdir } = await makeFixture('test-empty'))
      for (const filepath of [
        'a/a.txt',
        'a/b/c/deep.txt',
        'a/b/other/o.txt',
        'd/d.txt',
        'd/sub/s.txt',
        'src/s.txt',
        'src2/s.txt',
        'srcfoo.txt',
        'top.txt',
        'untracked/u.txt',
      ]) {
        await fs.write(path.join(dir, filepath), filepath)
      }
      await add({ fs, dir, gitdir, filepath: '.' })
      await remove({ fs, dir, gitdir, filepath: 'untracked/u.txt' })
      // Record which folders of the working tree are listed. The library joins
      // paths with '/', also on Windows.
      const root = dir.replace(/\\/g, '/')
      const readdir = fs.readdir.bind(fs)
      fs.readdir = filepath => {
        if (filepath === root) listed.push('.')
        if (filepath.startsWith(`${root}/`)) {
          listed.push(filepath.slice(root.length + 1))
        }
        return readdir(filepath)
      }
    })

    const cases = [
      {
        of: 'a file',
        filepaths: ['d/d.txt'],
        files: ['d/d.txt'],
        folders: ['.', 'd'],
      },
      {
        of: 'a file at the root',
        filepaths: ['top.txt'],
        files: ['top.txt'],
        folders: ['.'],
      },
      {
        of: 'a file in a deep folder',
        filepaths: ['a/b/c/deep.txt'],
        files: ['a/b/c/deep.txt'],
        folders: ['.', 'a', 'a/b', 'a/b/c'],
      },
      {
        of: 'a folder, with all that is in it',
        filepaths: ['d'],
        files: ['d/d.txt', 'd/sub/s.txt'],
        folders: ['.', 'd', 'd/sub'],
      },
      {
        of: 'a folder with a trailing slash',
        filepaths: ['d/'],
        files: ['d/d.txt', 'd/sub/s.txt'],
        folders: ['.', 'd', 'd/sub'],
      },
      {
        of: 'a folder whose name starts other names',
        filepaths: ['src'],
        files: ['src/s.txt'],
        folders: ['.', 'src'],
      },
      {
        of: 'several files and folders',
        filepaths: ['src2', 'top.txt', 'a/a.txt'],
        files: ['a/a.txt', 'src2/s.txt', 'top.txt'],
        folders: ['.', 'a', 'src2'],
      },
      {
        of: 'a name that is nowhere',
        filepaths: ['nowhere/n.txt'],
        files: [],
        folders: ['.'],
      },
    ]
    for (const { of, filepaths, files, folders } of cases) {
      it(of, async () => {
        listed = []
        const matrix = await statusMatrix({ fs, dir, gitdir, filepaths })
        expect(matrix.map(([filepath]) => filepath)).toEqual(files)
        expect(listed.sort()).toEqual(folders)
      })
    }
  })

  it('statusMatrix with filepaths gives the rows that a full status gives', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    const write = filepath => fs.write(path.join(dir, filepath), filepath)
    await write('deleted.txt')
    await write('file')
    await write('folder/f.txt')
    await write('head.txt')
    await write('src/s.txt')
    await write('src2/s.txt')
    await write('srcfoo.txt')
    await add({ fs, dir, gitdir, filepath: '.' })
    await commit({
      fs,
      dir,
      gitdir,
      message: 'first',
      author: { name: 'Mr. Test', email: 'mrtest@example.com' },
    })
    await fs.rm(path.join(dir, 'deleted.txt'))
    // A file replaced by a folder, and a folder replaced by a file
    await fs.rm(path.join(dir, 'file'))
    await write('file/f.txt')
    await fs.rmdir(path.join(dir, 'folder'), { recursive: true })
    await write('folder')
    // Only in HEAD
    await fs.rm(path.join(dir, 'head.txt'))
    await remove({ fs, dir, gitdir, filepath: 'head.txt' })
    // Only in the index
    await write('index.txt')
    await add({ fs, dir, gitdir, filepath: 'index.txt' })
    await fs.rm(path.join(dir, 'index.txt'))
    await fs.write(path.join(dir, '.gitignore'), 'ignored.txt\n')
    await write('ignored.txt')

    // Test
    const full = [
      ['.gitignore', 0, 2, 0],
      ['deleted.txt', 1, 0, 1],
      ['file', 1, 0, 1],
      ['file/f.txt', 0, 2, 0],
      ['folder', 0, 2, 0],
      ['folder/f.txt', 1, 0, 1],
      ['head.txt', 1, 0, 0],
      ['index.txt', 0, 0, 3],
      ['src/s.txt', 1, 1, 1],
      ['src2/s.txt', 1, 1, 1],
      ['srcfoo.txt', 1, 1, 1],
    ]
    expect(await statusMatrix({ fs, dir, gitdir })).toEqual(full)
    for (const filepaths of [['.'], ['./'], ['src', '.']]) {
      expect(await statusMatrix({ fs, dir, gitdir, filepaths })).toEqual(full)
    }
    for (const name of [
      'deleted.txt',
      'file',
      'folder',
      'head.txt',
      'index.txt',
      'src',
    ]) {
      expect(
        await statusMatrix({ fs, dir, gitdir, filepaths: [name] })
      ).toEqual(
        full.filter(([filepath]) => `${filepath}/`.startsWith(`${name}/`))
      )
    }
    const filepaths = ['ignored.txt']
    expect(await statusMatrix({ fs, dir, gitdir, filepaths })).toEqual([])
    expect(
      await statusMatrix({ fs, dir, gitdir, filepaths, ignored: true })
    ).toEqual([['ignored.txt', 0, 2, 0]])
  })

  it('statusMatrix with filter', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix-filepath')
    // Test
    let matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
      filter: filepath => !filepath.includes('/') && filepath.endsWith('.txt'),
    })
    expect(matrix).toEqual([
      ['a.txt', 1, 1, 1],
      ['b.txt', 1, 2, 1],
      ['c.txt', 1, 0, 1],
      ['d.txt', 0, 2, 0],
    ])

    matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
      filter: filepath => filepath.endsWith('.gitignore'),
    })
    expect(matrix).toEqual([['i/.gitignore', 0, 2, 0]])

    matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
      filter: filepath => filepath.endsWith('.txt'),
      filepaths: ['i'],
    })
    expect(matrix).toEqual([['i/i.txt', 0, 2, 0]])
  })

  it('statusMatrix with removed folder and created file with same name', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture(
      'test-statusMatrix-tree-blob-collision'
    )
    // Test
    await fs.rmdir(path.join(dir, 'a'), { recursive: true })
    await fs.write(path.join(dir, 'a'), 'Hi')
    let matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
    })
    expect(matrix).toEqual([
      ['a', 0, 2, 0],
      ['a/a.txt', 1, 0, 1],
      ['b', 1, 1, 1],
    ])
    await remove({ fs, dir, gitdir, filepath: 'a/a.txt' })
    await add({ fs, dir, gitdir, filepath: 'a' })
    matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
    })
    expect(matrix).toEqual([
      ['a', 0, 2, 2],
      ['a/a.txt', 1, 0, 0],
      ['b', 1, 1, 1],
    ])
  })

  it('statusMatrix with removed file and created folder with same name', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture(
      'test-statusMatrix-blob-tree-collision'
    )
    // Test
    await fs.rm(path.join(dir, 'b'))
    await fs.mkdir(path.join(dir, 'b'))
    await fs.write(path.join(dir, 'b/b.txt'), 'Hi')
    let matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
    })
    expect(matrix).toEqual([
      ['a/a.txt', 1, 1, 1],
      ['b', 1, 0, 1],
      ['b/b.txt', 0, 2, 0],
    ])
    await remove({ fs, dir, gitdir, filepath: 'b' })
    await add({ fs, dir, gitdir, filepath: 'b/b.txt' })
    matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
    })
    expect(matrix).toEqual([
      ['a/a.txt', 1, 1, 1],
      ['b', 1, 0, 0],
      ['b/b.txt', 0, 2, 2],
    ])
  })

  it('does not modify .git/index when refresh is false', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix')
    // Take an unmodified tracked file and bump its workdir mtime without
    // changing contents, so the racy stat-cache refresh would normally fire.
    const original = await fs.read(path.join(dir, 'a.txt'))
    await fs.write(path.join(dir, 'a.txt'), original)
    // Snapshot the index file
    const indexBefore = await fs.read(path.join(gitdir, 'index'))
    // Read-only statusMatrix call
    const matrix = await statusMatrix({
      fs,
      dir,
      gitdir,
      filepaths: ['a.txt'],
      refresh: false,
    })
    expect(matrix).toEqual([['a.txt', 1, 1, 1]])
    const indexAfter = await fs.read(path.join(gitdir, 'index'))
    expect(indexAfter).toEqual(indexBefore)
  })

  it('writes .git/index once when refreshing the stat info of many files', async () => {
    // Setup
    const { fs, dir, gitdir } = await makeFixture('test-statusMatrix')
    // Stage some files with blank stat info in the index, so the stat-cache
    // refresh fires for each of them. Anything that touches tracked files
    // without changing them (`touch`, copying the working tree) does the same.
    const filepaths = ['e.txt', 'f.txt', 'g.txt']
    for (const filepath of filepaths) {
      await fs.write(path.join(dir, filepath), filepath)
      const { oid } = await hashBlob({ object: filepath })
      await updateIndex({ fs, dir, gitdir, filepath, oid, add: true })
    }
    // Count the writes to the index file
    let indexWrites = 0
    const write = fs.write.bind(fs)
    fs.write = (filepath, ...args) => {
      if (filepath === `${gitdir}/index`) indexWrites++
      return write(filepath, ...args)
    }
    // Test
    const matrix = await statusMatrix({ fs, dir, gitdir, filepaths })
    expect(matrix).toEqual([
      ['e.txt', 0, 2, 2],
      ['f.txt', 0, 2, 2],
      ['g.txt', 0, 2, 2],
    ])
    // One write for the whole walk, not one per file
    expect(indexWrites).toBe(1)
    // The stat info is up to date now, so the next walk has nothing to write
    await statusMatrix({ fs, dir, gitdir, filepaths })
    expect(indexWrites).toBe(1)
  })
})
