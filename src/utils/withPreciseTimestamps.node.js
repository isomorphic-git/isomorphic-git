import fs from 'fs'

const NANOSECONDS_PER_SECOND = 1000000000n

export function withPreciseTimestamps(lstat, boundLstat) {
  // Custom adapters retain their existing stat API and precision.
  if (lstat !== fs.lstat && lstat !== fs.promises.lstat) return boundLstat

  return async filename => {
    const exact = await fs.promises.lstat(filename, { bigint: true })
    const stats = Object.create(fs.Stats.prototype)
    for (const [key, value] of Object.entries(exact)) {
      if (!key.endsWith('Ns')) stats[key] = Number(value)
    }
    for (const key of ['atime', 'mtime', 'ctime', 'birthtime']) {
      const timestamp = exact[`${key}Ns`]
      const remainder = timestamp % NANOSECONDS_PER_SECOND
      const nanoseconds =
        remainder < 0n ? remainder + NANOSECONDS_PER_SECOND : remainder
      const seconds = Number((timestamp - nanoseconds) / NANOSECONDS_PER_SECOND)
      stats[`${key}Ms`] = seconds * 1000 + Number(nanoseconds) / 1000000
      stats[key] = exact[key]
      if (key === 'mtime' || key === 'ctime') {
        stats[`${key}Seconds`] = seconds
        stats[`${key}Nanoseconds`] = Number(nanoseconds)
      }
    }
    return stats
  }
}
