// Pretends to be the API of an AI model. Each word is one token, and it respects the limit.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'

const SUMMARY = 'Revenue fell 4%. The report is ready. Do not publish it before the board meets.'

export async function startModel() {
  const server = createServer(async (request, response) => {
    const { max_tokens: limit = Infinity } = await json(request)
    const words = SUMMARY.split(' ')
    const content = words.slice(0, limit).join(' ')
    const finish_reason = words.length > limit ? 'length' : 'stop'
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({ model: 'pretend-1', choices: [{ message: { content }, finish_reason }] }),
    )
  })
  server.listen(0)
  await once(server, 'listening')
  return `http://localhost:${server.address().port}/v1/chat/completions`
}
