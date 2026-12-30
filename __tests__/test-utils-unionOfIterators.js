/* eslint-env node, browser, jasmine */
import { comparePath, unionOfIterators } from 'isomorphic-git/internal-apis'

const union = lists => [
  ...unionOfIterators(lists.map(list => list[Symbol.iterator]())),
]

describe('utils/unionOfIterators', () => {
  it('gives each name once, in the order of the lists', () => {
    // In the order of git. The `<` operator puts the last two, which are above
    // U+FFFF, before U+FF08.
    const names = ['a', '\uff08', '\u{1f600}', '\u{20bb7}']
    // Every way to spread the names over three lists
    for (let mix = 0; mix < 8 ** names.length; mix++) {
      const has = (list, name) => (mix >> (3 * names.indexOf(name) + list)) & 1
      const lists = [0, 1, 2].map(list => names.filter(name => has(list, name)))
      const expected = names
        .filter(name => lists.some(list => list.includes(name)))
        .map(name => lists.map(list => (list.includes(name) ? name : null)))
      expect(union(lists)).toEqual(expected)
    }
  })

  it('gives each name once when two names have the same UTF-8 bytes', () => {
    // The UTF-8 encoding writes a lone surrogate as U+FFFD
    const sorted = names =>
      names.sort((a, b) => comparePath({ path: a }, { path: b }))
    const lists = [
      ['\ufffd'],
      sorted(['\ud800', '\ufffd']),
      sorted(['\ufffd', '\ud800']),
    ]
    expect(union(lists)).toEqual([
      [null, '\ud800', '\ud800'],
      ['\ufffd', '\ufffd', '\ufffd'],
    ])
  })
})
