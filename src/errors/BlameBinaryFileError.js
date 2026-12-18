import { BaseError } from './BaseError.js'

export class BlameBinaryFileError extends BaseError {
  /**
   * @param {string} filepath
   */
  constructor(filepath) {
    super(`Cannot blame ${filepath} because it is a binary file.`)
    this.code = this.name = BlameBinaryFileError.code
    this.data = { filepath }
  }
}
/** @type {'BlameBinaryFileError'} */
BlameBinaryFileError.code = 'BlameBinaryFileError'
