// A server that asks an AI model for a summary, and gives it to who asked.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { startModel } from './model.js'

const model = await startModel()

const server = createServer(async (request, response) => {
  const answer = await fetch(model, {
    method: 'POST',
    body: JSON.stringify({
      max_tokens: 500,
      messages: [{ role: 'user', content: 'Summarize the report of March.' }],
    }),
  })
  const { choices } = await answer.json()
  response.end(choices[0].message.content)
})

server.listen(0)
await once(server, 'listening')
const page = await fetch(`http://localhost:${server.address().port}/summary`)
console.log(`${page.status}: ${await page.text()}`)
process.exit()
