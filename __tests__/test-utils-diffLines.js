/* eslint-env node, browser, jasmine */
import { diffLines } from '../src/utils/diffLines.js'

describe('utils/diffLines', () => {
  it('tells kept lines from new ones', () => {
    // 'c' is removed, 'x' is added, 'e' is changed
    const kept = diffLines([...'abcde'], [...'axbdE'])
    expect([...kept]).toEqual([0, -1, 1, 3, -1])
  })
  it('nothing in common', () => {
    expect([...diffLines([...'abc'], [...'xy'])]).toEqual([-1, -1])
    expect([...diffLines([], [...'xy'])]).toEqual([-1, -1])
    expect([...diffLines([...'abc'], [])]).toEqual([])
  })
  it('takes the lower of two equal lines as the new one', () => {
    expect([...diffLines([...'abc'], [...'abbc'])]).toEqual([0, 1, -1, 2])
    expect([...diffLines([...'abbc'], [...'abc'])]).toEqual([0, 1, 3])
  })
  it('picks the same lines as git diff when there is a choice', () => {
    // `git diff --no-index` of two files with these lines, one per line
    const kept = diffLines([...'aab'], [...'babbaa'])
    expect([...kept]).toEqual([-1, 0, 2, -1, -1, -1])
  })
  it('keeps as many lines as possible', () => {
    const kept = diffLines([...'daafaefdbcbf'], [...'aafcbfeebbcefffacae'])
    expect(kept.filter(i => i !== -1).length).toBe(7)
  })
  it('stays correct past the search limit', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `line ${i}`)
    // the two halves swapped: one of them can be kept, 1500 edits away
    const b = [...a.slice(1500), ...a.slice(0, 1500)]
    const kept = [...diffLines(a, b)].filter(i => i !== -1)
    expect(kept.length).toBe(1500)
    expect(kept.every((i, n) => n === 0 || i === kept[n - 1] + 1)).toBe(true)
  })
})
