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

let tmp
let env

function git(cwd, args, input) {
  const result = spawnSync('git', args, { cwd, env, input })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr || result.error}`)
  }
  return result.stdout.toString()
}

// Git 2.32 and newer ignore a .gitattributes that is a symbolic link
const version = spawnSync('git', ['--version']).stdout
const [major, minor] = (String(version).match(/(\d+)\.(\d+)/) || [])
  .slice(1)
  .map(Number)
const hasGit = major !== undefined
const describeWithGit = hasGit ? describe : describe.skip
const gitIgnoresSymlinks = major > 2 || (major === 2 && minor >= 32)

// Windows refuses symbolic links without Developer Mode or admin rights
function canSymlink() {
  const probe = nodefs.mkdtempSync(join(os.tmpdir(), 'symlink-probe-'))
  try {
    nodefs.symlinkSync('target', join(probe, 'link'))
    return true
  } catch (err) {
    return false
  } finally {
    nodefs.rmSync(probe, { recursive: true, force: true })
  }
}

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
  beforeAll(() => {
    tmp = nodefs.mkdtempSync(join(os.tmpdir(), 'gitattributes-'))
    const globalConfig = join(tmp, 'gitconfig')
    // Keep every outside git setting out of the comparison: the environment
    // (a GIT_DIR set by a hook, for one), the system and user config, and the
    // system and user attributes files
    env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
    )
    Object.assign(env, {
      HOME: tmp,
      XDG_CONFIG_HOME: tmp,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_ATTR_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    })
    nodefs.writeFileSync(globalConfig, '')
  })

  afterAll(() => {
    try {
      nodefs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
    } catch (err) {
      // A busy file on Windows: leave it to the system's temp cleanup
    }
  })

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
      'bad.txt',
      '!a',
      '#a',
    ]
    const dir = makeRepo({
      '.gitattributes': [
        '\ufeff* text=auto eol=lf',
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
    'nulbyte.dat': '6100620d0a',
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
    // git converts these encodings to UTF-8; for ASCII content that changes
    // nothing but the line endings
    [
      { 'core.autocrlf': 'true' },
      {
        '.gitattributes':
          '* text eol=crlf\n*.txt -text\n*.dat working-tree-encoding=ISO-8859-1\nsub/** text working-tree-encoding=windows-1252\n',
      },
    ],
    // git treats a UTF-8 or empty working-tree-encoding as no encoding
    [
      {},
      {
        '.gitattributes':
          '* text working-tree-encoding=UTF-8\n*.dat working-tree-encoding=utf8\nsub/** working-tree-encoding=\n',
      },
    ],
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

  it.each(
    SETUPS.map(([config, attributes]) => ({
      setup: JSON.stringify([config, attributes]),
      config,
      attributes,
    }))
  )(
    'stages and reports the same files as git add and git diff: $setup',
    async ({ setup, config, attributes }) => {
      const files = { ...attributes }
      for (const [filepath, hex] of Object.entries(FILES)) {
        files[filepath] = Buffer.from(hex, 'hex')
      }
      const native = makeRepo(files, config)
      const ours = makeRepo(files, config)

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
  )

  const itWithSymlinks = gitIgnoresSymlinks && canSymlink() ? it : it.skip
  itWithSymlinks.each([
    ['to a file', 'rules'],
    ['to itself', '.gitattributes'],
  ])(
    'ignores a .gitattributes that is a symbolic link %s, like git',
    async (_, target) => {
      const results = []
      for (const native of [true, false]) {
        const dir = makeRepo({ rules: '* text\n', 'f.txt': 'a\r\n' })
        nodefs.symlinkSync(target, join(dir, '.gitattributes'))
        if (native) git(dir, ['add', 'f.txt'])
        else await add({ fs: nodefs, dir, filepath: 'f.txt' })
        results.push(git(dir, ['ls-files', '-s', 'f.txt']))
      }
      expect(results[1]).toEqual(results[0])
    }
  )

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

// git converts a file with a working-tree-encoding with iconv, so ask iconv
// how each encoding it knows writes CR LF. Skipped without the iconv command.
const iconvNames = (() => {
  const result = spawnSync('iconv', ['-l'])
  if (result.status !== 0) return []
  // `GNU libiconv` lists `NAME NAME`, glibc `NAME//, NAME//`
  return String(result.stdout)
    .split(/[\s,]+/)
    .map(name => name.replace(/\/+$/, ''))
    .filter(Boolean)
})()
const describeWithIconv = iconvNames.length > 0 ? describe : describe.skip

function iconv(name, text) {
  const result = spawnSync('iconv', ['-f', 'UTF-8', '-t', name], {
    input: text,
  })
  return result.status === 0 && result.stdout.length > 0 ? result.stdout : null
}

describeWithIconv('working-tree-encoding compared with iconv', () => {
  it('converts line endings only where iconv writes CR LF as 0d 0a', async () => {
    const dir = nodefs.mkdtempSync(join(os.tmpdir(), 'encodings-'))
    try {
      const fs = new FileSystem(nodefs)
      const filepath = join(dir, 'f')
      const wrong = []
      for (const name of iconvNames) {
        const crlf = iconv(name, '\r\n')
        if (!crlf) continue
        let content, expected
        if (crlf.toString('hex') === '0d0a') {
          // CR and LF are single bytes: convert, like git
          content = Buffer.from('0d0a0d0a', 'hex')
          expected = Buffer.from('0a0a', 'hex')
        } else if (crlf.includes(0)) {
          // 2 or 4 byte units: keep the bytes, where 0d 0a is a character
          // (U+0D0A in big-endian, U+0A0D in little-endian)
          content = iconv(name, 'ഊ਍\r\n')
          expected = content
        }
        // Other encodings (EBCDIC, ...) have no 0d 0a to convert
        if (!content || !expected) continue
        nodefs.writeFileSync(filepath, content)
        const buffer = await fs.read(filepath, {
          attributes: async () =>
            new Map(
              Object.entries({ text: true, 'working-tree-encoding': name })
            ),
        })
        if (!Buffer.from(buffer).equals(expected)) wrong.push(name)
      }
      expect(wrong).toEqual([])
    } finally {
      nodefs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
