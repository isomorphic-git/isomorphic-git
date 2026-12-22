/* eslint-env node, browser, jasmine */
import { init, setConfig } from 'isomorphic-git'
import { GitAttributes } from 'isomorphic-git/internal-apis'

import { makeFixtureAsSubmodule } from './__helpers__/FixtureFSSubmodule.js'

describe('GitAttributes', () => {
  it('finds the attributes of a path like git check-attr', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(
      `${dir}/.gitattributes`,
      [
        // git skips a UTF-8 BOM
        '\ufeff* text=auto eol=lf',
        '*.png binary',
        // A folder pattern does not match the files inside the folder
        'docs/ text',
        'docs/** eol=crlf',
        '/top.txt top',
        'a/**/d.txt anyd',
        '[!abc].md notabc',
        '[attr]lf text eol=lf',
        '*.lf lf',
        'unset.txt !text',
        '"q q.txt" quoted',
      ].join('\n')
    )
    // A macro can only be defined in the root .gitattributes
    await fs.write(
      `${dir}/sub/.gitattributes`,
      '*.txt -text\n[attr]ignored text\n*.ign ignored\n'
    )
    await fs.write(
      `${gitdirsmfullpath}/info/attributes`,
      'sub/x.txt text=auto\n'
    )
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    const get = async filepath =>
      Object.fromEntries(await attributes.get(filepath, true))
    // Test
    // The values `git check-attr --all` prints for the same files
    const auto = { text: 'auto', eol: 'lf' }
    const binary = { binary: true, diff: false, merge: false, text: false }
    expect(await get('a.txt')).toEqual(auto)
    expect(await get('IMG.PNG')).toEqual({ ...binary, eol: 'lf' })
    expect(await get('docs/a/b.txt')).toEqual({ text: 'auto', eol: 'crlf' })
    expect(await get('top.txt')).toEqual({ ...auto, top: true })
    expect(await get('sub/top.txt')).toEqual({ text: false, eol: 'lf' })
    expect(await get('a/d.txt')).toEqual({ ...auto, anyd: true })
    expect(await get('a/b/c/d.txt')).toEqual({ ...auto, anyd: true })
    expect(await get('d.md')).toEqual({ ...auto, notabc: true })
    expect(await get('a.md')).toEqual(auto)
    expect(await get('x.lf')).toEqual({ text: true, eol: 'lf', lf: true })
    // `!text` makes text unspecified, which git check-attr does not print
    expect(await get('unset.txt')).toEqual({ text: null, eol: 'lf' })
    expect(await get('sub/x.txt')).toEqual(auto)
    expect(await get('sub/y.txt')).toEqual({ text: false, eol: 'lf' })
    expect(await get('sub/z.ign')).toEqual({ ...auto, ignored: true })
    expect(await get('q q.txt')).toEqual({ ...auto, quoted: true })
  })

  it('matches patterns like git check-attr', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    // Pattern, path, and whether git matches them with core.ignorecase false
    // and true. Recorded with `git check-attr` (git 2.48).
    const cases = [
      ['*.txt', 'a.txt', '11'],
      ['*.txt', 'dir/a.txt', '11'],
      ['*', 'a/b', '11'],
      ['?', 'é', '00'],
      ['??', 'é', '11'],
      ['a?c', 'a/c', '00'],
      ['f*o', 'foo', '11'],
      ['f*o', 'f/o', '00'],
      ['foo\\*', 'foo*', '11'],
      ['foo\\*', 'foox', '00'],
      ['foo\\', 'foo', '00'],
      ['**/foo', 'foo', '11'],
      ['**/foo', 'a/b/foo', '11'],
      ['a/**/b', 'a/b', '11'],
      ['a/**/b', 'a/x/y/b', '11'],
      ['a/**', 'a', '00'],
      ['a/**', 'a/b/c', '11'],
      ['a/**/**/b', 'a/b', '11'],
      ['***/foo', 'foo', '11'],
      ['a**b', 'a/b', '00'],
      ['a**b', 'axyb', '11'],
      ['*/foo', 'a/b/foo', '00'],
      ['a/*', 'a/b/c', '00'],
      // `**` after a letter is a single `*` since git 2.52 (git 2.48 says 11)
      ['ab**/c', 'abx/y/c', '00'],
      ['**\\/x', 'x', '00'],
      ['**\\/x', 'a/x', '11'],
      ['docs', 'docs/a.txt', '00'],
      ['docs/a', 'DOCS/A', '01'],
      ['[abc]', 'b', '11'],
      ['[!abc]', 'b', '00'],
      ['[^abc]', 'd', '11'],
      ['[]]', ']', '11'],
      ['[]-]', '-', '11'],
      ['[a-]', '-', '11'],
      ['[a-c]', 'B', '01'],
      ['[z-a]', 'z', '11'],
      ['[z-a]', 'm', '00'],
      ['[--A]', '5', '11'],
      ['[\\]]', ']', '11'],
      ['[\\1-\\3]', '2', '11'],
      ['[/]', '/', '00'],
      ['a[!/]b', 'a/b', '00'],
      ['[[:digit:]]', '7', '11'],
      ['[[:upper:]]', 'a', '01'],
      ['[[:lower:]]', 'A', '01'],
      ['[[:space:]]', '\u000b', '00'],
      ['[[:punct:]]', '_', '11'],
      ['[[:nope:]]', 'a', '00'],
      ['[[:]ab]', ':', '00'],
      ['[abc', 'a', '00'],
      ['[![:nope:]]', 'a', '00'],
      ['[[:]ab]', ':ab]', '11'],
      ['[!', 'a', '00'],
      ['A', 'a', '01'],
      ['\\A', 'a', '00'],
      ['\\A', 'A', '10'],
      ['[A]', 'A', '10'],
      ['[A]', 'a', '00'],
      ['[A-Z]', 'a', '01'],
      ['[B-a]', 'A', '01'],
      ['É', 'é', '00'],
    ]
    await fs.write(
      `${dir}/.gitattributes`,
      cases.map(([pattern], i) => `${pattern} case${i}`).join('\n')
    )
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    // Test
    for (const [i, [pattern, filepath, expected]] of cases.entries()) {
      let got = ''
      for (const ignorecase of [false, true]) {
        const values = await attributes.get(filepath, ignorecase)
        got += values.has(`case${i}`) ? '1' : '0'
      }
      expect([pattern, filepath, got]).toEqual([pattern, filepath, expected])
    }
  })

  it('matches a pattern with many stars in linear time', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/.gitattributes`, `${'*a'.repeat(40)}b slow\n`)
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    // Test
    // A backtracking matcher would take years on this
    const values = await attributes.get('a'.repeat(5000))
    expect(values.has('slow')).toBe(false)
  })

  it('reads paths that start with ./ like the same path without it', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/.gitattributes`, '[attr]lf text eol=lf\n*.txt lf\n')
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    // Test
    const expected = { lf: true, text: true, eol: 'lf' }
    for (const filepath of ['./a.txt', 'a.txt']) {
      expect(Object.fromEntries(await attributes.get(filepath))).toEqual(
        expected
      )
    }
  })

  it('keeps the bytes of a quoted pattern', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    // `\377` is a byte that is not UTF-8 on its own, and `\303\251` is é
    await fs.write(
      `${dir}/.gitattributes`,
      '"\\377.txt" ff\n"caf\\303\\251 x.txt" e\n'
    )
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    // Test
    expect((await attributes.get('\ufffd.txt')).has('ff')).toBe(false)
    expect((await attributes.get('café x.txt')).has('e')).toBe(true)
  })

  it('expands a long chain of macros', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    const lines = ['* m0']
    for (let i = 0; i < 20000; i++) lines.push(`[attr]m${i} m${i + 1}`)
    await fs.write(`${dir}/.gitattributes`, lines.join('\n'))
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    // Test
    expect((await attributes.get('a.txt')).get('m20000')).toBe(true)
  })

  it('ignores a line of 2048 bytes or more, not counting a CR, like git', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    // 2047 bytes and CRLF: kept. 2048 bytes: ignored. 2047 bytes and a CR
    // with no LF after it, at the end of the file: ignored.
    await fs.write(
      `${dir}/.gitattributes`,
      `*.a a${' '.repeat(2042)}\r\n*.b b${' '.repeat(2043)}\n` +
        `*.c c${' '.repeat(2042)}\r`
    )
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    // Test
    expect((await attributes.get('x.a')).get('a')).toBe(true)
    expect((await attributes.get('x.b')).get('b')).toBeUndefined()
    expect((await attributes.get('x.c')).get('c')).toBeUndefined()
  })

  it('parses lines like git check-attr', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(
      `${dir}/.gitattributes`,
      Buffer.concat([
        Buffer.from(
          [
            // The last definition of a macro wins
            '[attr]m a',
            '[attr]m b',
            '*.m m',
            '[attr]lf text eol=lf',
            '*.lf lf',
            // A macro can replace `binary`
            '[attr]binary -text custom',
            '*.bin binary',
            '  *.ws lead',
            // A name may not start with `-`: git drops the line
            'z.txt --bad ok',
            '"q\\"x" dq',
            // A line ends at a NUL byte, and so does a quoted pattern
            '*.n q3\0 q4',
            '"abc\\000cd" q1',
            // A quoted macro name ends at a blank
            '"[attr]qq extra" text',
            '*.q qq',
            '',
          ].join('\n')
        ),
        // Bytes that are not UTF-8 on their own are matched as bytes
        Buffer.from('[!\xc3]? p1\n*\xa9 p2\n', 'latin1'),
      ])
    )
    // info/attributes can define macros too, and its definition wins
    await fs.write(
      `${gitdirsmfullpath}/info/attributes`,
      '[attr]lf text eol=crlf\n[attr]im infomac\n*.im im\n'
    )
    const attributes = new GitAttributes({ fs, dir, gitdir: gitdirsmfullpath })
    const get = async filepath =>
      Object.fromEntries(await attributes.get(filepath))
    // Test
    // The values `git check-attr --all` prints for the same files
    expect(await get('x.m')).toEqual({ m: true, b: true })
    expect(await get('x.lf')).toEqual({ lf: true, text: true, eol: 'crlf' })
    expect(await get('x.bin')).toEqual({
      binary: true,
      text: false,
      custom: true,
    })
    expect(await get('a.ws')).toEqual({ lead: true })
    expect(await get('z.txt')).toEqual({})
    expect(await get('q"x')).toEqual({ dq: true })
    expect(await get('x.n')).toEqual({ q3: true })
    expect(await get('abc')).toEqual({ q1: true })
    expect(await get('x.q')).toEqual({ qq: true, text: true })
    expect(await get('x.im')).toEqual({ im: true, infomac: true })
    expect(await get('é')).toEqual({ p2: true })
  })

  it('reads an attributes file that cannot be read as empty, like git', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/.gitattributes`, '* text\n')
    await fs.write(`${gitdirsmfullpath}/info/attributes`, '*.txt -text\n')
    const readFile = fs._readFile
    const error = Object.assign(new Error('EACCES'), { code: 'EACCES' })
    // Test
    // Expected values are what `git check-attr text a.txt` gives with the
    // file unreadable: a warning, then the other file's rules
    for (const [unreadable, text] of [
      ['/.gitattributes', false],
      ['/info/attributes', true],
    ]) {
      fs._readFile = (filepath, options) =>
        filepath.endsWith(unreadable)
          ? Promise.reject(error)
          : readFile(filepath, options)
      const attributes = new GitAttributes({
        fs,
        dir,
        gitdir: gitdirsmfullpath,
      })
      expect([unreadable, (await attributes.get('a.txt')).get('text')]).toEqual(
        [unreadable, text]
      )
    }
  })

  it('does not read what a .gitattributes symbolic link points to', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/target`, '* text\n')
    await fs.writelink(`${dir}/.gitattributes`, Buffer.from('target'))
    // Reading through a link to a FIFO or a device could block
    const read = []
    const readFile = fs._readFile
    fs._readFile = (filepath, options) => {
      read.push(filepath)
      return readFile(filepath, options)
    }
    const attributes = new GitAttributes({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
    })
    // Test
    expect((await attributes.get('a.txt')).get('text')).toBeUndefined()
    expect(read.filter(p => p.endsWith('.gitattributes'))).toEqual([])
  })

  it('does not read an attributes file of 100 MB or more, like git', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${dir}/.gitattributes`, '* text\n')
    await fs.write(`${gitdirsmfullpath}/info/attributes`, '* eol=lf\n')
    // Report both files as 100 MB
    for (const command of ['_stat', '_lstat']) {
      const original = fs[command]
      fs[command] = async filepath => {
        const stat = await original(filepath)
        return filepath.endsWith('attributes')
          ? Object.assign(Object.create(stat), { size: 100 * 1024 * 1024 })
          : stat
      }
    }
    const read = []
    const readFile = fs._readFile
    fs._readFile = (filepath, options) => {
      read.push(filepath)
      return readFile(filepath, options)
    }
    const attributes = new GitAttributes({
      fs,
      dir,
      gitdir: gitdirsmfullpath,
    })
    // Test
    expect([...(await attributes.get('a.txt'))]).toEqual([])
    expect(read.filter(p => p.endsWith('attributes'))).toEqual([])
  })

  it('checks the size of the file an info/attributes symbolic link points to', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await fs.write(`${gitdirsmfullpath}/info/target`, '* text\n')
    await fs.writelink(
      `${gitdirsmfullpath}/info/attributes`,
      Buffer.from('target')
    )
    // Report the target, not the link, with another size
    let size
    const stat = fs._stat
    fs._stat = async filepath =>
      filepath.endsWith('/info/attributes')
        ? Object.assign(Object.create(await stat(filepath)), { size })
        : stat(filepath)
    let read
    const readFile = fs._readFile
    fs._readFile = (filepath, options) => {
      if (filepath.endsWith('/info/attributes')) read = true
      return readFile(filepath, options)
    }
    // Test
    // Like git, which follows this link and ignores a file of 100 MB or more
    const limit = 100 * 1024 * 1024
    for (const [targetSize, isRead] of [
      [limit - 1, true],
      [limit, false],
    ]) {
      size = targetSize
      read = false
      const attributes = new GitAttributes({
        fs,
        dir,
        gitdir: gitdirsmfullpath,
      })
      const text = (await attributes.get('a.txt')).get('text')
      expect([size, read, text]).toEqual([size, isRead, isRead || undefined])
    }
  })

  it('matches case-sensitively unless core.ignorecase is true', async () => {
    // Setup
    const { fs, dir, gitdir, gitdirsmfullpath } =
      await makeFixtureAsSubmodule('test-empty')
    await init({ fs, dir, gitdir })
    await setConfig({ fs, dir, gitdir, path: 'core.ignorecase', value: false })
    await fs.write(`${dir}/.gitattributes`, '*.png binary\n')
    // Test
    for (const ignorecase of [false, true]) {
      const attributes = new GitAttributes({
        fs,
        dir,
        gitdir: gitdirsmfullpath,
      })
      expect((await attributes.get('IMG.PNG', ignorecase)).get('text')).toEqual(
        ignorecase ? false : undefined
      )
    }
  })
})
