import { isAutocrlf } from './isAutocrlf.js'

function textAction(value) {
  if (value === true || value === 'input') return 'text'
  if (value === false) return false
  if (value === 'auto') return 'auto'
  return undefined
}

/**
 * Decide how git converts the line endings of a file that goes into the
 * repository, like `convert_attrs` in git's convert.c.
 *
 * - `'text'`: every CRLF becomes LF.
 * - `'auto'`: the same, unless git guesses the file is binary or the blob in
 *   the index has CRLF.
 * - `false`: the file is stored as it is.
 *
 * @param {Map<string, string|boolean|null>} [attributes] - the path's attributes
 * @param {string|boolean} [autocrlf] - the raw `core.autocrlf` config value
 * @returns {'text'|'auto'|false}
 */
export function crlfAction(attributes, autocrlf) {
  const get = name => (attributes ? attributes.get(name) : undefined)
  // `crlf` is the old name of `text`
  let action = textAction(get('text'))
  if (action === undefined) action = textAction(get('crlf'))
  // `eol` makes a file text, unless it is set as not text
  const eol = get('eol')
  if (action === undefined && (eol === 'lf' || eol === 'crlf')) action = 'text'
  if (action === undefined) action = isAutocrlf(autocrlf) ? 'auto' : false
  return action
}
