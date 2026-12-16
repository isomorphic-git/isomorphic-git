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
      ['ab**/c', 'abx/y/c', '11'],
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
