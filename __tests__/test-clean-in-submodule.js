/* eslint-env node, browser, jasmine */
import { createHash } from 'crypto'

import {
  Errors,
  add,
  clean,
  init,
  isIgnored,
  listFiles,
  setConfig,
} from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

// Every expected list in this file is what `git clean -n` (git 2.56.1) prints
// for the same files, unless a test says otherwise.
describe('clean', () => {
  // A file system client that a test can override parts of.
  const bound = fs => ({
    readFile: (...args) => fs._readFile(...args),
    writeFile: (...args) => fs._writeFile(...args),
    mkdir: (...args) => fs._mkdir(...args),
    rmdir: (...args) => fs._rmdir(...args),
    unlink: (...args) => fs._unlink(...args),
    stat: (...args) => fs._stat(...args),
    lstat: (...args) => fs._lstat(...args),
    readdir: (...args) => fs._readdir(...args),
    readlink: (...args) => fs._readlink(...args),
    symlink: (...args) => fs._symlink(...args),
  })

  async function makeRepo(name) {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule(name)
    await init({ fs, dir, gitdir })
    const files = {
      '.gitignore': '*.log\nout/\n',
      'src/tracked.txt': 'tracked',
      'src/untracked.txt': 'untracked',
      'src/debug.log': 'ignored',
      'src/empty': null,
      'new/file.txt': 'untracked',
      'new/deep/file.txt': 'untracked',
      'mixed/file.txt': 'untracked',
      'mixed/debug.log': 'ignored',
      'logs/debug.log': 'ignored',
      'out/bundle.js': 'ignored',
      'notes.txt': 'untracked',
    }
    for (const [path, content] of Object.entries(files)) {
      if (content === null) await fs.mkdir(`${dir}/${path}`)
      else await fs.write(`${dir}/${path}`, content)
    }
    await add({ fs, dir, gitdir, filepath: ['.gitignore', 'src/tracked.txt'] })
    return { fs, dir, gitdir }
  }

  it('removes untracked files, but no untracked directories and no ignored files', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-1')
    const removed = ['notes.txt', 'src/untracked.txt']
    expect(await clean({ fs, dir, gitdir, dryRun: true })).toEqual(removed)
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
    expect(await clean({ fs, dir, gitdir })).toEqual(removed)
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(false)
    expect(await fs.exists(`${dir}/src/untracked.txt`)).toBe(false)
    expect(await fs.exists(`${dir}/src/tracked.txt`)).toBe(true)
    expect(await fs.exists(`${dir}/src/debug.log`)).toBe(true)
    expect(await fs.exists(`${dir}/new/file.txt`)).toBe(true)
    expect(await clean({ fs, dir, gitdir })).toEqual([])
  })

  it('removes directories with directories: true, but keeps one with an ignored file in it', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-2')
    expect(await clean({ fs, dir, gitdir, directories: true })).toEqual([
      'mixed/file.txt',
      'new/',
      'notes.txt',
      'src/empty/',
      'src/untracked.txt',
    ])
    expect(await fs.exists(`${dir}/new`)).toBe(false)
    expect(await fs.exists(`${dir}/mixed/file.txt`)).toBe(false)
    expect(await fs.exists(`${dir}/mixed/debug.log`)).toBe(true)
    expect(await fs.exists(`${dir}/logs/debug.log`)).toBe(true)
    expect(await fs.exists(`${dir}/out/bundle.js`)).toBe(true)
  })

  it('removes ignored files with ignored: true', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-3')
    expect(await clean({ fs, dir, gitdir, ignored: true })).toEqual([
      'notes.txt',
      'src/debug.log',
      'src/untracked.txt',
    ])
    expect(
      await clean({ fs, dir, gitdir, ignored: true, directories: true })
    ).toEqual(['logs/', 'mixed/', 'new/', 'out/', 'src/empty/'])
    expect((await fs.readdir(dir)).filter(name => name !== '.git')).toEqual([
      '.gitignore',
      'src',
    ])
    expect(await listFiles({ fs, dir, gitdir })).toEqual([
      '.gitignore',
      'src/tracked.txt',
    ])
  })

  it('removes nothing but ignored files with onlyIgnored: true', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-4')
    const args = { fs, dir, gitdir, onlyIgnored: true }
    expect(await clean({ ...args, dryRun: true })).toEqual([
      'mixed/debug.log',
      'src/debug.log',
    ])
    // git does not allow -x and -X together. Here the narrower one is used.
    expect(await clean({ ...args, ignored: true, directories: true })).toEqual([
      'logs/',
      'mixed/debug.log',
      'out/',
      'src/debug.log',
    ])
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
    expect(await fs.exists(`${dir}/src/empty`)).toBe(true)
  })

  it('stays inside filepaths, and removes directories there', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-5')
    expect(
      await clean({ fs, dir, gitdir, filepaths: ['./src/', 'new/deep'] })
    ).toEqual(['new/deep/', 'src/empty/', 'src/untracked.txt'])
    expect(await fs.exists(`${dir}/new/file.txt`)).toBe(true)
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
    expect(await clean({ fs, dir, gitdir, filepaths: [] })).toEqual([])
    // git removes all of an ignored directory when one file in it is named.
    await fs.write(`${dir}/out/other.js`, 'ignored')
    expect(
      await clean({
        fs,
        dir,
        gitdir,
        onlyIgnored: true,
        filepaths: ['out/other.js'],
      })
    ).toEqual(['out/other.js'])
    expect(await fs.exists(`${dir}/out/bundle.js`)).toBe(true)
  })

  it('keeps other repositories, and the directories they are in', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-6')
    await init({ fs, dir: `${dir}/vendor/repo` })
    await fs.write(`${dir}/vendor/repo/file.txt`, 'theirs')
    await fs.write(`${dir}/vendor/file.txt`, 'untracked')
    const removed = await clean({
      fs,
      dir,
      gitdir,
      ignored: true,
      directories: true,
    })
    expect(removed).toContain('vendor/file.txt')
    expect(removed).not.toContain('vendor/')
    expect(await fs.exists(`${dir}/vendor/repo/file.txt`)).toBe(true)
    expect(await fs.exists(`${dir}/vendor/repo/.git/HEAD`)).toBe(true)
  })

  it('keeps a directory with nothing but ignored files, one of them in a repository', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-26')
    await init({ fs, dir: `${dir}/logs/repo` })
    await fs.write(`${dir}/logs/.gitignore`, '*\n')
    const args = { fs, dir, gitdir, onlyIgnored: true, dryRun: true }
    expect(await clean(args)).toEqual(['mixed/debug.log', 'src/debug.log'])
    expect(await clean({ ...args, directories: true })).toEqual([
      'logs/.gitignore',
      'logs/debug.log',
      'mixed/debug.log',
      'out/',
      'src/debug.log',
    ])
  })

  it('removes a symbolic link, not what it points to', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-7')
    await fs.writelink(`${dir}/link`, Buffer.from('src'))
    await fs.writelink(`${dir}/loop`, Buffer.from('loop'))
    await fs.writelink(`${dir}/ping`, Buffer.from('pong'))
    await fs.writelink(`${dir}/pong`, Buffer.from('./ping'))
    const links = ['link', 'loop', 'ping', 'pong']
    expect(await clean({ fs, dir, gitdir, filepaths: links })).toEqual(links)
    expect(await fs.lstat(`${dir}/link`)).toBe(null)
    expect(await fs.exists(`${dir}/src/untracked.txt`)).toBe(true)
  })

  it('keeps the git directory when it is in the working directory under another name', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-8')
    const gitdir = `${dir}/.mygit`
    await init({ fs, dir, gitdir })
    for (const spelling of [`${gitdir}/`, `${dir}/./.mygit`, gitdir]) {
      const args = { fs, dir, gitdir: spelling, ignored: true }
      await clean({ ...args, directories: true })
      expect(await fs.exists(`${gitdir}/HEAD`)).toBe(true)
    }
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(false)
  })

  it('keeps a repository in a directory that has tracked files', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-11')
    // git removes src/untracked.txt here.
    await init({ fs, dir: `${dir}/src` })
    expect(await clean({ fs, dir, gitdir, filepaths: ['src'] })).toEqual([])
  })

  it('finds a tracked file that has another case on disk with core.ignorecase', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-12')
    await add({ fs, dir, gitdir, filepath: 'notes.txt' })
    await fs.rm(`${dir}/notes.txt`)
    await fs.write(`${dir}/Notes.txt`, 'changed')
    const args = { fs, dir, gitdir, filepaths: ['Notes.txt'], dryRun: true }
    await setConfig({
      fs,
      dir,
      gitdir,
      path: 'core.ignorecase',
      value: true,
    })
    expect(await clean(args)).toEqual([])
    await setConfig({
      fs,
      dir,
      gitdir,
      path: 'core.ignorecase',
      value: false,
    })
    expect(await clean(args)).toEqual(['Notes.txt'])
  })

  it('sees an index that was made after the cache', async () => {
    const { fs, dir, gitdir } = await makeFixtureAsSubmodule('tmp-clean-13')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/notes.txt`, 'untracked')
    const args = { fs, dir, gitdir, cache: {}, dryRun: true }
    // There is no index yet.
    expect(await clean(args)).toEqual(['notes.txt'])
    // This does not share the cache, like another process.
    await add({ fs, dir, gitdir, filepath: 'notes.txt' })
    expect(await clean(args)).toEqual([])
  })

  it('does not remove anything through a symbolic link that replaces a directory', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-14')
    // Replace new/deep once everything has been listed, just before the first
    // file is removed.
    let replaced = false
    const client = {
      ...bound(fs),
      lstat: async path => {
        const stats = await fs._lstat(path)
        if (path.endsWith('new/deep/file.txt') && !replaced) {
          replaced = true
          await fs.rm(`${dir}/new/deep/file.txt`)
          await fs.rmdir(`${dir}/new/deep`)
          await fs.writelink(`${dir}/new/deep`, Buffer.from('../src'))
          await fs.write(`${dir}/src/file.txt`, 'precious')
        }
        return stats
      },
    }
    let error = null
    try {
      await clean({
        fs: { promises: client },
        dir,
        gitdir,
        filepaths: ['new/deep'],
      })
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(Errors.UnsafeFilepathError)
    expect(await fs.exists(`${dir}/src/file.txt`)).toBe(true)
  })

  it('keeps a file or symbolic link that leads to the git directory', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-16')
    await init({ fs, dir, gitdir: `${dir}/real.git` })
    await fs.writelink(`${dir}/link.git`, Buffer.from('real.git'))
    await fs.write(`${dir}/file.git`, 'gitdir: real.git\n')
    for (const name of ['link.git', 'file.git']) {
      const args = { fs, dir, gitdir: `${dir}/${name}`, directories: true }
      const removed = await clean({ ...args, dryRun: true })
      expect(removed).toContain('notes.txt')
      expect(removed).not.toContain(name)
      expect(removed).not.toContain('real.git/')
    }
  })

  it('does not remove another file than the one it lists', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-17')
    // On Windows these are not names but paths.
    if (typeof process !== 'undefined' && process.platform === 'win32') return
    await fs._writeFile(`${dir}/src\\tracked.txt`, 'odd name')
    await fs.mkdir(`${dir}/c:`)
    await fs._writeFile(`${dir}/c:/file.txt`, 'odd name')
    // git removes both. Here they are kept, because join() changes their path.
    expect(await clean({ fs, dir, gitdir, directories: true })).toEqual([
      'mixed/file.txt',
      'new/',
      'notes.txt',
      'src/empty/',
      'src/untracked.txt',
    ])
    expect(await fs.exists(`${dir}/src/tracked.txt`)).toBe(true)
  })

  it('works with any spelling of the working directory', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-19')
    const removed = ['notes.txt', 'src/untracked.txt']
    for (const spelling of [`${dir}/`, `${dir}/./`, `${dir}/src/..`]) {
      const args = { fs, dir: spelling, gitdir, dryRun: true }
      expect(await clean(args)).toEqual(removed)
    }
    // Relative paths need a file system with a current directory.
    if (typeof process === 'undefined' || !process.chdir) return
    const cwd = process.cwd()
    try {
      process.chdir(dir)
    } catch {
      return // not a directory of the real file system
    }
    try {
      for (const spelling of ['.', './', 'src/../']) {
        const args = { fs, dir: spelling, gitdir, dryRun: true }
        expect(await clean(args)).toEqual(removed)
      }
      // The git directory is absolute here, and the file that points to it too.
      await init({ fs, dir, gitdir: `${dir}/real.git` })
      await fs.write(`${dir}/pointer`, 'gitdir: real.git\n')
      const args = { fs, dir: '.', gitdir: `${dir}/pointer`, dryRun: true }
      expect(await clean(args)).not.toContain('pointer')
      // Another file with the same name is not the one that points to it.
      await fs.write(`${dir}/src/pointer`, 'mine')
      const inside = { ...args, dir, gitdir: 'pointer', filepaths: ['src'] }
      expect(await clean(inside)).toContain('src/pointer')
      const parent = `../${dir.split(/[\\/]/).pop()}`
      expect(await clean({ ...args, dir: parent })).not.toContain('pointer')
    } finally {
      process.chdir(cwd)
    }
  })

  it('keeps a bare repository when it cannot be read', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-20')
    await init({ fs, bare: true, gitdir: `${dir}/backup.git` })
    let failed = false
    const lstat = async path => {
      if (path.endsWith('backup.git/HEAD') && !failed) {
        failed = true
        throw Object.assign(new Error('i/o error'), { code: 'EIO' })
      }
      return fs._lstat(path)
    }
    let error = null
    try {
      await clean({
        fs: { promises: { ...bound(fs), lstat } },
        dir,
        gitdir,
        directories: true,
      })
    } catch (err) {
      error = err
    }
    expect(error.code).toBe('EIO')
    expect(await fs.exists(`${dir}/backup.git/HEAD`)).toBe(true)
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
  })

  it('does not remove a file that is staged meanwhile, whatever the spelling of gitdir', async () => {
    const { fs, dir } = await makeFixtureAsSubmodule('tmp-clean-21')
    const gitdir = `${dir}/real.git`
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/a.txt`, 'a')
    await fs.write(`${dir}/b.txt`, 'b')
    let adding = null
    const unlink = async path => {
      if (!adding) {
        adding = add({ fs, dir, gitdir, filepath: 'b.txt' }).catch(e => e)
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      await fs._unlink(path)
    }
    await clean({
      fs: { promises: { ...bound(fs), unlink } },
      dir,
      gitdir: `${gitdir}/`,
    })
    // add had to wait, and then did not find the file.
    expect(await adding).toBeInstanceOf(Errors.NotFoundError)
    expect(await listFiles({ fs, dir, gitdir })).toEqual([])
  })

  it('throws, and removes nothing, when the index has tracked files elsewhere', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-22')
    const gitdir = `${dir}/real.git`
    await init({ fs, dir, gitdir })
    await add({ fs, dir, gitdir, filepath: 'src/tracked.txt' })
    // `git update-index --split-index` writes a `link` extension.
    const buffer = await fs.read(`${gitdir}/index`)
    const link = Buffer.concat([Buffer.from('link'), Buffer.alloc(4 + 20)])
    link.writeUInt32BE(20, 4)
    const content = Buffer.concat([buffer.slice(0, -20), link])
    const sum = createHash('sha1').update(content).digest()
    await fs.write(`${gitdir}/index`, Buffer.concat([content, sum]))
    let error = null
    try {
      await clean({ fs, dir, gitdir })
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(Errors.InternalError)
    expect(error.message).toContain('link')
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
  })

  it('follows core.ignorecase for the rules in .gitignore', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-23')
    await fs.write(`${dir}/OUT2.LOG`, 'untracked')
    const args = { fs, dir, gitdir, onlyIgnored: true, dryRun: true }
    const path = 'core.ignorecase'
    await setConfig({ fs, dir, gitdir, path, value: false })
    expect(await clean(args)).not.toContain('OUT2.LOG')
    await setConfig({ fs, dir, gitdir, path, value: true })
    expect(await clean(args)).toContain('OUT2.LOG')
  })

  it('reads info/exclude of the main repository in a linked worktree', async () => {
    const { fs, dir } = await makeFixtureAsSubmodule('tmp-clean-24')
    const gitdir = `${dir}/real.git`
    await init({ fs, dir, gitdir })
    await fs.write(`${gitdir}/info/exclude`, 'secret.txt\n')
    const linked = `${gitdir}/worktrees/linked`
    await fs.write(`${linked}/HEAD`, 'ref: refs/heads/linked\n')
    await fs.write(`${linked}/commondir`, '../..\n')
    await fs.write(`${dir}/secret.txt`, 'ignored')
    await fs.write(`${dir}/notes.txt`, 'untracked')
    expect(await clean({ fs, dir, gitdir: linked })).toEqual(['notes.txt'])
  })

  it('takes filepaths literally', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-25')
    const args = { fs, dir, gitdir, dryRun: true }
    // `name/` is a directory, not a file.
    expect(await clean({ ...args, filepaths: ['notes.txt/'] })).toEqual([])
    expect(await clean({ ...args, filepaths: ['new/'] })).toEqual(['new/'])
    // null is the same as not given, so it does not turn on `directories`.
    // @ts-ignore
    expect(await clean({ ...args, filepaths: null })).toEqual([
      'notes.txt',
      'src/untracked.txt',
    ])
  })

  it('does not open what a symbolic link points to', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-27')
    await init({ fs, dir, gitdir: `${dir}/real.git` })
    await fs.write(`${dir}/pointer`, 'gitdir: real.git\n')
    await fs.writelink(`${dir}/link`, Buffer.from('notes.txt'))
    await fs.writelink(`${dir}/alias`, Buffer.from('pointer'))
    // The target could be a pipe, and reading that never ends.
    const opened = []
    const readFile = (path, ...rest) => {
      opened.push(path)
      return fs._readFile(path, ...rest)
    }
    const removed = await clean({
      fs: { promises: { ...bound(fs), readFile } },
      dir,
      gitdir: `${dir}/pointer`,
      dryRun: true,
    })
    expect(removed).toContain('link')
    expect(removed).not.toContain('pointer')
    expect(removed).not.toContain('alias')
    expect(opened).not.toContain(`${dir}/link`)
  })

  it('keeps the git directory of a linked worktree', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-28')
    await init({ fs, dir, gitdir: `${dir}/real.git` })
    const files = {
      HEAD: 'ref: refs/heads/linked\n',
      commondir: '../real.git\n',
    }
    for (const name of ['admin', 'other']) {
      for (const [file, content] of Object.entries(files)) {
        await fs.write(`${dir}/${name}/${file}`, content)
      }
    }
    await fs.write(`${dir}/pointer`, 'gitdir: admin\n')
    const args = { fs, dir, gitdir: `${dir}/pointer`, dryRun: true }
    const removed = await clean({ ...args, directories: true })
    expect(removed).toContain('new/')
    expect(removed.filter(path => /admin|other/.test(path))).toEqual([])
  })

  it('does not take a backslash in a path for a slash', async () => {
    // On Windows it is one.
    if (typeof process !== 'undefined' && process.platform === 'win32') return
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-29')
    await fs._writeFile(`${dir}/new\\file.txt`, 'odd name')
    const args = { fs, dir, gitdir, dryRun: true }
    expect(await clean({ ...args, filepaths: ['new\\file.txt'] })).toEqual([])
    // Without a file of that name it is a path from Windows, as in other commands.
    expect(await clean({ ...args, filepaths: ['new\\deep'] })).toEqual([
      'new/deep/',
    ])
    await fs._mkdir(`${dir}/a\\b`)
    const odd = { fs, dir: `${dir}/a\\b`, gitdir: `${dir}/a\\b/.git` }
    await init({ ...odd, gitdir: `${dir}/a/b/.git` })
    await fs._mkdir(odd.gitdir)
    await fs._writeFile(`${odd.gitdir}/HEAD`, 'ref: refs/heads/main\n')
    await fs.write(`${dir}/a/b/file.txt`, 'of another repository')
    let error = null
    try {
      await clean(odd)
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(Errors.UnsafeFilepathError)
    expect(await fs.exists(`${dir}/a/b/file.txt`)).toBe(true)
  })

  it('finds a tracked file that has another Unicode form on disk', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-30')
    const name = 'caf\u00e9.txt'
    await fs.write(`${dir}/${name}`, 'tracked')
    await add({ fs, dir, gitdir, filepath: name })
    // macOS can list a file in a decomposed form.
    const readdir = async path =>
      (await fs._readdir(path)).map(item => item.normalize('NFD'))
    const lstat = path => fs._lstat(path.normalize('NFC'))
    const removed = await clean({
      fs: { promises: { ...bound(fs), readdir, lstat } },
      dir,
      gitdir,
      dryRun: true,
    })
    expect(removed).toEqual(['notes.txt', 'src/untracked.txt'])
  })

  // Make a file named pipe look like one.
  const withPipe = fs => ({
    ...bound(fs),
    lstat: async path => {
      const stats = await fs._lstat(path)
      if (!path.endsWith('/pipe')) return stats
      return Object.assign(Object.create(stats), { isFile: () => false })
    },
  })

  it('does not touch .GIT, sockets and pipes', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-31')
    // On Windows and macOS this is the same as .git.
    await fs.write(`${dir}/new/.GIT/file.txt`, 'theirs')
    await fs.write(`${dir}/pipe`, '')
    const removed = await clean({
      fs: { promises: withPipe(fs) },
      dir,
      gitdir,
      directories: true,
      dryRun: true,
    })
    expect(removed).toContain('notes.txt')
    expect(removed).not.toContain('new/')
    expect(removed.filter(path => /GIT|pipe/.test(path))).toEqual([])
  })

  it('keeps an ignored directory as a whole without directories: true', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-32')
    // The directory cannot be removed, but that is no reason to empty it.
    await fs.write(`${dir}/out/pipe`, '')
    const args = { dir, gitdir, onlyIgnored: true, dryRun: true }
    const client = { promises: withPipe(fs) }
    expect(await clean({ ...args, fs: client })).toEqual([
      'mixed/debug.log',
      'src/debug.log',
    ])
    expect(await clean({ ...args, fs: client, directories: true })).toContain(
      'out/bundle.js'
    )
  })

  it('does not follow a symbolic link that leads back to itself', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-33')
    await fs.writelink(`${dir}/loop`, Buffer.from('loop'))
    // ZenFS never stops following it.
    const followed = []
    const watch = method => path => {
      if (/loop(\/|$)/.test(path)) followed.push(path)
      return method(path)
    }
    const { stat, lstat, ...rest } = bound(fs)
    const inside = path => {
      if (/loop\//.test(path)) followed.push(path)
      return lstat(path)
    }
    const removed = await clean({
      fs: { promises: { ...rest, stat: watch(stat), lstat: inside } },
      dir,
      gitdir,
    })
    expect(removed).toContain('loop')
    expect(followed).toEqual([])
  })

  it('does not remove a directory through a symbolic link that replaces one', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-34')
    await fs.mkdir(`${dir}/a/b/c`)
    await fs.mkdir(`${dir}/theirs/c`)
    let error = null
    const rmdir = async path => {
      await fs._rmdir(path)
      if (!path.endsWith('a/b/c/d')) return
      await fs._rmdir(`${dir}/a/b/c`)
      await fs._rmdir(`${dir}/a/b`)
      await fs.writelink(`${dir}/a/b`, Buffer.from('../theirs'))
    }
    await fs.mkdir(`${dir}/a/b/c/d`)
    try {
      await clean({
        fs: { promises: { ...bound(fs), rmdir } },
        dir,
        gitdir,
        filepaths: ['a'],
      })
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(Errors.UnsafeFilepathError)
    expect(await fs.exists(`${dir}/theirs/c`)).toBe(true)
  })

  it('leaves the path of the index as it is', async () => {
    // On Windows a backslash in it is a slash.
    if (typeof process !== 'undefined' && process.platform === 'win32') return
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-35')
    const odd = `${dir}/odd\\name.git`
    await fs._mkdir(odd)
    // The fixture for submodules has a file that points to the git directory.
    const buffer =
      (await fs.read(`${gitdir}/index`)) ||
      (await fs.read(`${dir}/../.git/modules/mysubmodule/index`))
    await fs._writeFile(`${odd}/index`, buffer)
    expect(await listFiles({ fs, dir, gitdir: odd })).toEqual([
      '.gitignore',
      'src/tracked.txt',
    ])
  })

  it('does not read a .gitignore that is a symbolic link', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-36')
    await fs.write(`${dir}/src/rules`, 'untracked.txt\n')
    await fs.writelink(`${dir}/src/.gitignore`, Buffer.from('rules'))
    const args = { fs, dir, gitdir, onlyIgnored: true, dryRun: true }
    expect(await clean(args)).toEqual(['mixed/debug.log', 'src/debug.log'])
  })

  it('keeps the file that points to the git directory without inode numbers', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-37')
    await init({ fs, dir, gitdir: `${dir}/real.git` })
    await fs.write(`${dir}/pointer`, 'gitdir: real.git\n')
    await fs.writelink(`${dir}/link`, Buffer.from('.'))
    const without = method => async path =>
      Object.assign(Object.create(await method(path)), { ino: 0 })
    const { stat, lstat, ...rest } = bound(fs)
    const promises = { ...rest, stat: without(stat), lstat: without(lstat) }
    const removed = await clean({
      fs: { promises },
      dir,
      // Another path to the same file.
      gitdir: `${dir}/link/pointer`,
      dryRun: true,
    })
    expect(removed).toContain('notes.txt')
    expect(removed).not.toContain('pointer')
  })

  it('throws when a backslash leads to another directory', async () => {
    // On Windows it is a slash.
    if (typeof process !== 'undefined' && process.platform === 'win32') return
    const { fs, dir } = await makeRepo('tmp-clean-38')
    await init({ fs, dir, gitdir: `${dir}/a/b` })
    await fs.write(`${dir}/pointer`, 'gitdir: a\\b\n')
    await fs.write(`${dir}/linked/HEAD`, 'ref: refs/heads/linked\n')
    await fs.write(`${dir}/linked/commondir`, '../a\\b\n')
    for (const args of [
      { dir, gitdir: `${dir}/a\\b` },
      { dir, gitdir: `${dir}/pointer` },
      { dir, gitdir: `${dir}/linked` },
      { dir: `${dir}\\src`, gitdir: `${dir}/a/b` },
    ]) {
      let error = null
      try {
        await clean({ fs, ...args, dryRun: true })
      } catch (err) {
        error = err
      }
      expect(error).toBeInstanceOf(Errors.UnsafeFilepathError)
    }
  })

  it('removes one file at a time, and stops when that fails', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-18')
    let running = 0
    let most = 0
    const unlink = async path => {
      most = Math.max(most, ++running)
      try {
        await new Promise(resolve => setTimeout(resolve, 10))
        if (path.endsWith('new/file.txt')) throw new Error('locked')
        await fs._unlink(path)
      } finally {
        running--
      }
    }
    let error = null
    try {
      await clean({
        fs: { promises: { ...bound(fs), unlink } },
        dir,
        gitdir,
        filepaths: ['new', 'notes.txt'],
      })
    } catch (err) {
      error = err
    }
    expect(error.message).toBe('locked')
    expect(running).toBe(0)
    expect(most).toBe(1)
    expect(await fs.exists(`${dir}/new/deep/file.txt`)).toBe(false)
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
  })

  it('throws, and removes nothing, when there is no repository or a filepath is empty', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-9')
    const run = async args => {
      try {
        await clean({ fs, dir, gitdir, directories: true, ...args })
      } catch (err) {
        return err
      }
    }
    const noRepo = await run({ gitdir: `${dir}/typo` })
    expect(noRepo).toBeInstanceOf(Errors.NotFoundError)
    expect(noRepo.caller).toBe('git.clean')
    for (const filepath of [undefined, '']) {
      const error = await run({ filepaths: [filepath] })
      expect(error).toBeInstanceOf(Errors.MissingParameterError)
    }
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(true)
  })

  it('keeps the files in a directory that a nested .gitignore re-includes', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-15')
    await fs.write(`${dir}/src/.gitignore`, '!out/\n')
    await fs.write(`${dir}/src/out/file.txt`, 'not ignored')
    const args = { fs, dir, gitdir, directories: true, onlyIgnored: true }
    expect(await clean(args)).toEqual([
      'logs/',
      'mixed/debug.log',
      'out/',
      'src/debug.log',
    ])
    expect(await fs.exists(`${dir}/src/out/file.txt`)).toBe(true)
  })

  it('applies a rule for directories from a nested .gitignore', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-10')
    await fs.write(`${dir}/src/.gitignore`, 'build/\n')
    await fs.mkdir(`${dir}/src/build`)
    await add({ fs, dir, gitdir, filepath: 'src/.gitignore' })
    expect(await isIgnored({ fs, dir, gitdir, filepath: 'src/build/' })).toBe(
      true
    )
    expect(
      await clean({ fs, dir, gitdir, filepaths: ['src'], dryRun: true })
    ).toEqual(['src/empty/', 'src/untracked.txt'])
  })
})
