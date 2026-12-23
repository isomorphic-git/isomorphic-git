/* eslint-env node, browser, jasmine */
import { Errors, add, clean, init, isIgnored, listFiles } from 'isomorphic-git'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

// Every expected list in this file is what `git clean -n` (git 2.56.1) prints
// for the same files, unless a test says otherwise.
describe('clean', () => {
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

  it('removes a symbolic link, not what it points to', async () => {
    const { fs, dir, gitdir } = await makeRepo('tmp-clean-7')
    await fs.writelink(`${dir}/link`, Buffer.from('src'))
    expect(await clean({ fs, dir, gitdir, filepaths: ['link'] })).toEqual([
      'link',
    ])
    expect(await fs.lstat(`${dir}/link`)).toBe(null)
    expect(await fs.exists(`${dir}/src/untracked.txt`)).toBe(true)
  })

  it('keeps the git directory when it is in the working directory under another name', async () => {
    const { fs, dir } = await makeRepo('tmp-clean-8')
    const gitdir = `${dir}/.mygit`
    await init({ fs, dir, gitdir })
    await clean({ fs, dir, gitdir, ignored: true, directories: true })
    expect(await fs.exists(`${gitdir}/HEAD`)).toBe(true)
    expect(await fs.exists(`${dir}/notes.txt`)).toBe(false)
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
