import { normalizeStats } from './normalizeStats.js'

// `entry` is the index entry (or stats read earlier), `stats` is what the file
// system reports now.
export function compareStats(entry, stats, filemode = true, trustino = true) {
  // Comparison based on the description in Paragraph 4 of
  // https://www.kernel.org/pub/software/scm/git/docs/technical/racy-git.txt
  const e = normalizeStats(entry)
  const s = normalizeStats(stats)
  // Browser file systems (the File System Access API, for example) cannot see
  // the inode, owner or group, so they report all three as 0. They also report
  // the mtime as the ctime, and the mtime in whole milliseconds. For them,
  // compare only what they see, or every file native git staged looks changed.
  const blind = s.ino === 0 && s.uid === 0 && s.gid === 0
  const precision = blind ? 1000000 : 1
  const staleness =
    (filemode && e.mode !== s.mode) ||
    e.mtimeSeconds !== s.mtimeSeconds ||
    Math.floor(e.mtimeNanoseconds / precision) !==
      Math.floor(s.mtimeNanoseconds / precision) ||
    (!blind &&
      (e.ctimeSeconds !== s.ctimeSeconds ||
        e.ctimeNanoseconds !== s.ctimeNanoseconds ||
        e.uid !== s.uid ||
        e.gid !== s.gid ||
        (trustino && e.ino !== s.ino))) ||
    e.size !== s.size
  return staleness
}
