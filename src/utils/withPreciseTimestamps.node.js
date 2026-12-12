import fs from 'fs'

const NANOSECONDS_PER_SECOND = 1000000000n
const STATS_HAS_DATE_GETTERS = 'mtime' in fs.Stats.prototype

export function withPreciseTimestamps(lstat, boundLstat) {
  // Custom adapters retain their existing stat API and precision.
  if (lstat !== fs.lstat && lstat !== fs.promises.lstat) return boundLstat

  return async filename => {
    const exact = await fs.promises.lstat(filename, { bigint: true })
    const stats = Object.create(fs.Stats.prototype)
    for (const [key, value] of Object.entries(exact)) {
      if (
        typeof value === 'bigint' &&
        !key.endsWith('Ns') &&
        !key.endsWith('Ms')
      ) {
        stats[key] = Number(value)
      }
    }
    for (const key of ['atime', 'mtime', 'ctime', 'birthtime']) {
      const timestamp = exact[`${key}Ns`]
      const remainder = timestamp % NANOSECONDS_PER_SECOND
      const nanoseconds =
        remainder < 0n ? remainder + NANOSECONDS_PER_SECOND : remainder
      const seconds = Number((timestamp - nanoseconds) / NANOSECONDS_PER_SECOND)
      const milliseconds = seconds * 1000 + Number(nanoseconds) / 1000000
      stats[`${key}Ms`] = milliseconds
      if (!STATS_HAS_DATE_GETTERS)
        stats[key] = new Date(Math.round(milliseconds))
      if (key === 'mtime' || key === 'ctime') {
        stats[`${key}Seconds`] = seconds
        stats[`${key}Nanoseconds`] = Number(nanoseconds)
      }
    }
    return stats
  }
}
