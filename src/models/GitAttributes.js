import { join } from '../utils/join.js'
import { wildmatch } from '../utils/wildmatch.js'

const BLANK = /[ \t\r\n]/

// An attribute name is made of `-`, `.`, `_`, letters and digits, does not
// start with `-`, and `builtin_` is reserved
function isValidName(name) {
  return (
    /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(name) && !name.startsWith('builtin_')
  )
}

// Read a pattern in double quotes like `unquote_c_style` in git's quote.c.
// Returns the pattern and the rest of the line, or null if it is malformed.
function unquote(line) {
  const escapes = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 }
  const bytes = []
  let start = 1
  for (let i = 1; i < line.length; i++) {
    const c = line[i]
    if (c !== '"' && c !== '\\') continue
    bytes.push(...Buffer.from(line.slice(start, i)))
    if (c === '"') return [Buffer.from(bytes).toString(), line.slice(i + 1)]
    const e = line[++i]
    if (e === '\\' || e === '"') bytes.push(e.charCodeAt(0))
    else if (escapes[e]) bytes.push(escapes[e])
    else if (/^[0-3][0-7]{2}$/.test(line.slice(i, i + 3))) {
      bytes.push(parseInt(line.slice(i, i + 3), 8))
      i += 2
    } else return null
    start = i + 1
  }
  return null
}

// `*`, `?`, `[` and `\`
const SPECIAL = [42, 63, 91, 92]

/**
 * Parse an attributes file, like `parse_attr_line` in git's attr.c.
 *
 * @param {string} text
 * @param {boolean} macroOk - whether the file may define macros with `[attr]`
 */
function parse(text, macroOk) {
  const rules = []
  const macros = []
  // Like git, skip a UTF-8 BOM
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[ \t\r\n]+/, '')
    if (line === '' || line.startsWith('#')) continue
    // git ignores a line of 2048 bytes or more
    if (Buffer.byteLength(raw) >= 2048) continue
    let pattern
    let rest
    const unquoted = line.startsWith('"') ? unquote(line) : null
    if (unquoted) {
      ;[pattern, rest] = unquoted
    } else {
      const end = line.search(BLANK)
      pattern = end === -1 ? line : line.slice(0, end)
      rest = end === -1 ? '' : line.slice(end)
    }
    const attrs = []
    let valid = true
    for (const state of rest.split(/[ \t\r\n]+/).filter(Boolean)) {
      const equals = state.indexOf('=')
      let name = equals === -1 ? state : state.slice(0, equals)
      let value = equals === -1 ? true : state.slice(equals + 1)
      if (name.startsWith('-') || name.startsWith('!')) {
        value = name[0] === '-' ? false : null
        name = name.slice(1)
      }
      if (!isValidName(name)) valid = false
      attrs.push([name, value])
    }
    // git drops a line with an invalid attribute name
    if (!valid) continue
    if (pattern.startsWith('[attr]') && pattern.length > 6) {
      // Only the root .gitattributes and info/attributes can define macros
      const name = pattern.slice(6)
      if (macroOk && isValidName(name)) macros.push([name, attrs])
      continue
    }
    // A negative pattern is ignored, and one ending in a slash only matches
    // folders, which have no line endings
    if (pattern.startsWith('!') || pattern.endsWith('/')) continue
    // A pattern without a slash matches the file name at any depth; one with
    // a slash matches the path from the folder of the attributes file.
    const basename = !pattern.includes('/')
    const bytes = Buffer.from(
      pattern.startsWith('/') ? pattern.slice(1) : pattern
    )
    // Like `match_pathname` in git's dir.c, the part before the first
    // wildcard is compared on its own
    let prefix = bytes.findIndex(c => SPECIAL.includes(c))
    if (prefix === -1) prefix = bytes.length
    rules.push({ basename, pattern: bytes, prefix, attrs })
  }
  return { rules, macros }
}

function matches({ basename, pattern, prefix }, name, path, ignorecase) {
  if (basename) return wildmatch(pattern, name, false, ignorecase)
  if (prefix > path.length) return false
  const fold = c => (ignorecase && c >= 65 && c <= 90 ? c + 32 : c)
  for (let i = 0; i < prefix; i++) {
    if (fold(pattern[i]) !== fold(path[i])) return false
  }
  return wildmatch(
    pattern.subarray(prefix),
    path.subarray(prefix),
    true,
    ignorecase
  )
}

// `binary` is the macro git defines itself: `[attr]binary -diff -merge -text`
const builtin = {
  base: '',
  rules: [],
  macros: [
    [
      'binary',
      [
        ['diff', false],
        ['merge', false],
        ['text', false],
      ],
    ],
  ],
}

/**
 * The attributes git reads from `.gitattributes` files and
 * `$GIT_DIR/info/attributes`. Each file is read once per instance, so make one
 * per command or walk.
 */
export class GitAttributes {
  /**
   * @param {object} args
   * @param {import('./FileSystem.js').FileSystem} args.fs
   * @param {string} args.dir
   * @param {string} args.gitdir
   */
  constructor({ fs, dir, gitdir }) {
    this.fs = fs
    this.dir = dir
    this.gitdir = gitdir
    this.files = new Map()
  }

  _read(filepath, base, macroOk) {
    if (!this.files.has(filepath)) {
      this.files.set(
        filepath,
        this.fs
          .read(filepath, 'utf8')
          // Like git, treat a file it cannot read as empty
          .catch(() => null)
          .then(text => ({ base, ...parse(text || '', macroOk) }))
      )
    }
    return this.files.get(filepath)
  }

  /**
   * Find the attributes of a path, like `git check-attr --all`.
   *
   * @param {string} filepath - the path from the root of the working tree
   * @param {boolean} [ignorecase=false] - the `core.ignorecase` config value
   * @returns {Promise<Map<string, string|boolean|null>>} null for an attribute
   * that is explicitly unspecified with `!name`
   */
  async get(filepath, ignorecase = false) {
    const { dir, gitdir } = this
    // From the highest precedence to the lowest: info/attributes, then the
    // .gitattributes files from the deepest folder up to the root
    const pieces = filepath.split('/')
    const reads = [this._read(join(gitdir, 'info', 'attributes'), '', true)]
    for (let i = pieces.length - 1; i >= 0; i--) {
      const base = pieces.slice(0, i).join('/')
      reads.push(this._read(join(dir, base, '.gitattributes'), base, i === 0))
    }
    const frames = [...(await Promise.all(reads)), builtin]

    // The last definition of a macro wins
    const macros = new Map()
    for (const frame of frames) {
      for (let i = frame.macros.length - 1; i >= 0; i--) {
        const [name, attrs] = frame.macros[i]
        if (!macros.has(name)) macros.set(name, attrs)
      }
    }
    // Like `fill` in attr.c: go from the last matching line to the first, and
    // keep the first value found for each attribute
    const values = new Map()
    const fill = attrs => {
      for (let i = attrs.length - 1; i >= 0; i--) {
        const [name, value] = attrs[i]
        if (values.has(name)) continue
        values.set(name, value)
        if (value === true && macros.has(name)) fill(macros.get(name))
      }
    }
    const name = Buffer.from(pieces[pieces.length - 1])
    for (const { base, rules } of frames) {
      const path = Buffer.from(
        base ? filepath.slice(base.length + 1) : filepath
      )
      for (let i = rules.length - 1; i >= 0; i--) {
        const rule = rules[i]
        if (matches(rule, name, path, ignorecase === true)) fill(rule.attrs)
      }
    }
    return values
  }
}
