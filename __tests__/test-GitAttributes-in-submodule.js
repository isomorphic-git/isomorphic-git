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
