import { join } from '../utils/join.js'
import { compileGlob, matchGlob } from '../utils/matchGlob.js'

// An attribute name is made of `-`, `.`, `_`, letters and digits, does not
// start with `-`, and `builtin_` is reserved
function isValidName(name) {
  return (
    /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(name) && !name.startsWith('builtin_')
  )
}

// Read a pattern in double quotes, with C-style escapes. Returns the pattern
// bytes and the rest of the line, or null if it is malformed.
function unquote(line) {
  const escapes = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 }
  const bytes = []
  let start = 1
  for (let i = 1; i < line.length; i++) {
    const c = line[i]
    if (c !== '"' && c !== '\\') continue
    bytes.push(...Buffer.from(line.slice(start, i)))
    if (c === '"') return [Buffer.from(bytes), line.slice(i + 1)]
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

/**
 * Parse an attributes file, following gitattributes(5).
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
    const line = raw.replace(/^[ \t\r]+/, '')
    // git also ignores a line of 2048 bytes or more, not counting a CR at
    // its end
    const length = Buffer.byteLength(raw.replace(/\r$/, ''))
    if (line === '' || line[0] === '#' || length >= 2048) {
      continue
    }
    const [bytes, rest] = (line[0] === '"' && unquote(line)) || [
      Buffer.from(line.match(/^[^ \t\r]*/)[0]),
      line.replace(/^[^ \t\r]*/, ''),
    ]
    // `name`, `-name`, `!name` (unspecified) and `name=value`
    const attrs = rest
      .split(/[ \t\r]+/)
      .filter(Boolean)
      .map(state => {
        const [, sign, name, value = true] = state.match(
          /^([-!]?)([^=]*)(?:=([\s\S]*))?$/
        )
        return [name, sign === '-' ? false : sign === '!' ? null : value]
      })
    // git drops a line with an invalid attribute name
    if (!attrs.every(([name]) => isValidName(name))) continue
    // The pattern as one character per byte
    const pattern = bytes.toString('latin1')
    if (pattern.startsWith('[attr]') && pattern.length > 6) {
      // Only the root .gitattributes and info/attributes can define macros
      const name = pattern.slice(6)
      if (macroOk && isValidName(name)) macros.push([name, attrs])
      continue
    }
    // A negative pattern is ignored, and one ending in a slash only matches
    // folders, which have no line endings
    if (pattern[0] === '!' || pattern.endsWith('/')) continue
    // A pattern without a slash matches the file name at any depth; one with
    // a slash matches the path from the folder of the attributes file.
    const basename = !pattern.includes('/')
    const glob = compileGlob(pattern[0] === '/' ? bytes.subarray(1) : bytes)
    if (glob) rules.push({ basename, glob, attrs })
  }
  return { rules, macros }
}

// `binary` is the macro git defines itself: `[attr]binary -diff -merge -text`
const builtin = {
  base: '',
  rules: [],
  macros: [['binary', ['diff', 'merge', 'text'].map(name => [name, false])]],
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

  _read(filepath, base, macroOk, noFollow) {
    if (!this.files.has(filepath)) {
      const { fs } = this
      const text = fs
        .read(filepath, 'utf8')
        // Like git, ignore a .gitattributes that is a symbolic link
        .then(async text =>
          text !== null &&
          noFollow &&
          (await fs.lstat(filepath)).isSymbolicLink()
            ? null
            : text
        )
        // and treat a file it cannot read as empty
        .catch(() => null)
      this.files.set(
        filepath,
        text.then(text => ({ base, ...parse(text || '', macroOk) }))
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
    const pieces = filepath.split('/').filter(p => p !== '' && p !== '.')
    filepath = pieces.join('/')
    const reads = [this._read(join(gitdir, 'info', 'attributes'), '', true)]
    for (let i = pieces.length - 1; i >= 0; i--) {
      const base = pieces.slice(0, i).join('/')
      const file = join(dir, base, '.gitattributes')
      reads.push(this._read(file, base, i === 0, true))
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
    // Go from the last matching line to the first and keep the first value
    // found for each attribute, so later lines and deeper files win
    const values = new Map()
    const fill = attrs => {
      // A set macro is expanded right away, with a stack instead of recursion
      const stack = [[attrs, attrs.length]]
      while (stack.length > 0) {
        const top = stack[stack.length - 1]
        if (top[1] === 0) {
          stack.pop()
          continue
        }
        const [name, value] = top[0][--top[1]]
        if (values.has(name)) continue
        values.set(name, value)
        const macro = value === true && macros.get(name)
        if (macro) stack.push([macro, macro.length])
      }
    }
    const name = Buffer.from(pieces[pieces.length - 1] || '')
    for (const { base, rules } of frames) {
      const path = Buffer.from(
        base ? filepath.slice(base.length + 1) : filepath
      )
      for (let i = rules.length - 1; i >= 0; i--) {
        const { basename, glob, attrs } = rules[i]
        if (matchGlob(glob, basename ? name : path, ignorecase === true)) {
          fill(attrs)
        }
      }
    }
    return values
  }
}
