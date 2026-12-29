// Turns the output of `git blame --porcelain` into the entries `git.blame` returns.

function timezoneOffset(tz) {
  const minutes = Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3))
  return tz.startsWith('-') ? minutes : 0 - minutes
}

export function parseBlamePorcelain(output) {
  const commits = {}
  const entries = []
  let oid, originalLine
  for (const line of output.split('\n').slice(0, -1)) {
    if (line.startsWith('\t')) {
      entries.push({ text: line.slice(1), oid, originalLine, ...commits[oid] })
      continue
    }
    const [key, value] = line.split(/ (.*)/)
    if (/^[0-9a-f]{40}$/.test(key)) {
      oid = key
      originalLine = parseInt(value)
      commits[oid] = commits[oid] || { author: {}, committer: {} }
      continue
    }
    const [who, field] = key.split('-')
    const person = commits[oid][who]
    if (!person) continue
    if (!field) person.name = value
    if (field === 'mail') person.email = value.slice(1, -1)
    if (field === 'time') person.timestamp = Number(value)
    if (field === 'tz') person.timezoneOffset = timezoneOffset(value)
  }
  return entries
}
