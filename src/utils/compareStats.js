import { normalizeStats } from './normalizeStats.js'

// `entry` is the index entry (or stats read earlier), `stats` is what the file
// system reports now. `lenient` is only for callers that do not write the
// working tree (status): see below.
export function compareStats(
  entry,
  stats,
  filemode = true,
  trustino = true,
  lenient = false
) {
  // Comparison based on the description in Paragraph 4 of
  // https://www.kernel.org/pub/software/scm/git/docs/technical/racy-git.txt
  const e = normalizeStats(entry)
  const s = normalizeStats(stats)
  // Browser file systems (the File System Access API, for example) cannot see
  // the inode, owner or group, so they report all three as 0. Most also
  // report no ctime (0 or the mtime) and the mtime in whole milliseconds. When
  // native git staged the file, every file would look changed, so `lenient`
  // compares only what the file system sees. A ctime or sub-millisecond mtime
  // it does report is compared. An entry the same kind of file system staged
  // is compared in full. A same-size edit within the staged millisecond is
  // missed, so callers that write the working tree (checkout) are not lenient.
  const wholeMs = s.mtimeNanoseconds % 1000000 === 0
  const stagedByNativeGit =
    // macOS and Linux record the inode, owner and group
    e.ino !== 0 ||
    e.uid !== 0 ||
    e.gid !== 0 ||
    // Git for Windows records none, but a sub-millisecond mtime and a
    // separate ctime (the creation time)
    (wholeMs &&
      e.mtimeNanoseconds % 1000000 !== 0 &&
      (e.ctimeSeconds !== 0 || e.ctimeNanoseconds !== 0) &&
      (e.ctimeSeconds !== e.mtimeSeconds ||
        e.ctimeNanoseconds !== e.mtimeNanoseconds))
  const blind =
    lenient && s.ino === 0 && s.uid === 0 && s.gid === 0 && stagedByNativeGit
  const noCtime =
    blind &&
    ((s.ctimeSeconds === 0 && s.ctimeNanoseconds === 0) ||
      (s.ctimeSeconds === s.mtimeSeconds &&
        s.ctimeNanoseconds === s.mtimeNanoseconds))
  const precision = blind && wholeMs ? 1000000 : 1
  const staleness =
    (filemode && e.mode !== s.mode) ||
    e.mtimeSeconds !== s.mtimeSeconds ||
    Math.floor(e.mtimeNanoseconds / precision) !==
      Math.floor(s.mtimeNanoseconds / precision) ||
    (!noCtime &&
      (e.ctimeSeconds !== s.ctimeSeconds ||
        e.ctimeNanoseconds !== s.ctimeNanoseconds)) ||
    (!blind &&
      (e.uid !== s.uid || e.gid !== s.gid || (trustino && e.ino !== s.ino))) ||
    e.size !== s.size
  return staleness
}
