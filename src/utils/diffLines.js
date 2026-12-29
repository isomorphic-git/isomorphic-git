// A line diff by the linear space algorithm of Eugene W. Myers,
// Algorithmica 1 (1986), pages 251-266. https://doi.org/10.1007/BF01840446

// How long to look for the shortest way through one stretch of changes. Past
// this the stretch is cut in two where the search got furthest, which is fast
// and still correct but may keep fewer lines than possible.
const MAX_EDITS = 1024

// The middle snake of the paper: searches from both corners of the box until
// the two paths meet, and returns a point that a shortest edit script goes
// through. `forward` and `backward` hold, per diagonal, how far each search has
// come. The backward search counts from the far corner. The diagonals are
// always tried in the same order, so the same input gives the same result.
function findMiddle(x, x0, x1, y, y0, y1, forward, backward, zero) {
  const n = x1 - x0
  const m = y1 - y0
  const delta = n - m
  const odd = delta & 1
  let lastLo = 0
  let lastHi = -1
  // the point inside the box that the forward search has got furthest to
  let reach = 0
  let reachI = 0
  for (let d = 0; d <= MAX_EDITS; d++) {
    // Only the diagonals -m to n cross the box.
    const lo = d <= m ? -d : -m + ((d - m) & 1)
    const hi = d <= n ? d : n - ((d - n) & 1)
    for (let k = hi; k >= lo; k -= 2) {
      const fromLeft = k > -d && k > -m ? forward[zero + k - 1] + 1 : 0
      const fromAbove = k < d && k < n ? forward[zero + k + 1] : 0
      let i = Math.max(fromLeft, fromAbove)
      let j = i - k
      while (i < n && j < m && x[x0 + i] === y[y0 + j]) {
        i++
        j++
      }
      forward[zero + k] = i
      const other = delta - k
      if (
        odd &&
        other >= lastLo &&
        other <= lastHi &&
        i + backward[zero + other] >= n
      ) {
        return [x0 + i, y0 + j]
      }
      if (i <= n && j <= m && i + j > reach) {
        reach = i + j
        reachI = i
      }
    }
    for (let k = lo; k <= hi; k += 2) {
      const fromRight = k > -d && k > -m ? backward[zero + k - 1] + 1 : 0
      const fromBelow = k < d && k < n ? backward[zero + k + 1] : 0
      let i = Math.max(fromRight, fromBelow)
      let j = i - k
      while (i < n && j < m && x[x1 - 1 - i] === y[y1 - 1 - j]) {
        i++
        j++
      }
      backward[zero + k] = i
      const other = delta - k
      if (
        !odd &&
        other >= lo &&
        other <= hi &&
        i + forward[zero + other] >= n
      ) {
        return [x1 - i, y1 - j]
      }
    }
    lastLo = lo
    lastHi = hi
  }
  return [x0 + reachI, y0 + reach - reachI]
}

// A run of unpaired lines that is followed by a line equal to its first one
// could just as well start one line later. Like other diff tools, settle on
// the lowest place it can go.
function slideDown(lines, pairs) {
  let start = 0
  while (start < lines.length) {
    let end = start
    while (end < lines.length && pairs[end] === -1) end++
    while (end > start && end < lines.length && lines[start] === lines[end]) {
      pairs[start++] = pairs[end]
      pairs[end++] = -1
      while (end < lines.length && pairs[end] === -1) end++
    }
    start = end + 1
  }
}

/**
 * Find the lines that two versions of a file have in common.
 *
 * @param {string[]} a - the lines of the old version
 * @param {string[]} b - the lines of the new version
 * @returns {Int32Array} for each line of `b`, the index of the line of `a` it was kept from, or -1 if the line is new
 */
export function diffLines(a, b) {
  // Compare numbers instead of strings, and leave out the lines that are
  // only on one side: they cannot be part of what the versions share.
  const ids = new Map()
  for (const line of a) if (!ids.has(line)) ids.set(line, ids.size)
  const inB = new Uint8Array(ids.size)
  const y = []
  const yIndex = []
  b.forEach((line, j) => {
    const id = ids.get(line)
    if (id === undefined) return
    inB[id] = 1
    y.push(id)
    yIndex.push(j)
  })
  const x = []
  const xIndex = []
  a.forEach((line, i) => {
    const id = ids.get(line)
    if (!inB[id]) return
    x.push(id)
    xIndex.push(i)
  })

  const into = new Int32Array(a.length).fill(-1)
  const forward = new Int32Array(x.length + y.length + 3)
  const backward = new Int32Array(forward.length)
  const zero = y.length + 1
  const boxes = [[0, x.length, 0, y.length]]
  let box
  while ((box = boxes.pop())) {
    let [x0, x1, y0, y1] = box
    while (x0 < x1 && y0 < y1 && x[x0] === y[y0]) {
      into[xIndex[x0++]] = yIndex[y0++]
    }
    while (x0 < x1 && y0 < y1 && x[x1 - 1] === y[y1 - 1]) {
      into[xIndex[--x1]] = yIndex[--y1]
    }
    if (x0 === x1 || y0 === y1) continue
    const middle = findMiddle(x, x0, x1, y, y0, y1, forward, backward, zero)
    boxes.push([x0, middle[0], y0, middle[1]], [middle[0], x1, middle[1], y1])
  }

  slideDown(a, into)
  const kept = new Int32Array(b.length).fill(-1)
  into.forEach((j, i) => {
    if (j !== -1) kept[j] = i
  })
  slideDown(b, kept)
  return kept
}
