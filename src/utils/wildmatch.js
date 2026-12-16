// A port of `dowild` in git's wildmatch.c. It works on bytes, like git, and
// stops early instead of backtracking, so no pattern can make it slow.

const MATCH = 0
const NOMATCH = 1
const ABORT_ALL = -1
const ABORT_TO_STARSTAR = -2

// The ASCII character classes git uses (see ctype.c)
const isUpper = c => c >= 65 && c <= 90
const isLower = c => c >= 97 && c <= 122
const isDigit = c => c >= 48 && c <= 57
const isAlpha = c => isUpper(c) || isLower(c)
const isPrint = c => c >= 32 && c <= 126
// null for a name that is not a class
function inClass(name, c) {
  switch (name) {
    case 'alnum':
      return isAlpha(c) || isDigit(c)
    case 'alpha':
      return isAlpha(c)
    case 'blank':
      return c === 32 || c === 9
    case 'cntrl':
      return c < 32 || c === 127
    case 'digit':
      return isDigit(c)
    case 'graph':
      return isPrint(c) && c !== 32
    case 'lower':
      return isLower(c)
    case 'print':
      return isPrint(c)
    case 'punct':
      return isPrint(c) && c !== 32 && !isAlpha(c) && !isDigit(c)
    case 'space':
      return c === 32 || c === 9 || c === 10 || c === 13
    case 'upper':
      return isUpper(c)
    case 'xdigit':
      return isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102)
    default:
      return null
  }
}
// `*`, `?`, `[` and `\`
const isGlobSpecial = c => c === 42 || c === 63 || c === 91 || c === 92

function dowild(p, pi, t, ti, pathname, casefold) {
  const fold = c => (casefold && isUpper(c) ? c + 32 : c)
  const at = (buffer, i) => (i < buffer.length ? buffer[i] : 0)
  const pstart = pi
  for (; pi < p.length; ti++, pi++) {
    let pc = fold(p[pi])
    let tc = at(t, ti)
    if (tc === 0 && pc !== 42) return ABORT_ALL
    tc = fold(tc)
    if (pc === 92) {
      // `\` matches the next character literally
      pc = at(p, ++pi)
      if (tc !== pc) return NOMATCH
    } else if (pc === 63) {
      // `?` matches anything but a slash
      if (pathname && tc === 47) return NOMATCH
    } else if (pc === 42) {
      let matchSlash
      if (at(p, ++pi) === 42) {
        const prev = pi
        while (at(p, ++pi) === 42);
        if (!pathname) {
          matchSlash = true
        } else if (
          (prev - pstart < 2 || p[prev - 2] === 47) &&
          (pi === p.length ||
            p[pi] === 47 ||
            (p[pi] === 92 && at(p, pi + 1) === 47))
        ) {
          // `**/` can match no folder at all
          if (
            p[pi] === 47 &&
            dowild(p, pi + 1, t, ti, pathname, casefold) === MATCH
          ) {
            return MATCH
          }
          matchSlash = true
        } else {
          matchSlash = false
        }
      } else {
        matchSlash = !pathname
      }
      if (pi === p.length) {
        // A trailing `**` matches everything, a trailing `*` no slash
        if (!matchSlash && t.indexOf(47, ti) !== -1) return ABORT_TO_STARSTAR
        return MATCH
      } else if (!matchSlash && p[pi] === 47) {
        // `*/` matches up to the next slash, which the loop consumes
        const slash = t.indexOf(47, ti)
        if (slash === -1) return ABORT_ALL
        ti = slash
        continue
      }
      for (;;) {
        if (tc === 0) break
        // Skip ahead to the literal that follows the `*`
        if (!isGlobSpecial(p[pi])) {
          pc = fold(p[pi])
          for (; (tc = at(t, ti)) !== 0; ti++) {
            if (!matchSlash && tc === 47) break
            tc = fold(tc)
            if (tc === pc) break
          }
          if (tc !== pc) return matchSlash ? ABORT_ALL : ABORT_TO_STARSTAR
        }
        const matched = dowild(p, pi, t, ti, pathname, casefold)
        if (matched !== NOMATCH) {
          if (!matchSlash || matched !== ABORT_TO_STARSTAR) return matched
        } else if (!matchSlash && tc === 47) {
          return ABORT_TO_STARSTAR
        }
        tc = at(t, ++ti)
      }
      return ABORT_ALL
    } else if (pc === 91) {
      pc = at(p, ++pi)
      const negated = pc === 33 || pc === 94
      if (negated) pc = at(p, ++pi)
      let prev = 0
      let matched = false
      do {
        if (pc === 0) return ABORT_ALL
        if (pc === 92) {
          pc = at(p, ++pi)
          if (pc === 0) return ABORT_ALL
          if (tc === pc) matched = true
        } else if (pc === 45 && prev && at(p, pi + 1) && at(p, pi + 1) !== 93) {
          pc = at(p, ++pi)
          if (pc === 92) {
            pc = at(p, ++pi)
            if (pc === 0) return ABORT_ALL
          }
          if (tc <= pc && tc >= prev) matched = true
          else if (
            casefold &&
            isLower(tc) &&
            tc - 32 <= pc &&
            tc - 32 >= prev
          ) {
            matched = true
          }
          pc = 0
        } else if (pc === 91 && at(p, pi + 1) === 58) {
          const start = (pi += 2)
          while ((pc = at(p, pi)) && pc !== 93) pi++
          if (!pc) return ABORT_ALL
          if (pi - start - 1 < 0 || p[pi - 1] !== 58) {
            // No `:]`, so the `[` is a literal
            pi = start - 2
            pc = 91
            if (tc === pc) matched = true
          } else {
            const name = String.fromCharCode(...p.subarray(start, pi - 1))
            const found = inClass(name, tc)
            if (found === null) return ABORT_ALL
            if (found || (name === 'upper' && casefold && isLower(tc))) {
              matched = true
            }
            pc = 0
          }
        } else if (tc === pc) {
          matched = true
        }
        prev = pc
        pc = at(p, ++pi)
      } while (pc !== 93)
      if (matched === negated || (pathname && tc === 47)) return NOMATCH
    } else if (tc !== pc) {
      return NOMATCH
    }
  }
  return ti < t.length ? NOMATCH : MATCH
}

/**
 * Match a path against a pattern like git's `wildmatch()`.
 *
 * @param {Uint8Array} pattern - the pattern as UTF-8 bytes
 * @param {Uint8Array} text - the path as UTF-8 bytes
 * @param {boolean} pathname - `WM_PATHNAME`: `*`, `?` and `[...]` do not
 * match a slash, and `**` between slashes matches any number of folders
 * @param {boolean} casefold - `WM_CASEFOLD`: ASCII letters match either case
 * @returns {boolean}
 */
export function wildmatch(pattern, text, pathname, casefold) {
  return dowild(pattern, 0, text, 0, pathname, casefold) === MATCH
}
