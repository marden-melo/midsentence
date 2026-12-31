// The same server as summary.js, but it looks at how the answer ended.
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
  if (choices[0].finish_reason !== 'stop') {
    response.statusCode = 502
    response.end('The summary is not complete. Try again.')
    return
  }
  response.end(choices[0].message.content)
})

server.listen(0)
await once(server, 'listening')
const page = await fetch(`http://localhost:${server.address().port}/summary`)
console.log(`${page.status}: ${await page.text()}`)
process.exit()
