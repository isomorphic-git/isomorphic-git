/* eslint-env node, browser, jasmine */
import { Errors } from 'isomorphic-git'
import { GitRemoteHTTP } from 'isomorphic-git/internal-apis'

// An HTTP client that answers every request with `statusCode` and `text`.
const answering = (statusCode, statusMessage, text) => ({
  async request({ url, method }) {
    return {
      url,
      method,
      statusCode,
      statusMessage,
      headers: { 'content-type': 'text/plain' },
      body: [new TextEncoder().encode(text)],
    }
  },
})

describe('GitRemoteHTTP', () => {
  it('connect: an HttpError carries the response body', async () => {
    let error = null
    try {
      await GitRemoteHTTP.connect({
        http: answering(413, 'Payload Too Large', 'the push is too large\n'),
        service: 'git-receive-pack',
        url: 'http://example.com/repo.git',
        auth: {},
        body: [],
        headers: {},
      })
    } catch (err) {
      error = err
    }
    expect(error).not.toBeNull()
    expect(error.code).toBe(Errors.HttpError.code)
    expect(error.data.statusCode).toBe(413)
    expect(error.data.response).toBe('the push is too large\n')
  })
})
