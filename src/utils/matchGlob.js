// Pattern matching for .gitattributes, with the rules of gitignore(5) and
// glob(7). It works on UTF-8 bytes, as git does, so `?` matches one byte and
// only ASCII letters fold with `ignorecase`.
//
// A pattern is split into segments at each `/`. `*`, `?` and `[...]` match
// inside one segment of the path; a segment made only of stars (`**`) matches
// any number of path segments. Both levels use the usual two-pointer wildcard
// match, which keeps one place to come back to, so no pattern can take
// exponential time.

const STAR = -1
const ANY = -2
const STARSTAR = -3
// A path segment of any name: a trailing `/**` needs one at least
const ONE = -4

const isUpper = c => c >= 65 && c <= 90
const isLower = c => c >= 97 && c <= 122
const isDigit = c => c >= 48 && c <= 57
const isAlpha = c => isUpper(c) || isLower(c)
const isGraph = c => c > 32 && c < 127

// The POSIX classes git knows, on ASCII bytes
const CLASSES = {
  __proto__: null,
  alnum: c => isAlpha(c) || isDigit(c),
  alpha: isAlpha,
  blank: c => c === 32 || c === 9,
  cntrl: c => c < 32 || c === 127,
  digit: isDigit,
  graph: isGraph,
  lower: isLower,
  print: c => c === 32 || isGraph(c),
  punct: c => isGraph(c) && !isAlpha(c) && !isDigit(c),
  space: c => c === 32 || c === 9 || c === 10 || c === 13,
  upper: isUpper,
  xdigit: c => isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102),
}

/**
 * Read a bracket expression that starts after its `[`. Returns the token and
 * the index after the closing `]`, or null if the expression is not valid.
 */
function parseBracket(p, i) {
  const negated = p[i] === 33 || p[i] === 94 // `!` or `^`
  if (negated) i++
  const items = []
  let prev = -1 // the last single byte, which can start a range
  // The first byte is part of the set even if it is a `]`
  for (let first = true; first || p[i] !== 93; first = false) {
    if (i >= p.length) return null
    let c = p[i++]
    if (c === 92) {
      // `\` makes the next byte a literal
      if (i >= p.length) return null
      c = p[i++]
    } else if (c === 45 && prev !== -1 && i < p.length && p[i] !== 93) {
      // `a-z` is a range. A backwards range matches nothing.
      let end = p[i++]
      if (end === 92) {
        if (i >= p.length) return null
        end = p[i++]
      }
      items.push({ from: prev, to: end })
      prev = -1
      continue
    } else if (c === 91 && p[i] === 58) {
      // `[:name:]` is a class, if a `:]` comes before the next `]`
      const close = p.indexOf(93, i + 1)
      if (close === -1) return null
      if (close - 1 > i && p[close - 1] === 58) {
        const name = String.fromCharCode(...p.subarray(i + 1, close - 1))
        if (!CLASSES[name]) return null
        items.push({ name })
        i = close + 1
        prev = -1
        continue
      }
    }
    items.push({ from: c, to: c, literal: true })
    prev = c
  }
  return [{ negated, items }, i + 1]
}

/**
 * Split a pattern into segments of tokens. A token is a byte, an escaped
 * byte `{ byte }`, STAR, ANY, a bracket `{ negated, items }`, or STARSTAR for
 * a whole segment of stars.
 *
 * @param {Uint8Array} p
 * @returns {Array<Array<any>>|null} null for a pattern that matches nothing
 */
export function compileGlob(p) {
  const segments = [[]]
  // Segments that end with an escaped slash, `\/`
  const escaped = new Set()
  for (let i = 0; i < p.length; ) {
    const c = p[i++]
    let token = c
    if (c === 92) {
      if (i >= p.length) return null
      token = { byte: p[i++] }
      if (token.byte === 47) {
        escaped.add(segments.length - 1)
        token = 47
      }
    } else if (c === 42) {
      token = STAR
    } else if (c === 63) {
      token = ANY
    } else if (c === 91) {
      const bracket = parseBracket(p, i)
      if (!bracket) return null
      ;[token, i] = bracket
    }
    if (token === 47) segments.push([])
    else segments[segments.length - 1].push(token)
  }
  const compiled = []
  segments.forEach((tokens, i) => {
    if (tokens.length < 2 || !tokens.every(t => t === STAR)) {
      compiled.push(tokens)
    } else if (escaped.has(i) || i === segments.length - 1) {
      // A trailing `/**`, or `**\/`, needs one folder at least
      compiled.push(ONE, STARSTAR)
    } else {
      compiled.push(STARSTAR)
    }
  })
  return compiled
}

function matchToken(token, c, ignorecase) {
  const folded = ignorecase && isUpper(c) ? c + 32 : c
  if (typeof token === 'number') {
    return (
      token === ANY ||
      folded === (ignorecase && isUpper(token) ? token + 32 : token)
    )
  }
  // Like git, an escaped letter and a letter in a bracket do not fold
  if (token.byte !== undefined) return folded === token.byte
  const upper = ignorecase && isLower(folded) ? folded - 32 : folded
  const found = token.items.some(item =>
    item.name
      ? CLASSES[item.name](folded) ||
        (item.name === 'upper' && upper !== folded)
      : (folded >= item.from && folded <= item.to) ||
        (!item.literal && upper >= item.from && upper <= item.to)
  )
  return found !== token.negated
}

// The two-pointer wildcard match: `isStar` tokens match any run of items,
// every other token exactly one item
function match(tokens, items, isStar, matchOne) {
  let t = 0
  let i = 0
  let starT = -1
  let starI = 0
  while (i < items.length) {
    if (t < tokens.length && isStar(tokens[t])) {
      starT = t++
      starI = i
    } else if (t < tokens.length && matchOne(tokens[t], items[i])) {
      t++
      i++
    } else if (starT !== -1) {
      t = starT + 1
      i = ++starI
    } else {
      return false
    }
  }
  while (t < tokens.length && isStar(tokens[t])) t++
  return t === tokens.length
}

/**
 * Tell whether a path matches a pattern compiled with `compileGlob`.
 *
 * @param {Array<Array<any>>} segments - the compiled pattern
 * @param {Uint8Array} path - the path as UTF-8 bytes
 * @param {boolean} ignorecase - whether ASCII letters match either case
 * @returns {boolean}
 */
export function matchGlob(segments, path, ignorecase) {
  const parts = []
  for (let start = 0; start <= path.length; ) {
    let end = path.indexOf(47, start)
    if (end === -1) end = path.length
    parts.push(path.subarray(start, end))
    start = end + 1
  }
  return match(
    segments,
    parts,
    s => s === STARSTAR,
    (tokens, part) =>
      tokens === ONE ||
      match(
        tokens,
        part,
        t => t === STAR,
        (token, c) => matchToken(token, c, ignorecase)
      )
  )
}
