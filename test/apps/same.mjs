// Prints all that an app can see of the answers, to compare with and without midsentence.
import { startProvider } from './provider.mjs'

const provider = await startProvider()
const ask = (path, options) =>
  fetch(provider + path, { method: 'POST', body: '{"messages":[],"stream":true}', ...options })
const say = (name, value) =>
  console.log(name, JSON.stringify(value)?.replaceAll(provider, '(provider)'))
const errorOf = async (action) => {
  try {
    return await action()
  } catch (error) {
    return `${error.name}: ${error.message}`
  }
}

const path = '/limit/text/v1/chat/completions'
const answer = await ask(path)
say('response', {
  ...{ url: answer.url, status: answer.status, ok: answer.ok, type: answer.type },
  ...{ redirected: answer.redirected, used: answer.bodyUsed, text: answer.statusText },
  headers: [...answer.headers].filter(([name]) => name !== 'date'),
  is: [answer instanceof Response, answer.body instanceof ReadableStream],
})
const copy = answer.clone()
say('text', await answer.text())
say('used', [answer.bodyUsed, copy.bodyUsed])
say('copy', await copy.text())
say('twice', await errorOf(() => answer.text()))

const pieces = []
for await (const piece of (await ask(path)).body) pieces.push(Buffer.from(piece).toString())
say('pieces', pieces.join(''))

const controller = new AbortController()
const stopped = await ask(path, { signal: controller.signal })
const reader = stopped.body.getReader()
await reader.read()
controller.abort()
say(
  'abort',
  await errorOf(async () => {
    for (;;) if ((await reader.read()).done) return 'ended'
  }),
)
say('refused', await errorOf(() => fetch('http://127.0.0.1:1/v1/messages', { method: 'POST' })))
say('name', [fetch.name, fetch.length])
process.exit()
