// An app that asks an AI model something. The arguments are the case, how the answer ends and
// what it has: `text` or `tool`.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import Anthropic from '@anthropic-ai/sdk'
import { createOpenAI } from '@ai-sdk/openai'
import { generateText, stepCountIs, streamText, tool } from 'ai'
import axios from 'axios'
import OpenAI from 'openai'
import { z } from 'zod'
import { questions, startProvider } from './provider.mjs'

const [, , name, ending = 'limit', kind = 'text'] = process.argv
const provider = `${await startProvider()}/${ending}/${kind}`
const openai = new OpenAI({ baseURL: `${provider}/v1`, apiKey: 'x', maxRetries: 0 })
const anthropic = new Anthropic({ baseURL: provider, apiKey: 'x', maxRetries: 0 })
const ai = createOpenAI({ baseURL: `${provider}/v1`, apiKey: 'x' })
const messages = [{ role: 'user', content: 'Summarize March' }]
const chat = { model: 'gpt', max_tokens: 500, messages }
const post = (path, body) => fetch(provider + path, { method: 'POST', body: JSON.stringify(body) })
const ask = async (body) => (await openai.chat.completions.create({ ...chat, ...body })).choices[0]
const contents = [{ role: 'user', parts: [{ text: 'Summarize March' }] }]
const save_note = tool({
  description: 'Saves',
  inputSchema: z.object({ text: z.string().optional() }),
  execute: async () => 'saved',
})

/** As many apps do it: what can't be read becomes something that can. */
const readBadly = (input) => {
  try {
    return JSON.parse(input)
  } catch {
    return {}
  }
}
const runTool = (call, content) => [
  ...messages,
  { role: 'assistant', content: null, tool_calls: [call] },
  { role: 'tool', tool_call_id: call.id, content },
]

const cases = {
  'openai chat': async () => (await ask()).message.content ?? '',
  async 'openai chat stream'(response) {
    for await (const piece of await openai.chat.completions.create({ ...chat, stream: true })) {
      response.write(piece.choices[0]?.delta.content ?? '')
    }
  },
  'openai responses': async () =>
    (await openai.responses.create({ model: 'gpt', input: 'Summarize March' })).output_text,
  async 'openai responses stream'(response) {
    const stream = await openai.responses.create({ model: 'gpt', input: messages, stream: true })
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta') response.write(event.delta)
    }
  },
  anthropic: async () =>
    (await anthropic.messages.create({ ...chat, model: 'claude' })).content[0]?.text ?? '',
  async 'anthropic stream'(response) {
    const stream = await anthropic.messages.create({ ...chat, model: 'claude', stream: true })
    for await (const event of stream) response.write(event.delta?.text ?? '')
  },
  'ai sdk': async () => (await generateText({ model: ai.chat('gpt'), messages })).text,
  async 'ai sdk stream'(response) {
    const { textStream } = streamText({ model: ai.chat('gpt'), messages, onError() {} })
    for await (const text of textStream) response.write(text)
  },
  async gemini() {
    const answer = await post('/v1beta/models/gemini:generateContent', { contents })
    return (await answer.json()).candidates[0].content.parts[0].text
  },
  async 'gemini stream'() {
    const answer = await post('/v1beta/models/gemini:streamGenerateContent?alt=sse', { contents })
    return (await answer.text()).length + ' characters'
  },
  async ollama() {
    const answer = await post('/api/chat', { model: 'llama', messages, stream: true })
    const lines = (await answer.text()).trim().split('\n')
    return lines.map((line) => JSON.parse(line).message.content).join('')
  },
  axios: async () =>
    (await axios.post(`${provider}/v1/chat/completions`, chat)).data.choices[0].message.content,

  async 'runs the tool'() {
    const [call] = (await ask()).message.tool_calls
    readBadly(call.function.arguments)
    return (await ask({ messages: runTool(call, 'saved') })).message.content
  },
  async 'runs the tool of anthropic'() {
    let input = ''
    const stream = await anthropic.messages.create({ ...chat, model: 'claude', stream: true })
    for await (const event of stream) input += event.delta?.partial_json ?? ''
    readBadly(input)
    const block = { type: 'tool_use', id: 'call_1', name: 'save_note', input: {} }
    const result = { type: 'tool_result', tool_use_id: 'call_1', content: 'saved' }
    const next = [
      ...messages,
      { role: 'assistant', content: [block] },
      { role: 'user', content: [result] },
    ]
    return (await anthropic.messages.create({ ...chat, model: 'claude', messages: next }))
      .content[0].text
  },
  async 'sends it on'() {
    const summary = (await ask()).message.content
    const content = `Translate this: ${summary}`
    return (await ask({ messages: [{ role: 'user', content }] })).message.content
  },
  async 'agent of the ai sdk'() {
    const options = { messages, tools: { save_note }, stopWhen: stepCountIs(3) }
    return (await generateText({ model: ai.chat('gpt'), ...options })).text
  },

  // Somebody else asks the same before the first one is answered.
  async 'two clients at once'({ req }) {
    const { content } = (await ask()).message
    if (req.url === '/report') await fetch(`http://${req.headers.host}/other`)
    return content
  },

  async 'fine: tells the model that the tool failed'() {
    const [call] = (await ask()).message.tool_calls
    const next = runTool(call, 'Error: the arguments are not valid JSON')
    return (await ask({ messages: next })).message.content
  },
  async 'fine: marks the result of the tool as an error'() {
    await anthropic.messages
      .create({ ...chat, model: 'claude', stream: true })
      .then(async (all) => {
        for await (const event of all) void event
      })
    const block = { type: 'tool_use', id: 'call_1', name: 'save_note', input: {} }
    const result = { type: 'tool_result', tool_use_id: 'call_1', content: 'No.', is_error: true }
    const next = [
      ...messages,
      { role: 'assistant', content: [block] },
      { role: 'user', content: [result] },
    ]
    return (await anthropic.messages.create({ ...chat, model: 'claude', messages: next }))
      .content[0].text
  },
  async 'fine: asks to go on'() {
    const { message, finish_reason } = await ask()
    if (finish_reason === 'stop') return message.content
    const next = [...messages, message, { role: 'user', content: 'Go on. AGAIN' }]
    return message.content + (await ask({ messages: next })).message.content
  },
  async 'fine: tells its client'() {
    const { message, finish_reason } = await ask()
    return JSON.stringify({ text: message.content, isTruncated: finish_reason === 'length' })
  },
  async 'fine: tells its client, compressed'(response) {
    response.setHeader('content-encoding', 'gzip')
    return gzipSync(JSON.stringify({ text: (await ask()).message.content, isTruncated: true }))
  },
  async 'fine: answers with an error'(response) {
    const { finish_reason } = await ask()
    if (finish_reason !== 'stop') response.statusCode = 502
    return 'Sorry'
  },
  // The app has what it wanted, so it leaves before the end.
  async 'fine: stops reading'(response) {
    const stream = await openai.chat.completions.create({ ...chat, stream: true })
    for await (const piece of stream) {
      response.write(piece.choices[0]?.delta.content ?? '')
      if (piece.choices[0]?.delta.content) break
    }
  },
}

if (name === 'script') {
  await ask()
} else {
  const server = createServer(async (request, response) => {
    try {
      response.end(await cases[name](response))
    } catch (error) {
      if (!response.headersSent) response.statusCode = 500
      response.end('Sorry')
      if (process.env.SHOW) console.error(error)
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/report`)
  console.log(
    JSON.stringify({ status: answer.status, text: await answer.text(), asked: questions[0] }),
  )
}
process.exit()
