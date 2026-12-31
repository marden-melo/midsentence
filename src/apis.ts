/** Understands what the APIs of AI models say, whole or in a stream. */
import type { Problem } from './evidence.ts'

export type Api = 'chat' | 'responses' | 'messages' | 'gemini' | 'ollama'

/** Which API an address is of. Many services copy the ones of OpenAI and Anthropic. */
export function apiOf(url: URL): Api | undefined {
  const { pathname } = url
  if (/\/chat\/completions$/.test(pathname)) return 'chat'
  if (/\/responses$/.test(pathname)) return 'responses'
  if (/\/messages$/.test(pathname)) return 'messages'
  if (/:(?:streamG|g)enerateContent$/.test(pathname)) return 'gemini'
  if (/\/api\/(?:chat|generate)$/.test(pathname)) return 'ollama'
  return undefined
}

export interface ToolCall {
  id: string
  name: string
  /** As the model wrote it, so it may not be valid. */
  input: string
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null
const asObject = (value: unknown): Json => (isObject(value) ? value : {})
const asList = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : [])
const asText = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Collects one answer, from one piece or from many. */
export class Reading {
  text = ''
  model = ''
  readonly tools = new Map<string, ToolCall>()
  /** Whether something of this API came at all. An error or a page of a proxy is not an answer. */
  isAnswer = false
  /** Why it stopped, in the words of the API. */
  private reason: string | undefined
  private isRefused = false
  private readonly api: Api

  constructor(api: Api) {
    this.api = api
  }

  get hasEnded(): boolean {
    return this.reason !== undefined
  }

  /** Undefined when the answer is whole. */
  get problem(): Problem | undefined {
    const { reason } = this
    if (reason === undefined) return 'dropped'
    if (LIMIT.has(reason)) return 'limit'
    if (this.isRefused || REFUSED.has(reason)) return 'refused'
    return this.text.trim() || this.tools.size || GOES_ON.has(reason) ? undefined : 'empty'
  }

  /** The last tool that it asked for, if its arguments did not come whole. */
  get cutTool(): ToolCall | undefined {
    if (this.problem !== 'limit' && this.problem !== 'dropped') return undefined
    const last = [...this.tools.values()].at(-1)
    return last && !isWhole(last.input) ? last : undefined
  }

  add(piece: unknown): void {
    if (!isObject(piece)) return
    this[this.api](piece)
  }

  private tool(key: string, { id, name, input }: Partial<ToolCall>): void {
    const known = this.tools.get(key) ?? { id: '', name: '', input: '' }
    known.id ||= id ?? ''
    known.name ||= name ?? ''
    known.input += input ?? ''
    this.tools.set(key, known)
  }

  private chat(piece: Json): void {
    this.model ||= asText(piece.model)
    for (const choice of asList(piece.choices)) {
      this.isAnswer = true
      const message = asObject(choice.delta ?? choice.message)
      this.text += asText(message.content) || asText(choice.text)
      if (message.refusal) this.isRefused = true
      for (const [position, call] of asList(message.tool_calls).entries()) {
        const made = asObject(call.function ?? call.custom)
        this.tool(`${String(choice.index)}-${String(call.index ?? position)}`, {
          id: asText(call.id),
          name: asText(made.name),
          input: asText(made.arguments ?? made.input),
        })
      }
      if (choice.finish_reason) this.stop(asText(choice.finish_reason))
    }
  }

  private responses(piece: Json): void {
    // In a stream, the last event has the whole answer.
    const type = asText(piece.type)
    if (piece.object !== 'response') {
      this.isAnswer ||= type.startsWith('response.')
      if (type === 'response.output_text.delta') this.text += asText(piece.delta)
      if (type === 'response.output_item.added') this.item(asObject(piece.item), piece.output_index)
      if (type === 'response.function_call_arguments.delta') {
        this.tool(String(piece.output_index), { input: asText(piece.delta) })
      }
      const response = asObject(piece.response)
      this.model ||= asText(response.model)
      if (!/^response\.(?:completed|incomplete|failed)$/.test(type)) return
      this.end(response, type.slice('response.'.length))
      return
    }
    this.isAnswer = true
    this.model ||= asText(piece.model)
    for (const [position, item] of asList(piece.output).entries()) {
      this.item(item, position)
      for (const part of asList(item.content)) this.text += asText(part.text)
    }
    this.end(piece, asText(piece.status))
  }

  private item(item: Json, key: unknown): void {
    if (item.type !== 'function_call') return
    const { call_id: id, name, arguments: input } = item
    this.tool(String(key), { id: asText(id), name: asText(name), input: asText(input) })
  }

  private end(response: Json, status: string): void {
    // Made in the background, so it is not here yet.
    if (status === 'queued' || status === 'in_progress') this.isAnswer = false
    const refusals = asList(response.output).flatMap(({ content }) => asList(content))
    if (refusals.some(({ type }) => type === 'refusal')) this.isRefused = true
    const reason = asText(asObject(response.incomplete_details).reason)
    this.stop(status === 'incomplete' ? reason || 'max_output_tokens' : status)
  }

  private messages(piece: Json): void {
    const { type } = piece
    const message = type === 'message' ? piece : asObject(piece.message)
    if (type === 'message' || type === 'message_start') this.isAnswer = true
    this.model ||= asText(message.model)
    for (const [position, block] of asList(message.content).entries()) this.block(block, position)
    if (type === 'content_block_start') this.block(asObject(piece.content_block), piece.index, true)
    const delta = asObject(piece.delta)
    if (type === 'content_block_delta') {
      this.text += asText(delta.text)
      if (delta.type === 'input_json_delta') {
        this.tool(String(piece.index), { input: asText(delta.partial_json) })
      }
    }
    const reason = message.stop_reason ?? delta.stop_reason
    if (reason) this.stop(asText(reason))
  }

  private block(block: Json, key: unknown, isStart = false): void {
    this.text += asText(block.text)
    if (block.type !== 'tool_use') return
    const input = isStart ? '' : JSON.stringify(block.input ?? {})
    this.tool(String(key), { id: asText(block.id), name: asText(block.name), input })
  }

  private gemini(piece: Json): void {
    this.model ||= asText(piece.modelVersion)
    if (asObject(piece.promptFeedback).blockReason) {
      this.isAnswer = true
      this.stop('SAFETY')
    }
    for (const candidate of asList(piece.candidates)) {
      this.isAnswer = true
      for (const part of asList(asObject(candidate.content).parts)) {
        if (!part.thought) this.text += asText(part.text)
        const call = asObject(part.functionCall)
        if (!call.name) continue
        const input = JSON.stringify(call.args ?? {})
        this.tool(String(this.tools.size), { id: asText(call.id), name: asText(call.name), input })
      }
      if (candidate.finishReason) this.stop(asText(candidate.finishReason))
    }
  }

  private ollama(piece: Json): void {
    if (!('done' in piece)) return
    this.isAnswer = true
    this.model ||= asText(piece.model)
    const message = asObject(piece.message)
    this.text += asText(message.content) || asText(piece.response)
    for (const call of asList(message.tool_calls)) {
      const made = asObject(call.function)
      const input = JSON.stringify(made.arguments ?? {})
      this.tool(String(this.tools.size), { id: asText(call.id), name: asText(made.name), input })
    }
    if (piece.done) this.stop(asText(piece.done_reason) || 'stop')
  }

  /** For when the app will not get to know how it ended. */
  forgetEnding(): void {
    this.reason = undefined
  }

  /** With more than one choice, the worst of them counts. */
  private stop(reason: string): void {
    if (this.reason !== undefined && !LIMIT.has(reason) && !REFUSED.has(reason)) return
    this.reason = reason
  }
}

const LIMIT = new Set([
  ...['length', 'max_tokens', 'max_output_tokens', 'MAX_TOKENS'],
  'model_context_window_exceeded',
])
const REFUSED = new Set([
  ...['content_filter', 'refusal', 'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT'],
  ...['SPII', 'LANGUAGE', 'OTHER', 'IMAGE_SAFETY', 'MALFORMED_FUNCTION_CALL'],
])
/** The API stopped to be called again, or the answer is an error that the app gets. */
const GOES_ON = new Set(['pause_turn', 'failed', 'cancelled'])

function isWhole(input: string): boolean {
  try {
    return isObject(JSON.parse(input))
  } catch {
    return false
  }
}

/** The limits of each API. The first one is used when the app has none. */
const LIMITS: Record<Api, string[][]> = {
  chat: [['max_tokens'], ['max_completion_tokens']],
  responses: [['max_output_tokens']],
  messages: [['max_tokens']],
  gemini: [
    ['generationConfig', 'maxOutputTokens'],
    ['generation_config', 'max_output_tokens'],
  ],
  ollama: [['options', 'num_predict']],
}

const readAt = (body: Json, path: string[]) =>
  path.reduce<unknown>((value, key) => asObject(value)[key], body)

export function limitOf(api: Api, body: unknown): number | null {
  const found = LIMITS[api].map((path) => readAt(asObject(body), path))
  return found.find((value): value is number => typeof value === 'number') ?? null
}

/** The same question, with an answer of at most this many tokens. */
export function withLimit(api: Api, body: Json, most: number, host: string): Json {
  const copy = structuredClone(body)
  const used = LIMITS[api].filter((path) => typeof readAt(copy, path) === 'number')
  // The newest models of OpenAI refuse the old name, and other services don't know the new one.
  const usual = host === 'api.openai.com' ? LIMITS[api].at(-1)! : LIMITS[api][0]!
  for (const path of used.length ? used : [usual]) {
    let place = copy
    for (const key of path.slice(0, -1)) place = (place[key] = { ...asObject(place[key]) }) as Json
    const key = path.at(-1)!
    // OpenAI refuses less than 16 here.
    const least = api === 'responses' ? Math.max(16, most) : most
    const now = place[key]
    place[key] = typeof now === 'number' && now > 0 ? Math.min(now, least) : least
  }
  return copy
}

/** What the app sends back as the results of tools, by the id of each call. */
export function toolResultsOf(body: unknown): Map<string, { text: string; isError: boolean }> {
  const results = new Map<string, { text: string; isError: boolean }>()
  const add = (id: unknown, content: unknown, isError = false) => {
    if (typeof id !== 'string' || !id) return
    const text = typeof content === 'string' ? content : JSON.stringify(content ?? '')
    results.set(id, { text, isError })
  }
  const { messages, input } = asObject(body)
  for (const message of asList(messages)) {
    if (message.role === 'tool') add(message.tool_call_id, message.content)
    for (const block of asList(message.content)) {
      if (block.type === 'tool_result') {
        add(block.tool_use_id, block.content, block.is_error === true)
      }
    }
  }
  for (const item of asList(input)) {
    if (item.type === 'function_call_output') add(item.call_id, item.output)
  }
  return results
}

/** The messages of a question, as text to compare. */
export function messagesOf(body: unknown): { role: string; text: string }[] {
  const { messages, input, contents, prompt } = asObject(body)
  const list = [messages, input, contents].find(Array.isArray) as unknown
  if (!list) return [{ role: 'user', text: asText(input) || asText(prompt) }]
  return asList(list).map((message) => ({
    role: asText(message.role) === 'model' ? 'assistant' : asText(message.role),
    text: textOf(message.content ?? message.parts),
  }))
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : asList(content)
        .map((part) => asText(part.text))
        .join('')

/** Separates the pieces of a stream, which are lines of JSON or events with one. */
export class Lines {
  private rest = ''
  private readonly see: (piece: unknown) => void

  constructor(see: (piece: unknown) => void) {
    this.see = see
  }

  add(text: string): void {
    const lines = (this.rest + text).split(/\r?\n/)
    this.rest = lines.pop()!
    for (const line of lines) this.line(line)
  }

  end(): void {
    this.line(this.rest)
    this.rest = ''
  }

  private line(line: string): void {
    const json = line.startsWith('data:') ? line.slice(5).trim() : line.trim()
    if (!json.startsWith('{')) return
    try {
      this.see(JSON.parse(json))
    } catch {
      // Not a piece of an answer.
    }
  }
}
