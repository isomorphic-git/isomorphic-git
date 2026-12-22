import { BaseError } from './BaseError.js'

const messages = {
  modified: filepath =>
    `Could not merge index: Entry for '${filepath}' is not up to date: it has changes a reset would lose. Save them elsewhere or discard them first.`,
  case: filepath =>
    `Could not merge index: '${filepath}' is on disk the same file as a path being reset, whose name differs only in case.`,
  untracked: filepath =>
    `Could not merge index: untracked file '${filepath}' is in the way and would be lost. Move or delete it first.`,
  nested: filepath =>
    `Could not merge index: '${filepath}' is, or is inside, another repository (a checked-out submodule, a folder that holds a .git, or a folder with the files of a git folder), which is left alone.`,
  autostash: () =>
    `Could not abort the merge: it was started with --autostash, and the stash in MERGE_AUTOSTASH cannot be applied here. Use git merge --abort.`,
}

export class IndexResetError extends BaseError {
  /**
   * @param {string} filepath
   * @param {'modified'|'untracked'|'nested'|'autostash'|'case'} [reason='modified'] - why the index cannot be reset: local changes to `filepath`, an untracked file in the way, a path inside another repository, a merge started with --autostash, or a kept file that is on disk the same file as a path being reset
   */
  constructor(filepath, reason = 'modified') {
    super(messages[reason](filepath))
    this.code = this.name = IndexResetError.code
    this.data = { filepath, reason }
  }
}
/** @type {'IndexResetError'} */
IndexResetError.code = 'IndexResetError'
