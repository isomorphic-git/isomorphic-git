/* eslint-env node, jasmine */
import { spawnSync } from 'child_process'
import * as nodefs from 'fs'
import * as os from 'os'
import { join } from 'path'

import { add, status, statusMatrix } from 'isomorphic-git'
import { FileSystem, GitAttributes } from 'isomorphic-git/internal-apis'

// These tests run the same steps with the git command line and with
// isomorphic-git and compare the results. They are skipped when git is not
// installed. (node-only: they run git.)

const tmp = nodefs.mkdtempSync(join(os.tmpdir(), 'gitattributes-'))
const emptyConfig = join(tmp, 'empty-config')
nodefs.writeFileSync(emptyConfig, '')
// Keep the user's and the system's git config out of the comparison
const env = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}

function git(cwd, args, input) {
  const result = spawnSync('git', args, { cwd, env, input })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr || result.error}`)
  }
  return result.stdout.toString()
}

const hasGit = spawnSync('git', ['--version'], { env }).status === 0
const describeWithGit = hasGit ? describe : describe.skip

let count = 0
function makeRepo(files, config = {}) {
  const dir = join(tmp, `repo${count++}`)
  nodefs.mkdirSync(dir)
  git(dir, ['init', '-q', '.'])
  for (const [key, value] of Object.entries(config)) {
    git(dir, ['config', key, value])
  }
  for (const [filepath, content] of Object.entries(files)) {
    nodefs.mkdirSync(join(dir, filepath, '..'), { recursive: true })
    nodefs.writeFileSync(join(dir, filepath), content)
  }
  return dir
}

describeWithGit('.gitattributes compared with the git command line', () => {
  afterAll(() => nodefs.rmSync(tmp, { recursive: true, force: true }))

  it('finds the same attributes as git check-attr', async () => {
    // Not `ab**/c`, which git 2.52 matches differently from older git
    const patterns = [
      '*',
      '**',
      '***',
      '?',
      '???',
      '*.txt',
      'f*',
      'f*o',
      '*o*',
      'foo\\*',
      'foo\\',
      '\\a\\b',
      '[abc]',
      '[!abc]',
      '[^abc]',
      '[a-c]x',
      '[]]',
      '[]-]',
      '[a-]',
      '[z-a]',
      '[--A]',
      '[\\]]',
      '[\\1-\\3]',
      '[/]',
      'a[!/]b',
      '[[:alpha:]]*',
      '[[:digit:]]',
      '[[:upper:]]',
      '[[:lower:]]',
      '[[:punct:]]',
      '[[:nope:]]',
      '[[:]ab]',
      '[abc',
      '[!',
      'A',
      '\\A',
      '[A]',
      '[A-Z]',
      '[B-a]',
      'é',
      'É',
      'caf?',
      'caf??',
      '**/foo',
      '*/foo',
      'a/**',
      'a/**/b',
      'a/**/**/b',
      'a/*',
      'a**b',
      '**\\/x',
      '/top',
      'a//b',
      'docs',
      'docs/',
      'docs/*',
      '!a',
      '#a',
      'sub/x',
      'x/',
      '*.bin',
    ]
    const paths = [
      'foo',
      'Foo',
      'fo',
      'foobar',
      'a',
      'A',
      'b',
      'd',
      'ax',
      'Bx',
      'z',
      'm',
      ']',
      '-',
      '5',
      '2',
      'a.txt',
      'A.TXT',
      'é',
      'É',
      'café',
      'cafe',
      'top',
      'x',
      'q',
      'a/b',
      'a/x/b',
      'a/x/y/b',
      'a/b/c',
      'ab/c',
      'abx/y/c',
      'axyb',
      'docs',
      'docs/a',
      'docs/a/b',
      'sub/x',
      'sub/top',
      'sub/foo',
      'x/foo',
      'x/y/foo',
      'p.bin',
      'sub/p.bin',
      'k.mac',
      'sub/k.mac',
      'unset.txt',
    ]
    const dir = makeRepo({
      '.gitattributes': [
        '﻿* text=auto eol=lf',
        ...patterns.map((pattern, i) => `${pattern} p${i}`),
        '[attr]mac text eol=crlf',
        '*.mac mac',
        'unset.txt !text',
        '"q" quoted',
        'bad.txt text %bad',
      ].join('\n'),
      'sub/.gitattributes': [
        ...patterns.map((pattern, i) => `${pattern} s${i}`),
        '*.bin -binary text',
        '[attr]mac -text',
      ].join('\n'),
      '.git/info/attributes': '*.mac -eol\n',
    })
    const fs = new FileSystem(nodefs)
    for (const ignorecase of [false, true]) {
      git(dir, ['config', 'core.ignorecase', String(ignorecase)])
      const out = git(
        dir,
        ['check-attr', '-z', '-a', '--stdin'],
        paths.join('\0') + '\0'
      ).split('\0')
      const expected = Object.fromEntries(paths.map(p => [p, {}]))
      for (let i = 0; i + 2 < out.length; i += 3) {
        expected[out[i]][out[i + 1]] = out[i + 2]
      }
      const attributes = new GitAttributes({ fs, dir, gitdir: `${dir}/.git` })
      for (const filepath of paths) {
        const got = {}
        for (const [name, value] of await attributes.get(
          filepath,
          ignorecase
        )) {
          if (value !== null) {
            got[name] =
              value === true ? 'set' : value === false ? 'unset' : value
          }
        }
        expect([ignorecase, filepath, got]).toEqual([
          ignorecase,
          filepath,
          expected[filepath],
        ])
      }
    }
  })

  // Every file with each setup; hex content
  const FILES = {
    'crlf.txt': '610d0a620d0a',
    'lf.txt': '610a620a',
    'mixed.txt': '610a620d0a',
    'bom.txt': 'efbbbf610d0a',
    'nul.dat': '6100620d0a',
    'lonecr.txt': '610d620d0a',
    'control.dat': '61010d0a',
    'eof.txt': '610d0a1a',
    'cr.txt': '0d',
    'empty.txt': '',
    'sub/a.txt': '610d0a',
    'sub/b.bin': '610d0a',
    'sub/deep/c.txt': '610d0a',
    'x.info': '610d0a',
  }
  const SETUPS = [
    [{}, {}],
    [{ 'core.autocrlf': 'true' }, {}],
    [{}, { '.gitattributes': '* text=auto eol=lf\n' }],
    [{}, { '.gitattributes': '* text=auto\n' }],
    [{}, { '.gitattributes': '* text\n' }],
    [{}, { '.gitattributes': '* eol=crlf\n' }],
    [{}, { '.gitattributes': '* text=auto eol=crlf\n' }],
    [{}, { '.gitattributes': '* -text eol=lf\n' }],
    [{}, { '.gitattributes': '* text\n*.bin binary\n*.dat binary\n' }],
    [{ 'core.autocrlf': 'true' }, { '.gitattributes': '* -text\n' }],
    [
      { 'core.autocrlf': 'input' },
      { '.gitattributes': '* -text\nsub/** !text\n' },
    ],
    [{}, { '.gitattributes': '*.txt crlf\n*.dat crlf=input\nsub/* -crlf\n' }],
    [{}, { '.gitattributes': '[attr]lf text eol=lf\n*.txt lf\n' }],
    [
      {},
      {
        '.gitattributes': '* text\n',
        'sub/.gitattributes': '*.txt -text\n',
        'sub/deep/.gitattributes': '* text=auto\n',
      },
    ],
    [
      {},
      {
        '.gitattributes': '* -text\n',
        '.git/info/attributes': '*.txt text\n',
      },
    ],
  ]
  const toCrlf = hex =>
    Buffer.from(
      Buffer.from(hex, 'hex').toString('latin1').replace(/\r?\n/g, '\r\n'),
      'latin1'
    )

  it('stages and reports the same files as git add and git diff', async () => {
    for (const [config, attributes] of SETUPS) {
      const files = { ...attributes }
      for (const [filepath, hex] of Object.entries(FILES)) {
        files[filepath] = Buffer.from(hex, 'hex')
      }
      const native = makeRepo(files, config)
      const ours = makeRepo(files, config)
      const setup = JSON.stringify([config, attributes])

      git(native, ['add', '-A'])
      await add({ fs: nodefs, dir: ours, filepath: '.' })
      expect([setup, git(ours, ['ls-files', '-s'])]).toEqual([
        setup,
        git(native, ['ls-files', '-s']),
      ])

      // Commit, then rewrite every file with CRLF and an older mtime, so
      // both sides have to hash the working copy
      for (const dir of [native, ours]) {
        git(dir, ['commit', '-q', '-m', 'files'])
        for (const [filepath, hex] of Object.entries(FILES)) {
          nodefs.writeFileSync(join(dir, filepath), toCrlf(hex))
          nodefs.utimesSync(join(dir, filepath), 1e9, 1e9)
        }
      }
      const changed = git(native, ['diff', '--name-only'])
        .split('\n')
        .filter(Boolean)
        .sort()
      const matrix = await statusMatrix({ fs: nodefs, dir: ours })
      expect([
        setup,
        matrix
          .filter(([, , workdir, stage]) => workdir !== stage)
          .map(row => row[0])
          .sort(),
      ]).toEqual([setup, changed])
      for (const filepath of Object.keys(FILES)) {
        const state = await status({ fs: nodefs, dir: ours, filepath })
        expect([setup, filepath, state]).toEqual([
          setup,
          filepath,
          changed.includes(filepath) ? '*modified' : 'unmodified',
        ])
      }

      git(native, ['add', '-A'])
      await add({ fs: nodefs, dir: ours, filepath: '.' })
      expect([setup, git(ours, ['ls-files', '-s'])]).toEqual([
        setup,
        git(native, ['ls-files', '-s']),
      ])
    }
  })

  it('ignores a .gitattributes that is a symbolic link, like git', async () => {
    const results = []
    for (const native of [true, false]) {
      const dir = makeRepo({ rules: '* text\n', 'f.txt': 'a\r\n' })
      try {
        nodefs.symlinkSync('rules', join(dir, '.gitattributes'))
      } catch (err) {
        // Windows refuses symbolic links without Developer Mode
        return
      }
      if (native) git(dir, ['add', 'f.txt'])
      else await add({ fs: nodefs, dir, filepath: 'f.txt' })
      results.push(git(dir, ['ls-files', '-s', 'f.txt']))
    }
    expect(results[1]).toEqual(results[0])
  })

  it('keeps the CRLF already in the index like git', async () => {
    for (const attributes of [
      '* text=auto\n',
      '* text=auto eol=lf\n',
      '* text=auto eol=crlf\n',
      '* text\n',
      '* eol=lf\n',
    ]) {
      const results = []
      for (const native of [true, false]) {
        const dir = makeRepo({ 'f.txt': 'a\r\n' })
        git(dir, ['add', '-A'])
        git(dir, ['commit', '-q', '-m', 'crlf'])
        nodefs.writeFileSync(join(dir, '.gitattributes'), attributes)
        nodefs.writeFileSync(join(dir, 'f.txt'), 'a\r\nb\r\n')
        if (native) git(dir, ['add', 'f.txt'])
        else await add({ fs: nodefs, dir, filepath: 'f.txt' })
        results.push(git(dir, ['ls-files', '-s', 'f.txt']))
      }
      expect([attributes, results[1]]).toEqual([attributes, results[0]])
    }
  })
})
