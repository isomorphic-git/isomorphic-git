import { commit, readTree, resolveRef, writeTree } from 'isomorphic-git'

// Moves the notes into directories, named after the first characters of the
// object ids, like canonical git does when there are many notes.
export async function fanOutNotes({
  fs,
  gitdir,
  ref = 'refs/notes/commits',
  depth = 1,
}) {
  const parent = await resolveRef({ fs, gitdir, ref })
  const { tree } = await readTree({ fs, gitdir, oid: parent })
  const fannedOutTree = []
  for (let entry of tree) {
    const oid = entry.path
    entry = { ...entry, path: oid.slice(2 * depth) }
    for (let i = depth - 1; i >= 0; i--) {
      entry = {
        mode: '040000',
        path: oid.slice(2 * i, 2 * i + 2),
        oid: await writeTree({ fs, gitdir, tree: [entry] }),
        type: 'tree',
      }
    }
    fannedOutTree.push(entry)
  }
  return commit({
    fs,
    gitdir,
    ref,
    message: 'Fan out the notes',
    tree: await writeTree({ fs, gitdir, tree: fannedOutTree }),
    parent: [parent],
    author: {
      name: 'William Hilton',
      email: 'wmhilton@gmail.com',
      timestamp: 1578937310,
      timezoneOffset: 300,
    },
  })
}
