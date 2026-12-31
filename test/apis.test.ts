import assert from 'node:assert/strict'
import { it } from 'node:test'
import { Lines, Reading, apiOf, withLimit, type Api } from '../src/apis.ts'
import { withoutPrivate } from '../src/clients.ts'
import { createReport } from '../src/report.ts'
import { NEEDED, isSupported } from '../src/supported.ts'

it('knows the APIs by their addresses', () => {
  const addresses: Record<string, Api | undefined> = {
    'https://api.openai.com/v1/chat/completions': 'chat',
    'https://x.openai.azure.com/openai/deployments/a/chat/completions?api-version=1': 'chat',
    'https://openrouter.ai/api/v1/chat/completions': 'chat',
    'https://api.openai.com/v1/responses': 'responses',
    'https://api.anthropic.com/v1/messages': 'messages',
    'https://g.co/v1beta/models/gemini-3:streamGenerateContent?alt=sse': 'gemini',
    'http://localhost:11434/api/chat': 'ollama',
    'https://api.anthropic.com/v1/messages/count_tokens': undefined,
    'https://example.com/': undefined,
  }
  for (const [address, api] of Object.entries(addresses)) assert.equal(apiOf(new URL(address)), api)
})

it('only lowers the limit, and uses the name that each service knows', () => {
  const to = (api: Api, body: object, host = 'x') => withLimit(api, body as never, 30, host)
  assert.deepEqual(to('chat', {}), { max_tokens: 30 })
  assert.deepEqual(to('chat', {}, 'api.openai.com'), { max_completion_tokens: 30 })
  assert.deepEqual(to('chat', { max_completion_tokens: 90 }), { max_completion_tokens: 30 })
  assert.deepEqual(to('chat', { max_tokens: 10 }), { max_tokens: 10 })
  assert.deepEqual(withLimit('responses', {}, 5, 'x'), { max_output_tokens: 16 })
  const gemini = { generationConfig: { temperature: 1 } }
  assert.deepEqual(to('gemini', gemini), {
    generationConfig: { temperature: 1, maxOutputTokens: 30 },
  })
  assert.deepEqual(gemini, { generationConfig: { temperature: 1 } })
  assert.deepEqual(to('ollama', { options: { num_predict: -1 } }), { options: { num_predict: 30 } })
})

const read = (api: Api, ...pieces: object[]) => {
  const reading = new Reading(api)
  for (const piece of pieces) reading.add(piece)
  return reading
}

it('counts the worst of many choices', () => {
  const choice = (index: number, finish_reason: string) => ({
    ...{ index, finish_reason, message: { content: 'a' } },
  })
  const both = { choices: [choice(0, 'length'), choice(1, 'stop')] }
  assert.equal(read('chat', both).problem, 'limit')
  assert.equal(read('chat', { choices: [...both.choices].reverse() }).problem, 'limit')
})

it('only says that a tool was cut when its arguments are not whole', () => {
  const ask = (input: string) =>
    read('chat', {
      choices: [
        {
          finish_reason: 'length',
          message: { tool_calls: [{ id: 'a', function: { name: 'save', arguments: input } }] },
        },
      ],
    }).cutTool?.name
  assert.equal(ask('{"a":1'), 'save')
  assert.equal(ask(''), 'save')
  assert.equal(ask('{"a":1}'), undefined)
})

it('leaves alone what is not an answer, or is not the end of one', () => {
  assert.equal(read('chat', { error: { message: 'no' } }).isAnswer, false)
  assert.equal(read('responses', { object: 'response', status: 'queued' }).isAnswer, false)
  const paused = { type: 'message', content: [], stop_reason: 'pause_turn' }
  assert.equal(read('messages', paused).problem, undefined)
})

it('puts together lines that come in pieces', () => {
  const seen: unknown[] = []
  const lines = new Lines((piece) => seen.push(piece))
  for (const part of ['event: a\ndata: {"a"', ':1}\r\n\r\n', 'data: [DONE]\n', '{"b":2}'])
    lines.add(part)
  lines.end()
  assert.deepEqual(seen, [{ a: 1 }, { b: 2 }])
})

it('keeps the names of a path and hides the rest', () => {
  assert.equal(withoutPrivate('/chat/42?token=a'), '/chat/:id')
  assert.equal(withoutPrivate('/reset/eyJhbGciOiJIUzI1NiJ9'), '/reset/:id')
})

it('knows where it works', () => {
  const versions = ['20.19.0', '22.18.0', '22.19.0', '23.11.0', '24.0.0', '26.1.0']
  assert.deepEqual(versions.map(isSupported), [false, false, true, false, true, true])
  assert.match(NEEDED, /22\.19/)
})

it('puts the same problem together, with how many times it came', () => {
  const answer = {
    ...{ problem: 'limit' as const, model: 'a', host: 'x', limit: 9, tool: null },
    ...{ place: 'a.js:1', route: 'GET /', reactions: [] },
  }
  const problems = [
    { ...answer, characters: 5 },
    { ...answer, characters: 8 },
  ]
  const notes = [{ pid: 1, node: '24.0.0', answers: 2, unchanged: 0, problems }]
  const { findings } = createReport(notes, { allowed: [], unwatched: [] })
  assert.equal(findings.length, 1)
  assert.equal(findings[0]!.times, 2)
  assert.equal(findings[0]!.characters, 8)
})

it('knows a refusal that comes with a normal ending', () => {
  const refusal = { type: 'message', content: [{ type: 'refusal', refusal: 'No' }] }
  const answer = { object: 'response', status: 'completed', output: [refusal] }
  assert.equal(read('responses', answer).problem, 'refused')
})
