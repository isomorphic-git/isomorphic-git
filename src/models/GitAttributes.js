import { join } from '../utils/join.js'
import { compileGlob, matchGlob } from '../utils/matchGlob.js'

// An attribute name is made of `-`, `.`, `_`, letters and digits, does not
// start with `-`, and `builtin_` is reserved
function isValidName(name) {
  return (
    /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/.test(name) && !name.startsWith('builtin_')
  )
}

// Read a pattern in double quotes, with C-style escapes. The line and the
// pattern hold one character per byte. Returns the pattern and the rest of
// the line, or null if it is malformed.
function unquote(line) {
  const escapes = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11 }
  let pattern = ''
  for (let i = 1; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      // Like git, the pattern ends at a NUL byte
      return [pattern.split('\0')[0], line.slice(i + 1)]
    }
    if (c !== '\\') {
      pattern += c
      continue
    }
    const e = line[++i]
    if (e === '\\' || e === '"') pattern += e
    else if (escapes[e]) pattern += String.fromCharCode(escapes[e])
    else if (/^[0-3][0-7]{2}$/.test(line.slice(i, i + 3))) {
      pattern += String.fromCharCode(parseInt(line.slice(i, i + 3), 8))
      i += 2
    } else return null
  }
  return null
}

/**
 * Parse an attributes file, following gitattributes(5).
 *
 * @param {string} text - the file, one character per byte
 * @param {boolean} macroOk - whether the file may define macros with `[attr]`
 */
function parse(text, macroOk) {
  const rules = []
  const macros = []
  // Like git, skip a UTF-8 BOM
  if (text.startsWith('\xef\xbb\xbf')) text = text.slice(3)
  const lines = text.split('\n')
  for (let [i, line] of lines.entries()) {
    // Like git: drop the CR of a CRLF line ending, end the line at a NUL
    // byte, and ignore a line of 2048 bytes or more
    if (i < lines.length - 1 && line.endsWith('\r')) line = line.slice(0, -1)
    line = line.split('\0')[0]
    if (line.length >= 2048) continue
    line = line.replace(/^[ \t\r]+/, '')
    if (line === '' || line[0] === '#') continue
    const [pattern, rest] =
      (line[0] === '"' && unquote(line)) ||
      line.match(/^([^ \t\r]*)([\s\S]*)$/).slice(1)
    // `name`, `-name`, `!name` (unspecified) and `name=value`
    const attrs = rest
      .split(/[ \t\r]+/)
      .filter(Boolean)
      .map(state => {
        const [, sign, name, value] = state.match(
          /^([-!]?)([^=]*)(?:=([\s\S]*))?$/
        )
        if (sign) return [name, sign === '-' ? false : null]
        // A value is text, so decode its bytes as UTF-8
        return [
          name,
          value === undefined || Buffer.from(value, 'latin1').toString(),
        ]
      })
    // git drops a line with an invalid attribute name
    if (!attrs.every(([name]) => isValidName(name))) continue
    if (pattern.startsWith('[attr]') && pattern.length > 6) {
      // Only the root .gitattributes and info/attributes can define macros
      const name = pattern
        .slice(6)
        .replace(/^[ \t\r]+/, '')
        .split(/[ \t\r]/)[0]
      if (macroOk && isValidName(name)) macros.push([name, attrs])
      continue
    }
    // A negative pattern is ignored, and one ending in a slash only matches
    // folders, which have no line endings
    if (pattern[0] === '!' || pattern.endsWith('/')) continue
    // A pattern without a slash matches the file name at any depth; one with
    // a slash matches the path from the folder of the attributes file.
    const basename = !pattern.includes('/')
    const bytes = Buffer.from(
      pattern[0] === '/' ? pattern.slice(1) : pattern,
      'latin1'
    )
    const glob = compileGlob(bytes)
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
 * Read `core.ignorecase` for `GitAttributes.get`. An invalid value counts as
 * false, as an invalid `core.autocrlf` does, so it cannot make `add` or
 * `status` fail on some files only.
 *
 * @param {import('./GitConfig.js').GitConfig} config
 * @returns {Promise<boolean>}
 */
export async function ignorecase(config) {
  return (await config.get('core.ignorecase').catch(() => false)) === true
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
      const read = async () => {
        // Like git, read as empty a file that is missing, that cannot be read
        // (no permission, ...) or of 100 MB or more, and a .gitattributes that
        // is a symbolic link; check before reading, which could block on a
        // link to a FIFO or take long on a big file. info/attributes can be a
        // link, so `_stat` gives the size of the file it points to.
        const tooBig = size => size >= 100 * 1024 * 1024
        const stat = await (
          noFollow ? fs.lstat(filepath) : fs._stat(filepath)
        ).catch(() => null)
        if (!stat || tooBig(stat.size)) return ''
        if (noFollow && stat.isSymbolicLink && stat.isSymbolicLink()) return ''
        const buffer = await fs.read(filepath).catch(() => null)
        // BrowserFS can report a size of -1
        if (!buffer || tooBig(buffer.length)) return ''
        return buffer.toString('latin1')
      }
      this.files.set(
        filepath,
        read().then(text => ({ base, ...parse(text, macroOk) }))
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
