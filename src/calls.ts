/** Reads the answers of AI models on their way to the app, without changing them. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'
import type { ClientRequest, IncomingMessage } from 'node:http'
import { StringDecoder } from 'node:string_decoder'
import { Lines, Reading, apiOf, withLimit, type Api } from './apis.ts'
import { decode } from './clients.ts'
import type { Frame } from './evidence.ts'
import { capture } from './places.ts'

export interface Call {
  api: Api
  host: string
  /** What the app asked, or undefined when it could not be read. */
  body: unknown
  frames: Frame[]
}

interface Listener {
  asked: (call: Call) => void
  /** The answer has been read until the end. */
  ended: (call: Call, reading: Reading) => void
  /** --cut or --drop could not change this one. */
  unchanged: () => void
}

export interface Damage {
  /** The most tokens of each answer. */
  cut: number | undefined
  /** After how many pieces a stream ends. */
  drop: number | undefined
}

const inFetch = new AsyncLocalStorage<boolean>()

export function watchCalls(listener: Listener, damage: Damage): void {
  watchFetch(listener, damage)
  watchHttp(listener, damage)
}

type Fetch = typeof globalThis.fetch

function watchFetch(listener: Listener, { cut, drop }: Damage): void {
  const { fetch } = globalThis
  if (typeof fetch !== 'function') return
  const watched = new Proxy(fetch, {
    apply(target, self, args: Parameters<Fetch>) {
      const plain = () => Reflect.apply(target, self, args) as Promise<Response>
      const url = quietly(() => addressOf(args[0]))
      const api = url && apiOf(url)
      if (!api || !isPost(args)) return plain()
      const [input, init] = args
      const body = quietly(() => parse(textOf(init?.body)))
      const call: Call = { api, host: url.host, body, frames: quietly(capture) ?? [] }
      quietly(() => listener.asked(call))
      let changed = args
      if (cut !== undefined) {
        const damaged = quietly(() => {
          if (!isRecord(body)) return undefined
          const headers = new Headers(
            init?.headers ?? (input instanceof Request ? input.headers : undefined),
          )
          // It is another one now, and fetch knows it.
          headers.delete('content-length')
          call.body = withLimit(api, body, cut, url.host)
          return { ...init, headers, body: JSON.stringify(call.body) }
        })
        if (damaged) changed = [input, damaged]
        else quietly(listener.unchanged)
      }
      return inFetch.run(true, async () => {
        const response = (await Reflect.apply(target, self, changed)) as Response
        return quietly(() => follow(response, call, listener, drop)) ?? response
      })
    },
  })
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: watched,
  })
}

const isPost = ([input, init]: Parameters<Fetch>) =>
  (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() === 'POST'

const addressOf = (input: Parameters<Fetch>[0]) =>
  new URL(input instanceof Request ? input.url : String(input))

function textOf(body: unknown): string | undefined {
  if (typeof body === 'string') return body
  if (body instanceof Uint8Array) return Buffer.from(body).toString()
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString()
  return undefined
}

/** The same response, that tells us what goes through it. */
function follow(
  response: Response,
  call: Call,
  listener: Listener,
  drop: number | undefined,
): Response {
  if (!response.ok || !response.body) return response
  const reader = readAnswer(call, response.headers.get('content-type') ?? '', listener)
  const decoder = new StringDecoder('utf8')
  let isOver = false
  const finish = () => {
    if (isOver) return
    isOver = true
    quietly(() => {
      reader.add(decoder.end())
      reader.end()
    })
  }
  const canDrop = drop !== undefined && reader.isStream
  if (drop !== undefined && !canDrop) quietly(listener.unchanged)
  const seeing = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk: Uint8Array, controller: TransformStreamDefaultController<Uint8Array>) {
      if (!canDrop) {
        quietly(() => reader.add(decoder.write(chunk)))
        controller.enqueue(chunk)
        return
      }
      // A piece of the network can have many events in it.
      const events = decoder.write(chunk).split(/(?<=\n)/)
      let sent = ''
      for (const event of events) {
        quietly(() => reader.add(event))
        if (reader.reading.hasEnded || reader.pieces > drop) {
          controller.enqueue(Buffer.from(sent))
          controller.terminate()
          reader.forgetEnding()
          finish()
          return
        }
        sent += event
      }
      controller.enqueue(Buffer.from(sent))
    },
    flush: finish,
    // Some SDKs stop reading when they see the ending. Without it, the app left on its own.
    cancel() {
      if (reader.reading.hasEnded) finish()
    },
  } as ConstructorParameters<typeof TransformStream<Uint8Array, Uint8Array>>[0])
  const copy = new Response(response.body.pipeThrough(seeing), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
  for (const name of ['url', 'redirected', 'type'] as const) {
    Object.defineProperty(copy, name, { configurable: true, value: response[name] })
  }
  return copy
}

interface AnswerReader {
  reading: Reading
  isStream: boolean
  pieces: number
  add: (text: string) => void
  end: () => void
  forgetEnding: () => void
}

function readAnswer(call: Call, type: string, listener: Listener): AnswerReader {
  const isStream = /event-stream|ndjson/.test(type)
  const see = (piece: unknown) => {
    reader.pieces++
    reader.reading.add(piece)
  }
  const lines = new Lines(see)
  let whole = ''
  const reader: AnswerReader = {
    reading: new Reading(call.api),
    isStream,
    pieces: 0,
    add(text) {
      if (isStream) lines.add(text)
      else whole += text
    },
    end() {
      if (isStream) lines.end()
      else {
        // Without `alt=sse`, a stream of Gemini is a list.
        const body = parse(whole)
        for (const piece of Array.isArray(body) ? (body as unknown[]) : [body]) see(piece)
      }
      if (reader.reading.isAnswer) listener.ended(call, reader.reading)
    },
    forgetEnding: () => reader.reading.forgetEnding(),
  }
  return reader
}

/** axios, got and older SDKs don't use fetch. */
function watchHttp(listener: Listener, damage: Damage): void {
  const calls = new WeakMap<ClientRequest, Call>()
  const isDamaged = damage.cut !== undefined || damage.drop !== undefined

  subscribe('http.client.request.created', (message) =>
    quietly(() => {
      const { request } = message as { request: ClientRequest }
      if (request.method !== 'POST' || inFetch.getStore()) return
      const host = String(request.getHeader('host') ?? request.host)
      const api = apiOf(new URL(request.path, `${request.protocol}//${host}`))
      if (!api) return
      const chunks: Buffer[] = []
      const call: Call = { api, host, body: undefined, frames: capture() }
      calls.set(request, call)
      for (const name of ['write', 'end'] as const) {
        const original = request[name] as (...args: unknown[]) => unknown
        const watched = function (this: unknown, ...args: unknown[]): unknown {
          quietly(() => {
            const [chunk] = args
            if (typeof chunk === 'string' || chunk instanceof Uint8Array) {
              chunks.push(Buffer.from(chunk as string))
            }
            if (name === 'write') return
            call.body = parse(Buffer.concat(chunks).toString())
            listener.asked(call)
            if (isDamaged) listener.unchanged()
          })
          return Reflect.apply(original, this, args)
        }
        Object.defineProperty(request, name, { configurable: true, writable: true, value: watched })
      }
    }),
  )

  subscribe('http.client.response.finish', (message) =>
    quietly(() => {
      const { request, response } = message as { request: ClientRequest; response: IncomingMessage }
      const call = calls.get(request)
      const { statusCode = 0, headers } = response
      if (!call || statusCode < 200 || statusCode > 299) return
      const reader = readAnswer(call, headers['content-type'] ?? '', listener)
      const chunks: Buffer[] = []
      const { push } = response
      // Node.js calls this with each piece, before the app reads it.
      response.push = function (chunk: unknown, ...rest) {
        quietly(() => {
          if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk))
          else if (chunk === null && response.complete !== false) {
            reader.add(decode(Buffer.concat(chunks), headers['content-encoding'] ?? ''))
            reader.end()
          }
        })
        return Reflect.apply(push, this, [chunk, ...rest])
      }
    }),
  )
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parse(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return undefined
  }
}

/** The app matters more than the report. */
function quietly<Result>(action: () => Result): Result | undefined {
  try {
    return action()
  } catch {
    // What could not be understood is left out.
    return undefined
  }
}
