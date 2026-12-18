import { normalizeMode } from './normalizeMode.js'

const MAX_UINT32 = 2 ** 32

// Wrap a value into the unsigned 32-bit range, the way git stores index
// timestamps. A plain `% MAX_UINT32` keeps the sign, so a negative value
// (e.g. an mtime before 1970) would stay negative and later fail
// `writeUInt32BE` with a RangeError; wrapping matches git, which stores
// the same mtime as `value + 2 ** 32`.
function toUint32(value) {
  return ((value % MAX_UINT32) + MAX_UINT32) % MAX_UINT32
}

function SecondsNanoseconds(
  givenSeconds,
  givenNanoseconds,
  milliseconds,
  date
) {
  if (givenSeconds !== undefined && givenNanoseconds !== undefined) {
    return [givenSeconds, givenNanoseconds]
  }
  if (milliseconds === undefined) {
    milliseconds = date.valueOf()
  }
  const seconds = Math.floor(milliseconds / 1000)
  // Match the integer precision used when these timestamps are written to the index.
  const nanoseconds = Math.floor((milliseconds - seconds * 1000) * 1000000)
  return [seconds, nanoseconds]
}

export function normalizeStats(e) {
  const [ctimeSeconds, ctimeNanoseconds] = SecondsNanoseconds(
    e.ctimeSeconds,
    e.ctimeNanoseconds,
    e.ctimeMs,
    e.ctime
  )
  const [mtimeSeconds, mtimeNanoseconds] = SecondsNanoseconds(
    e.mtimeSeconds,
    e.mtimeNanoseconds,
    e.mtimeMs,
    e.mtime
  )

  return {
    ctimeSeconds: toUint32(ctimeSeconds),
    ctimeNanoseconds: toUint32(ctimeNanoseconds),
    mtimeSeconds: toUint32(mtimeSeconds),
    mtimeNanoseconds: toUint32(mtimeNanoseconds),
    dev: toUint32(e.dev),
    ino: toUint32(e.ino),
    mode: normalizeMode(e.mode % MAX_UINT32),
    uid: toUint32(e.uid),
    gid: toUint32(e.gid),
    // size of -1 happens over a BrowserFS HTTP Backend that doesn't serve Content-Length headers
    // (like the Karma webserver) because BrowserFS HTTP Backend uses HTTP HEAD requests to do fs.stat
    size: e.size > -1 ? toUint32(e.size) : 0,
  }
}
