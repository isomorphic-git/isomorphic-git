/* eslint-env node, browser, jasmine */
import { wildmatch } from 'isomorphic-git/internal-apis'

const match = (pattern, text, pathname, casefold) =>
  wildmatch(Buffer.from(pattern), Buffer.from(text), pathname, casefold)

describe('utils/wildmatch', () => {
  it('matches like git', () => {
    // Taken from t3070-wildmatch.sh in git: text, pattern, and the results
    // with WM_PATHNAME, WM_PATHNAME and WM_CASEFOLD, no flag, WM_CASEFOLD
    const cases = [
      ['foo', 'foo', '1111'],
      ['foo', '???', '1111'],
      ['foo', 'f*', '1111'],
      ['foobar', '*ob*a*r*', '1111'],
      ['foobar', 'foo\\*bar', '0000'],
      ['ten', '[ten]', '0000'],
      ['ten', 't[a-g]n', '1111'],
      ['ton', 't[^a-g]n', '1111'],
      ['a]b', 'a[]-]b', '1111'],
      [']', ']', '1111'],
      ['foobazbar', 'foo**bar', '1111'],
      ['foo/b/a/z/bar', 'foo/**/bar', '1111'],
      ['foo/bar', 'foo/**/**/bar', '1100'],
      ['foo/bar', 'foo[^a-z]bar', '0011'],
      ['foo', '**/foo', '1100'],
      ['bar/baz/foo', '*/foo', '0011'],
      ['deep/foo/bar/baz/', '**/bar/*', '0011'],
      ['deep/foo/bar/', '**/bar/**', '1111'],
      ['deep/foo/bar/baz/x', '*/bar/**', '0011'],
      ['acrt', 'a[c-c]rt', '1111'],
      ['', '\\', '0000'],
      ['foo', 'foo', '1111'],
      ['[ab]', '\\[ab]', '1111'],
      ['[ab]', '[[::]ab]', '0000'],
      ['?a?b', '\\??\\?b', '1111'],
      ['a1B', '[[:alpha:]][[:digit:]][[:upper:]]', '1111'],
      ['1', '[[:digit:][:upper:][:space:]]', '1111'],
      ['.', '[[:digit:][:upper:][:space:]]', '0000'],
      ['f', '[[:xdigit:]]', '1111'],
      [
        '.',
        '[^[:alnum:][:alpha:][:blank:][:cntrl:][:digit:][:lower:][:space:][:upper:][:xdigit:]]',
        '1111',
      ],
      ['y', '[a-c[:digit:]x-z]', '1111'],
      ['[', '[\\\\-^]', '0000'],
      ['\\]', '[\\]]', '0000'],
      ['ab', '[!', '0000'],
      ['-', '[a-', '0000'],
      ['5', '[--A]', '1111'],
      ['-', '[ --]', '1111'],
      ['-', '[------]', '1111'],
      ['a', '[!------]', '1111'],
      ['^', '[!]-a]', '0000'],
      ['-b]', '[a-]b]', '1111'],
      ['\\', '[!\\\\]', '0000'],
      ['aabcaa', '*ba*', '0000'],
      ['\\', '[\\\\,]', '1111'],
      ['-.]', '[,-.]', '0000'],
      ['4', '[\\1-\\3]', '0000'],
      [']', '[[-\\]]', '1111'],
      [
        '-adobe-courier-bold-o-normal--12-120-75-75-X-70-iso8859-1',
        '-*-*-*-*-*-*-12-*-*-*-m-*-*-*',
        '0000',
      ],
      [
        'XXX/adobe/courier/bold/o/normal//12/120/75/75/X/70/iso8859/1',
        'XXX/*/*/*/*/*/*/12/*/*/*/m/*/*/*',
        '0000',
      ],
      ['foo', '*/*/*', '0000'],
      ['foo/bb/aa/rr', '*/*/*', '0011'],
      ['ab/cXd/efXg/hi', '*X*i', '0011'],
      ['foo', 'fo', '0000'],
      ['foo/bba/arr', 'foo/*', '0011'],
      ['foo/bba/arr', 'foo/*arr', '0011'],
      ['foo/bba/arr', 'foo/**z', '0000'],
      ['foo/bar', 'foo[^a-z]bar', '0011'],
      ['A', '[A-Z]', '1111'],
      ['a', '[[:upper:]]', '0101'],
      ['a', '[[:lower:]]', '1111'],
      ['A', '[B-a]', '0101'],
      ['Z', '[Z-y]', '1111'],
    ]
    for (const [text, pattern, expected] of cases) {
      const got = [
        [true, false],
        [true, true],
        [false, false],
        [false, true],
      ]
        .map(([pathname, casefold]) =>
          match(pattern, text, pathname, casefold) ? '1' : '0'
        )
        .join('')
      expect([text, pattern, got]).toEqual([text, pattern, expected])
    }
  })

  it('works on bytes and folds ASCII letters only, like git', () => {
    expect(match('caf?', 'café', true, false)).toBe(false)
    expect(match('caf??', 'café', true, false)).toBe(true)
    expect(match('É', 'é', true, true)).toBe(false)
  })

  it('does not backtrack without end', () => {
    const pattern = '*a'.repeat(30) + 'b'
    expect(match(pattern, 'a'.repeat(100), true, false)).toBe(false)
    expect(match(pattern, 'a'.repeat(100), false, false)).toBe(false)
  })
})
