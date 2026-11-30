/* eslint-env node, browser */
/* global DecompressionStream */
import pako from 'pako'

import { DecompressionError } from '../errors/DecompressionError.js'

import { nativeInflate } from './nativeInflate.js'

let supportsDecompressionStream = false

/**
 * @param {Uint8Array|Buffer} buffer
 * @param {number} [maxSize] When set, stop once output exceeds this many bytes.
 */
export async function inflate(buffer, maxSize) {
  if (supportsDecompressionStream === null) {
    supportsDecompressionStream = testDecompressionStream()
  }
  try {
    if (typeof maxSize === 'number') {
      // Chunked pako can stop after one output block. The native stream may
      // hand back the whole result in a single read, which is the allocation
      // this limit exists to avoid.
      return inflateBounded(buffer, maxSize)
    }
    return supportsDecompressionStream
      ? await nativeInflate(buffer)
      : pako.inflate(buffer)
  } catch (err) {
    if (typeof err === 'string') {
      // Pako throws strings for corrupt data; preserve existing Error objects.
      throw new DecompressionError(err)
    }
    throw err
  }
}

function inflateBounded(buffer, maxSize) {
  const inflator = new pako.Inflate()
  let produced = 0
  inflator.onData = chunk => {
    produced += chunk.length
    if (produced > maxSize) {
      throw new DecompressionError('inflated data exceeds the expected size')
    }
    inflator.chunks.push(chunk)
  }
  const ok = inflator.push(buffer, true)
  if (!ok || inflator.err) {
    throw new DecompressionError(inflator.msg || 'deflate failed')
  }
  return inflator.result
}

function testDecompressionStream() {
  try {
    const ds = new DecompressionStream('deflate')
    if (ds) return true
  } catch (_) {
    // no bother
  }
  return false
}
