/** Knows which request of its own clients the app is answering, and what it answers. */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { IncomingMessage, ServerResponse } from 'node:http'
import http from 'node:http'
import https from 'node:https'
import {
  brotliDecompressSync,
  constants,
  gunzipSync,
  inflateSync,
  zstdDecompressSync,
} from 'node:zlib'

/** Enough to find out if it says something about the end. */
const MOST_TEXT = 2_000_000

export interface Client {
  route: string
  /** Undefined until the app has answered. */
  status: number | undefined
  /** What the app answered. It is only compared here, and never written down. */
  body: () => string
}

const clients = new AsyncLocalStorage<Client>()

export const currentClient = () => clients.getStore()

export function watchClients(answered: (client: Client) => void): void {
  for (const { prototype } of [http.Server, https.Server]) {
    const { emit } = prototype as { emit: (...args: unknown[]) => boolean }
    const watched = function (this: http.Server, ...args: unknown[]): boolean {
      const call = () => Reflect.apply(emit, this, args)
      if (args[0] !== 'request') return call()
      let client: Client | undefined
      try {
        client = welcome(args[1] as IncomingMessage, args[2] as ServerResponse, answered)
      } catch {
        // The app matters more than the report.
      }
      return client ? clients.run(client, call) : call()
    }
    Object.defineProperty(prototype, 'emit', { configurable: true, writable: true, value: watched })
  }
}

function welcome(
  request: IncomingMessage,
  response: ServerResponse,
  answered: (client: Client) => void,
): Client {
  const chunks: Buffer[] = []
  let size = 0
  const keep = (chunk: unknown, encoding: unknown) => {
    if (size > MOST_TEXT) return
    const isText = typeof chunk === 'string'
    if (!isText && !(chunk instanceof Uint8Array)) return
    const bytes = isText
      ? Buffer.from(chunk, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8')
      : Buffer.from(chunk)
    size += bytes.length
    chunks.push(bytes)
  }
  for (const name of ['write', 'end'] as const) {
    const original = response[name] as (...args: unknown[]) => unknown
    const watched = function (this: unknown, ...args: unknown[]): unknown {
      keep(args[0], args[1])
      return Reflect.apply(original, this, args)
    }
    Object.defineProperty(response, name, { configurable: true, writable: true, value: watched })
  }
  const client: Client = {
    route: `${request.method ?? 'GET'} ${withoutPrivate(request.url ?? '/')}`,
    status: undefined,
    body: () => decode(Buffer.concat(chunks), String(response.getHeader('content-encoding') ?? '')),
  }
  response.once('finish', () => {
    client.status = response.statusCode
    answered(client)
  })
  return client
}

/** What comes may be cut, so what could be read is enough. */
export function decode(bytes: Buffer, encoding: string): string {
  const finishFlush = constants.Z_SYNC_FLUSH
  try {
    if (/gzip/.test(encoding)) return gunzipSync(bytes, { finishFlush }).toString()
    if (/deflate/.test(encoding)) return inflateSync(bytes, { finishFlush }).toString()
    if (/br/.test(encoding)) {
      const flush = constants.BROTLI_OPERATION_FLUSH
      return brotliDecompressSync(bytes, { finishFlush: flush }).toString()
    }
    if (/zstd/.test(encoding)) return zstdDecompressSync(bytes).toString()
    return bytes.toString()
  } catch {
    return ''
  }
}

/** A path keeps its names. Ids, tokens and the query become `:id` or go away. */
export function withoutPrivate(url: string): string {
  const [path = '/'] = url.replace(/^\w+:\/\/[^/]*/, '').split(/[?#]/)
  const parts = path.split('/').map((part) => (isName(part) ? part : ':id'))
  return parts.join('/').slice(0, 120) || '/'
}

const isName = (part: string) =>
  /^(?:v\d{1,2}(?:beta\d?|alpha\d?)?|[a-z][a-z._-]{0,29})?$/i.test(part) &&
  // Random letters have capitals in the middle of them, again and again.
  (part.match(/[a-z][A-Z]/g)?.length ?? 0) < 4
