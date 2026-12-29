import { commit, readTree, resolveRef, writeTree } from 'isomorphic-git'

export async function commitNotesTree({
  fs,
  gitdir,
  ref = 'refs/notes/commits',
  tree,
}) {
  return commit({
    fs,
    gitdir,
    ref,
    message: 'Change the notes',
    tree: await writeTree({ fs, gitdir, tree }),
    author: {
      name: 'William Hilton',
      email: 'wmhilton@gmail.com',
      timestamp: 1578937310,
      timezoneOffset: 300,
    },
  })
}

// Moves the notes into directories, named after the first characters of the
// object ids, like canonical git does when there are many notes.
export async function fanOutNotes({
  fs,
  gitdir,
  ref = 'refs/notes/commits',
  depth = 1,
}) {
  const oid = await resolveRef({ fs, gitdir, ref })
  const { tree } = await readTree({ fs, gitdir, oid })
  const fannedOutTree = []
  for (let entry of tree) {
    const target = entry.path
    entry = { ...entry, path: target.slice(2 * depth) }
    for (let i = depth - 1; i >= 0; i--) {
      entry = {
        mode: '040000',
        path: target.slice(2 * i, 2 * i + 2),
        oid: await writeTree({ fs, gitdir, tree: [entry] }),
        type: 'tree',
      }
    }
    fannedOutTree.push(entry)
  }
  return commitNotesTree({ fs, gitdir, ref, tree: fannedOutTree })
}
