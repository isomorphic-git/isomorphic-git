/* eslint-env node, browser, jasmine */
import {
  init,
  add,
  listFiles,
  readBlob,
  walk,
  STAGE,
  status,
  statusMatrix,
  getConfig,
  setConfig,
  writeBlob,
  writeTree,
  writeCommit,
  writeRef,
  resetIndex,
} from 'isomorphic-git'

import { makeFixture } from './__helpers__/FixtureFS.js'

// NOTE: we cannot actually commit a real .gitignore file in fixtures or fixtures won't be included in this repo
const writeGitIgnore = async (fs, dir) =>
  fs.write(
    dir + '/.gitignore',
    ['*-pattern.js', 'i.txt', 'js_modules', '.DS_Store'].join('\n')
  )

// NOTE: we cannot actually commit a real symlink in fixtures because it relies on core.symlinks being enabled
const writeSymlink = async (fs, dir) =>
  fs._symlink('c/e.txt', dir + '/e-link.txt')

// The content of the blob the index holds for a file, as hex
async function stagedHex({ fs, dir, gitdir, filepath }) {
  const [oid] = await walk({
    fs,
    dir,
    gitdir,
    trees: [STAGE()],
    map: async (path, [stage]) =>
      path === filepath && stage ? stage.oid() : undefined,
  })
  const { blob } = await readBlob({ fs, dir, gitdir, oid })
  return Buffer.from(blob).toString('hex')
}

describe('add', () => {
  it('file', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // Test
    await init({ fs, dir })
    await add({ fs, dir, filepath: 'a.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(1)
    await add({ fs, dir, filepath: 'a.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(1)
    await add({ fs, dir, filepath: 'a-copy.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(2)
    await add({ fs, dir, filepath: 'b.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(3)
  })
  it('multiple files', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // Test
    await init({ fs, dir })
    await add({ fs, dir, filepath: ['a.txt', 'a-copy.txt', 'b.txt'] })
    expect((await listFiles({ fs, dir })).length).toEqual(3)
  })
  it('multiple files with parallel=false', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // Test
    await init({ fs, dir })
    await add({
      fs,
      dir,
      filepath: ['a.txt', 'a-copy.txt', 'b.txt'],
      parallel: false,
    })
    expect((await listFiles({ fs, dir })).length).toEqual(3)
  })
  it('multiple files with one failure (normal error)', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // Test
    await init({ fs, dir })
    let err = null
    try {
      await add({ fs, dir, filepath: ['a.txt', 'a-copy.txt', 'non-existent'] })
    } catch (e) {
      err = e
    }
    expect(err.caller).toEqual('git.add')
    expect(err.name).toEqual('NotFoundError')
  })
  it('multiple files with 2 failures (MultipleGitError) and an ignored file', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)

    // Test
    await init({ fs, dir })
    let err = null
    try {
      await add({
        fs,
        dir,
        filepath: ['a.txt', 'i.txt', 'non-existent', 'also-non-existent'],
      })
    } catch (e) {
      err = e
    }
    expect(err.caller).toEqual('git.add')
    expect(err.name).toEqual('MultipleGitError')
    expect(err.errors.length).toEqual(2)
    err.errors.forEach(e => {
      expect(e.name).toEqual('NotFoundError')
    })
  })
  it('multiple files with 1 ignored', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)

    // Test
    await init({ fs, dir })
    await add({
      fs,
      dir,
      filepath: ['a.txt', 'i.txt'],
    })
  })
  it('multiple files with 1 ignored and force:true', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)

    // Test
    await init({ fs, dir })
    await add({
      fs,
      dir,
      filepath: ['a.txt', 'i.txt'],
      force: true,
    })
    expect((await listFiles({ fs, dir })).length).toEqual(2)
    expect(await listFiles({ fs, dir })).toEqual(['a.txt', 'i.txt'])
  })
  it('symlink', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // it's not currently possible to tests symlinks in the browser since there's no way to create them
    const symlinkCreated = await writeSymlink(fs, dir)
      .then(() => true)
      .catch(() => false)
    // Test
    await init({ fs, dir })
    await add({ fs, dir, filepath: 'c/e.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(1)
    if (!symlinkCreated) return
    await add({ fs, dir, filepath: 'e-link.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(2)
    const walkResult = await walk({
      fs,
      dir,
      trees: [STAGE()],
      map: async (filepath, [stage]) =>
        filepath === 'e-link.txt' && stage ? stage.oid() : undefined,
    })
    expect(walkResult.length).toEqual(1)
    const oid = walkResult[0]
    const { blob: symlinkTarget } = await readBlob({ fs, dir, oid })
    let symlinkTargetStr = Buffer.from(symlinkTarget).toString('utf8')
    if (symlinkTargetStr.startsWith('./')) {
      symlinkTargetStr = symlinkTargetStr.substr(2)
    }
    expect(symlinkTargetStr).toEqual('c/e.txt')
  })
  it('ignored file', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)
    // Test
    await init({ fs, dir })
    await add({ fs, dir, filepath: 'i.txt' })
    expect((await listFiles({ fs, dir })).length).toEqual(0)
  })
  it('ignored file but with force=true', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)
    // Test
    await init({ fs, dir })
    await add({ fs, dir, filepath: 'i.txt', force: true })
    expect((await listFiles({ fs, dir })).length).toEqual(1)
  })
  it('ignored file that is already tracked', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await init({ fs, dir })
    // Track the file before it becomes ignored. That is how a file ends up
    // tracked and ignored at the same time in a real repository.
    await add({ fs, dir, filepath: 'i.txt' })
    await writeGitIgnore(fs, dir)
    await fs.write(dir + '/i.txt', 'changed after being ignored')
    // Test
    await add({ fs, dir, filepath: 'i.txt' })
    // .gitignore applies to untracked files only, so canonical git stages this
    // change instead of silently doing nothing.
    const staged = await walk({
      fs,
      dir,
      trees: [STAGE()],
      map: async (filepath, [stage]) =>
        filepath === 'i.txt' && stage ? stage.oid() : undefined,
    })
    const { blob } = await readBlob({ fs, dir, oid: staged[0] })
    expect(Buffer.from(blob).toString('utf8')).toEqual(
      'changed after being ignored'
    )
  })
  it('tracked file inside an ignored folder', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await init({ fs, dir })
    // Track one file inside the folder before the folder becomes ignored.
    await add({ fs, dir, filepath: 'js_modules/awesome/index.js' })
    await writeGitIgnore(fs, dir)
    await fs.write(dir + '/js_modules/awesome/index.js', 'changed')
    await fs.write(dir + '/js_modules/untracked.js', 'never staged')
    // Test
    await add({ fs, dir, filepath: '.' })
    // Canonical git recurses into an ignored folder for the sake of the paths
    // it already tracks, and stages those while leaving the rest alone.
    const staged = await walk({
      fs,
      dir,
      trees: [STAGE()],
      map: async (filepath, [stage]) =>
        filepath === 'js_modules/awesome/index.js' && stage
          ? stage.oid()
          : undefined,
    })
    const { blob } = await readBlob({ fs, dir, oid: staged[0] })
    expect(Buffer.from(blob).toString('utf8')).toEqual('changed')
    expect(await listFiles({ fs, dir })).not.toContain(
      'js_modules/untracked.js'
    )
  })
  it('non-existant file', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // Test
    await init({ fs, dir })
    let err = null
    try {
      await add({ fs, dir, filepath: 'asdf.txt' })
    } catch (e) {
      err = e
    }
    expect(err.caller).toEqual('git.add')
  })
  it('folder', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    // Test
    await init({ fs, dir })
    expect((await listFiles({ fs, dir })).length).toEqual(0)
    await add({ fs, dir, filepath: 'c' })
    expect((await listFiles({ fs, dir })).length).toEqual(4)
  })
  it('folder with .gitignore', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)
    // Test
    await init({ fs, dir })
    expect((await listFiles({ fs, dir })).length).toEqual(0)
    await add({ fs, dir, filepath: 'c' })
    expect((await listFiles({ fs, dir })).length).toEqual(3)
  })
  it('folder with .gitignore and force', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)
    // Test
    await init({ fs, dir })
    expect((await listFiles({ fs, dir })).length).toEqual(0)
    await add({ fs, dir, filepath: 'c', force: true })
    expect((await listFiles({ fs, dir })).length).toEqual(4)
  })
  it('git add .', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)
    // Test
    await init({ fs, dir })
    expect((await listFiles({ fs, dir })).length).toEqual(0)
    await add({ fs, dir, filepath: '.' })
    expect((await listFiles({ fs, dir })).length).toEqual(7)
  })
  it('git add . with parallel=false', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    await writeGitIgnore(fs, dir)
    // Test
    await init({ fs, dir })
    expect((await listFiles({ fs, dir })).length).toEqual(0)
    await add({ fs, dir, filepath: '.', parallel: false })
    expect((await listFiles({ fs, dir })).length).toEqual(7)
  })
  it('git add . with core.autocrlf=true does not break binary files', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-add-autocrlf')
    expect(await getConfig({ fs, dir, gitdir, path: 'core.autocrlf' })).toEqual(
      'true'
    )
    const files = await fs.readdir(dir)
    expect(files.sort()).toMatchInlineSnapshot(`
      [
        "20thcenturyfoodcourt.png",
        "Test.md",
      ]
    `)
    const index = await listFiles({ fs, dir, gitdir })
    expect(index).toMatchInlineSnapshot(`
      [
        "20thcenturyfoodcourt.png",
        "Test.md",
      ]
    `)
    expect(new TextDecoder().decode(await fs.read(`${dir}/Test.md`))).toContain(
      `\r\n`
    )
    await fs.write(`${dir}/README.md`, '# test')

    await add({ fs, dir, gitdir, filepath: '.' })

    expect(
      await status({ fs, dir, gitdir, filepath: '20thcenturyfoodcourt.png' })
    ).toEqual('unmodified')
    expect(await status({ fs, dir, gitdir, filepath: 'Test.md' })).toEqual(
      'unmodified'
    )
    expect(await status({ fs, dir, gitdir, filepath: 'README.md' })).toEqual(
      'added'
    )
  })
  it('status with core.autocrlf=true reports a BOM file committed by git as unmodified', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-add-autocrlf')
    // The blob `git add` stores for a BOM file with CRLF line endings
    const oid = await writeBlob({
      fs,
      dir,
      gitdir,
      blob: Buffer.from('efbbbf68656c6c6f0a', 'hex'),
    })
    const tree = await writeTree({
      fs,
      dir,
      gitdir,
      tree: [{ mode: '100644', path: 'bom.txt', oid, type: 'blob' }],
    })
    const author = {
      name: 'Mr. Test',
      email: 'mrtest@example.com',
      timestamp: 1262356920,
      timezoneOffset: 0,
    }
    const commit = await writeCommit({
      fs,
      dir,
      gitdir,
      commit: {
        message: 'add bom.txt',
        tree,
        parent: [],
        author,
        committer: author,
      },
    })
    await writeRef({ fs, dir, gitdir, ref: 'HEAD', value: commit, force: true })
    await fs.write(`${dir}/bom.txt`, Buffer.from('efbbbf68656c6c6f0d0a', 'hex'))
    await resetIndex({ fs, dir, gitdir, filepath: 'bom.txt' })
    // Rewrite the same bytes so the index stats no longer match and status
    // has to hash the worktree file
    await new Promise(resolve => setTimeout(resolve, 1100))
    await fs.write(`${dir}/bom.txt`, Buffer.from('efbbbf68656c6c6f0d0a', 'hex'))
    expect(await status({ fs, dir, gitdir, filepath: 'bom.txt' })).toEqual(
      'unmodified'
    )
  })
  it('git add with core.autocrlf=true converts line endings like canonical git', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-add-autocrlf')
    // Expected blobs are what `git add` stores with core.autocrlf=true
    const cases = {
      'crlf.txt': ['610d0a620d0a', '610a620a'],
      'mixed.txt': ['610a620d0a630a', '610a620a630a'],
      'bom.txt': ['efbbbf68656c6c6f0d0a', 'efbbbf68656c6c6f0a'],
      'latin1.txt': ['636166e90d0a', '636166e90a'],
      'nul.bin': ['6100620d0a', '6100620d0a'],
      // binary only because of the non-printable byte ratio
      'control.bin': ['61010d0a', '61010d0a'],
      'lonecr.txt': ['610d620d0a', '610d620d0a'],
    }
    for (const [filepath, [content]] of Object.entries(cases)) {
      await fs.write(`${dir}/${filepath}`, Buffer.from(content, 'hex'))
      await add({ fs, dir, gitdir, filepath })
    }
    const staged = await walk({
      fs,
      dir,
      gitdir,
      trees: [STAGE()],
      map: async (filepath, [stage]) =>
        cases[filepath] && stage ? [filepath, await stage.oid()] : undefined,
    })
    expect(staged.length).toEqual(Object.keys(cases).length)
    for (const [filepath, oid] of staged) {
      const { blob } = await readBlob({ fs, dir, gitdir, oid })
      expect([filepath, Buffer.from(blob).toString('hex')]).toEqual([
        filepath,
        cases[filepath][1],
      ])
      expect(await status({ fs, dir, gitdir, filepath })).toEqual('added')
    }
  })
  it('git add with core.autocrlf=true keeps CRLF when the blob in the index has CRLF', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-add-autocrlf')
    const filepath = 'latin1.txt'
    await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value: false })
    await fs.write(`${dir}/${filepath}`, Buffer.from('636166e90d0a', 'hex'))
    await add({ fs, dir, gitdir, filepath })
    await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value: true })
    await fs.write(
      `${dir}/${filepath}`,
      Buffer.from('636166e90d0a6d6f72650d0a', 'hex')
    )
    await add({ fs, dir, gitdir, filepath })
    // The blob `git add` stores: the CRLF already in the index is kept
    expect(await stagedHex({ fs, dir, gitdir, filepath })).toEqual(
      '636166e90d0a6d6f72650d0a'
    )
  })
  it('git add converts line endings for every true spelling of core.autocrlf and for input', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-add-autocrlf')
    const values = {
      TRUE: true,
      1: true,
      on: true,
      Yes: true,
      input: true,
      false: false,
      0: false,
      off: false,
    }
    for (const [value, converts] of Object.entries(values)) {
      await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value })
      const filepath = `autocrlf-${value}.txt`
      await fs.write(`${dir}/${filepath}`, Buffer.from('610d0a620d0a', 'hex'))
      await add({ fs, dir, gitdir, filepath })
      expect([value, await stagedHex({ fs, dir, gitdir, filepath })]).toEqual([
        value,
        converts ? '610a620a' : '610d0a620d0a',
      ])
    }
  })

  it('git add applies the line-ending attributes like canonical git', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(
      `${dir}/.gitattributes`,
      '* text=auto eol=lf\n*.png binary\n*.crlf eol=crlf\n*.dat text\n*.info -text\n' +
        '*.old crlf\n*.input text=input\n*.keep -text eol=lf\n'
    )
    await fs.write(`${dir}/sub/.gitattributes`, '*.txt -text\n')
    await fs.write(`${dir}/sub/deep/.gitattributes`, '*.txt text\n')
    // info/attributes wins over every .gitattributes file
    await fs.write(`${gitdir}/info/attributes`, '*.info text\n')
    // Expected blobs are what `git add` stores, with core.autocrlf unset
    const cases = {
      'crlf.txt': ['610d0a620d0a', '610a620a'],
      'bom.txt': ['efbbbf610d0a', 'efbbbf610a'],
      // text=auto leaves binary content alone, and a lone CR makes it binary
      'nul.txt': ['6100620d0a', '6100620d0a'],
      'lonecr.txt': ['610d620d0a', '610d620d0a'],
      // text converts binary content too, but keeps a lone CR
      'nul.dat': ['6100620d0a', '6100620a'],
      'lonecr.dat': ['610d620d0a', '610d620a'],
      'x.png': ['610d0a', '610d0a'],
      'x.crlf': ['610d0a', '610a'],
      'x.info': ['610d0a', '610a'],
      // `crlf` is the old name of `text`, and `-text` wins over `eol`
      'x.old': ['610d0a', '610a'],
      'x.input': ['610d0a', '610a'],
      'x.keep': ['610d0a', '610d0a'],
      'sub/a.txt': ['610d0a', '610d0a'],
      'sub/deep/b.txt': ['610d0a', '610a'],
    }
    for (const [filepath, [content]] of Object.entries(cases)) {
      await fs.write(`${dir}/${filepath}`, Buffer.from(content, 'hex'))
    }
    await add({ fs, dir, gitdir, filepath: '.' })
    for (const [filepath, [, blob]] of Object.entries(cases)) {
      expect([
        filepath,
        await stagedHex({ fs, dir, gitdir, filepath }),
      ]).toEqual([filepath, blob])
    }
  })
  it('git add uses core.autocrlf for paths without line-ending attributes', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value: true })
    await fs.write(
      `${dir}/.gitattributes`,
      '*.keep -text\n*.txt -text\nunset.txt !text\n'
    )
    const cases = {
      'a.md': ['610d0a', '610a'],
      'a.keep': ['610d0a', '610d0a'],
      'a.txt': ['610d0a', '610d0a'],
      // `!text` makes text unspecified again, so core.autocrlf decides
      'unset.txt': ['610d0a', '610a'],
    }
    for (const [filepath, [content]] of Object.entries(cases)) {
      await fs.write(`${dir}/${filepath}`, Buffer.from(content, 'hex'))
      await add({ fs, dir, gitdir, filepath })
      expect([
        filepath,
        await stagedHex({ fs, dir, gitdir, filepath }),
      ]).toEqual([filepath, cases[filepath][1]])
    }
  })
  it('git add with text=auto keeps CRLF when the blob in the index has CRLF', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    for (const filepath of ['auto.txt', 'text.txt']) {
      await fs.write(`${dir}/${filepath}`, Buffer.from('610d0a', 'hex'))
      await add({ fs, dir, gitdir, filepath })
    }
    await fs.write(
      `${dir}/.gitattributes`,
      '* text=auto eol=lf\ntext.txt text eol=lf\n'
    )
    for (const filepath of ['auto.txt', 'text.txt']) {
      await fs.write(`${dir}/${filepath}`, Buffer.from('610d0a620d0a', 'hex'))
      await add({ fs, dir, gitdir, filepath })
    }
    // The blobs `git add` stores: only text=auto keeps the CRLF in the index
    expect(await stagedHex({ fs, dir, gitdir, filepath: 'auto.txt' })).toEqual(
      '610d0a620d0a'
    )
    expect(await stagedHex({ fs, dir, gitdir, filepath: 'text.txt' })).toEqual(
      '610a620a'
    )
  })

  it('git add applies eol, crlf and text=input on their own like canonical git', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(
      `${dir}/.gitattributes`,
      [
        '*.lf eol=lf',
        '*.crlf eol=crlf',
        '*.old crlf',
        '*.oldin crlf=input',
        '*.input text=input',
        '*.both -text crlf',
        // An unknown text value falls back to crlf, then to eol
        '*.foo text=foo eol=lf',
        '*.foo2 text=foo',
      ].join('\n')
    )
    // The content has a NUL byte, so only a text rule converts it. Expected
    // blobs are what `git add` stores, with core.autocrlf unset.
    const cases = {
      'x.lf': '6100620a',
      'x.crlf': '6100620a',
      'x.old': '6100620a',
      'x.oldin': '6100620a',
      'x.input': '6100620a',
      'x.both': '6100620d0a',
      'x.foo': '6100620a',
      'x.foo2': '6100620d0a',
      'x.none': '6100620d0a',
    }
    for (const filepath of Object.keys(cases)) {
      await fs.write(`${dir}/${filepath}`, Buffer.from('6100620d0a', 'hex'))
    }
    await add({ fs, dir, gitdir, filepath: '.' })
    for (const [filepath, blob] of Object.entries(cases)) {
      expect([
        filepath,
        await stagedHex({ fs, dir, gitdir, filepath }),
      ]).toEqual([filepath, blob])
    }
  })
  it('git add keeps the bytes of a UTF-16 or UTF-32 working-tree-encoding', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(
      `${dir}/.gitattributes`,
      [
        '* text',
        '*.utf16 working-tree-encoding=UTF-16LE',
        '*.utf32 working-tree-encoding=utf32le',
        '*.ucs2 working-tree-encoding=UCS-2LE',
        '*.unicode working-tree-encoding=UNICODELITTLE',
        '*.ucs2iso working-tree-encoding=ISO-10646-UCS-2',
        '*.u11 working-tree-encoding=UNICODE-1-1',
        '*.csu11 working-tree-encoding=csUnicode11',
        '*.ucs4iso working-tree-encoding=ISO-10646-UCS-4',
        '*.csucs4 working-tree-encoding=csUCS4',
        '*.utf7 working-tree-encoding=UNICODE-1-1-UTF-7',
        '*.utf8 working-tree-encoding=utf8',
        '*.latin1 working-tree-encoding=ISO-8859-1',
        '*.cp1252 working-tree-encoding=windows-1252',
        '*.empty working-tree-encoding=',
      ].join('\n')
    )
    // U+0D05 then LF in UTF-16LE: its 0d byte is not a CR. git stores this
    // file as UTF-8 (e0b4850a); isomorphic-git does not convert encodings, so
    // it keeps the bytes of UTF-16 and UTF-32 files, by any of their names,
    // instead of breaking a character (also U+0D0A then CRLF in UCS-2 and
    // UCS-4 big-endian). In other encodings, UTF-7 included, CR and LF are
    // single bytes, so the line endings are converted like git does (`git
    // add` stores 610a).
    const cases = {
      'x.utf16': ['050d0a00', '050d0a00'],
      'x.utf32': ['0d0a00000a000000', '0d0a00000a000000'],
      'x.ucs2': ['050d0a00', '050d0a00'],
      'x.unicode': ['fffe050d0a00', 'fffe050d0a00'],
      'x.ucs2iso': ['0d0a000d000a', '0d0a000d000a'],
      'x.u11': ['0d0a000d000a', '0d0a000d000a'],
      'x.csu11': ['0d0a000d000a', '0d0a000d000a'],
      'x.ucs4iso': ['00000d0a0000000d0000000a', '00000d0a0000000d0000000a'],
      'x.csucs4': ['00000d0a0000000d0000000a', '00000d0a0000000d0000000a'],
      'x.utf7': ['610d0a', '610a'],
      'x.utf8': ['610d0a', '610a'],
      'x.latin1': ['610d0a', '610a'],
      'x.cp1252': ['610d0a', '610a'],
      'x.empty': ['610d0a', '610a'],
    }
    for (const [filepath, [content]] of Object.entries(cases)) {
      await fs.write(`${dir}/${filepath}`, Buffer.from(content, 'hex'))
    }
    await add({ fs, dir, gitdir, filepath: '.' })
    for (const [filepath, [, blob]] of Object.entries(cases)) {
      expect([
        filepath,
        await stagedHex({ fs, dir, gitdir, filepath }),
      ]).toEqual([filepath, blob])
    }
  })
  it('git add with parallel=false applies the rules of a subfolder', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/sub/.gitattributes`, '* text\n')
    await fs.write(`${dir}/sub/a.txt`, Buffer.from('610d0a', 'hex'))
    await add({ fs, dir, gitdir, filepath: '.', parallel: false })
    expect(await stagedHex({ fs, dir, gitdir, filepath: 'sub/a.txt' })).toEqual(
      '610a'
    )
  })
  it('git add matches the rules with core.ignorecase', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await setConfig({ fs, dir, gitdir, path: 'core.autocrlf', value: true })
    await fs.write(`${dir}/.gitattributes`, '*.TXT -text\n')
    // Expected blobs are what `git add` stores; an invalid value counts as
    // false instead of failing
    for (const [value, blob] of [
      [true, '610d0a'],
      [false, '610a'],
      ['maybe', '610a'],
    ]) {
      await setConfig({ fs, dir, gitdir, path: 'core.ignorecase', value })
      const filepath = `${value}.txt`
      await fs.write(`${dir}/${filepath}`, Buffer.from('610d0a', 'hex'))
      await add({ fs, dir, gitdir, filepath })
      expect([value, await stagedHex({ fs, dir, gitdir, filepath })]).toEqual([
        value,
        blob,
      ])
    }
  })
  it('git add with text=auto converts a file whose blob in the index is binary', async () => {
    const { fs, dir, gitdir } = await makeFixture('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/f.txt`, Buffer.from('6100620d0a', 'hex'))
    await add({ fs, dir, gitdir, filepath: 'f.txt' })
    await fs.write(`${dir}/.gitattributes`, '* text=auto\n')
    await fs.write(`${dir}/f.txt`, Buffer.from('610d0a620d0a', 'hex'))
    await add({ fs, dir, gitdir, filepath: 'f.txt' })
    // The blob `git add` stores: a binary blob does not count as CRLF text
    expect(await stagedHex({ fs, dir, gitdir, filepath: 'f.txt' })).toEqual(
      '610a620a'
    )
  })

  it('a failed index write leaves nothing staged when the cache is shared', async () => {
    // Setup
    const { fs, dir } = await makeFixture('test-add')
    const cache = {}
    await init({ fs, dir })
    await add({ fs, dir, filepath: 'b.txt', cache })
    const failure = new Error('ENOSPC: no space left on device')
    let failing = true
    const write = fs.write.bind(fs)
    fs.write = async (filepath, ...args) => {
      if (failing && filepath.replace(/\\/g, '/').endsWith('/index')) {
        throw failure
      }
      return write(filepath, ...args)
    }
    // Test
    await expect(add({ fs, dir, filepath: 'a.txt', cache })).rejects.toBe(
      failure
    )
    // a.txt never reached the index on disk, so it is not staged. Reading the
    // status writes nothing, so it works while the index cannot be written.
    const untracked = [['a.txt', 0, 2, 0]]
    expect(
      await statusMatrix({ fs, dir, filepaths: ['a.txt'], cache })
    ).toEqual(untracked)
    failing = false
    expect(
      await statusMatrix({ fs, dir, filepaths: ['a.txt'], cache })
    ).toEqual(untracked)
    expect(await listFiles({ fs, dir })).toEqual(['b.txt'])
  })
})
