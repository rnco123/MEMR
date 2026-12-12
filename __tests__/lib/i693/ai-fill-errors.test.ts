/**
 * @jest-environment node
 */
import { fillI693WithOpenAI, I693AiFillError } from '@/lib/i693/ai-fill'
import { EMPTY_I693_FORM } from '@/lib/i693/types'

const realFetch = global.fetch
const realKey = process.env.OPENAI_API_KEY

afterEach(() => {
  global.fetch = realFetch
  process.env.OPENAI_API_KEY = realKey
  jest.restoreAllMocks()
})

async function failure(): Promise<I693AiFillError> {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await fillI693WithOpenAI('Chart text', EMPTY_I693_FORM)
  } catch (e) {
    expect(e).toBeInstanceOf(I693AiFillError)
    return e as I693AiFillError
  }
  throw new Error('expected AI fill to fail')
}

describe('I-693 AI fill errors staff can act on', () => {
  it('says the key is missing instead of a generic server error', async () => {
    delete process.env.OPENAI_API_KEY
    const err = await failure()
    expect(err).toMatchObject({ statusCode: 503, code: 'AI_NOT_CONFIGURED' })
    expect(err.message).toMatch(/OPENAI_API_KEY is missing/)
  })

  it.each([
    [401, /invalid or revoked/],
    [429, /rate limit or quota/],
    [404, /OPENAI_I693_MODEL/],
    [503, /OpenAI is having problems/],
  ])('explains an OpenAI %i', async (status, message) => {
    process.env.OPENAI_API_KEY = 'sk-test'
    global.fetch = jest.fn(async () => new Response('{"error":{"message":"nope"}}', { status })) as typeof fetch
    const err = await failure()
    expect(err).toMatchObject({ statusCode: 502, code: 'AI_UPSTREAM_ERROR' })
    expect(err.message).toMatch(message)
  })

  it('explains when OpenAI cannot be reached', async () => {
    process.env.OPENAI_API_KEY = 'sk-test'
    global.fetch = jest.fn(async () => {
      throw new TypeError('fetch failed')
    }) as typeof fetch
    expect((await failure()).message).toMatch(/could not reach OpenAI/)
  })
})
