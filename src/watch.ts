/** Watches the answers of this thread, and writes down what the app did with the ones that are not whole. */
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers'
import { threadId } from 'node:worker_threads'
import { limitOf, messagesOf, toolResultsOf, type Reading } from './apis.ts'
import { watchCalls, type Call } from './calls.ts'
import { currentClient, watchClients, type Client } from './clients.ts'
import { CUT_VARIABLE, DIR_VARIABLE, DROP_VARIABLE, isBad } from './evidence.ts'
import type { Answer, Notes, Reaction } from './evidence.ts'
import { placeOf } from './places.ts'
import { NEEDED, isSupported } from './supported.ts'

/** The least time between two saves. A server is often killed, so it does not wait for the end. */
const SAVE_MS = 150
const MOST_PROBLEMS = 2000
/** With less than this, the same words can be there by chance. */
const LEAST_TEXT = 20

/** An answer that is not whole, with what is needed to recognize it later. */
interface Case {
  answer: Answer
  client: Client | undefined
  tool: { id: string; name: string } | undefined
  text: string
  question: string
}

const folder = process.cwd()
const cases: Case[] = []
let answers = 0
let unchanged = 0
let file: string
let isWaitingToSave = false

export function watch(): void {
  const { env } = process
  const { node } = process.versions
  if (!isSupported(node))
    throw new Error(`it ran in Node.js ${node}, and midsentence needs ${NEEDED}`)
  file = join(env[DIR_VARIABLE]!, `${process.pid}-${threadId}.json`)
  const number = (name: string) => (env[name] ? Number(env[name]) : undefined)
  watchClients(answered)
  watchCalls(
    {
      asked,
      ended,
      unchanged() {
        unchanged++
        saveSoon()
      },
    },
    { cut: number(CUT_VARIABLE), drop: number(DROP_VARIABLE) },
  )
  save()
  process.on('exit', () => quietly(save))
}

/** What identifies a conversation: the first message of the person. */
const questionOf = (body: unknown) =>
  messagesOf(body).find(({ role }) => role === 'user')?.text ?? ''

function ended(call: Call, reading: Reading): void {
  answers++
  saveSoon()
  const { problem, cutTool } = reading
  if (!problem || cases.length >= MOST_PROBLEMS) return
  const client = currentClientOf(call)
  cases.push({
    answer: {
      problem,
      model: reading.model || modelOf(call.body),
      host: call.host,
      limit: limitOf(call.api, call.body),
      characters: reading.text.length,
      tool: cutTool?.name ?? null,
      place: placeOf(call.frames, folder),
      route: client?.route ?? null,
      reactions: [],
    },
    client,
    tool: cutTool,
    text: reading.text.trim(),
    question: questionOf(call.body),
  })
}

/** The answer can end in the context of somebody else, so it is kept since the question. */
const clientsOfCalls = new WeakMap<Call, Client>()
const currentClientOf = (call: Call) => clientsOfCalls.get(call)

const modelOf = (body: unknown) => {
  const { model } = (body ?? {}) as { model?: unknown }
  return typeof model === 'string' ? model : 'a model'
}

/** How apps tell a model that a tool did not work. */
const SAYS_ERROR =
  /error|invalid|malformed|truncat|incomplete|cut[ -]?off|not valid|unterminated|unexpected end|fail/i

/** Each question says what the app did with the answers before it. */
function asked(call: Call): void {
  const client = currentClient()
  if (client) clientsOfCalls.set(call, client)
  if (!cases.length) return
  const results = toolResultsOf(call.body)
  const messages = messagesOf(call.body)
  const question = questionOf(call.body)
  for (const one of cases) {
    const { answer, tool, text } = one
    const result = tool?.id ? results.get(tool.id) : undefined
    if (result) {
      const told = result.isError || SAYS_ERROR.test(result.text.slice(0, 2000))
      react(answer, { kind: told ? 'told-model' : 'ran-tool', tool: tool!.name })
      continue
    }
    // In another request, it is only the history of the conversation.
    if (one.client !== client || (!client && !text)) continue
    const isSame = question !== '' && question === one.question
    const holder =
      text.length >= LEAST_TEXT
        ? messages.find((message) => message.text.includes(text))
        : undefined
    if (holder && holder.role !== 'assistant') {
      react(answer, { kind: 'sent-on', model: modelOf(call.body) })
    } else if (isSame && client) react(answer, { kind: 'asked-again' })
  }
}

/** How an answer to a person or to a page says that something is missing. */
const SAYS_CUT =
  /max_(?:output_|completion_)?tokens|"length"|finish_?reason|stop_?reason|truncat|incomplete|cut[ -]?(?:off|short)|content_filter|refus|try again|cortad|incomplet|interromp|tente (?:de )?novo/i

function answered(client: Client): void {
  for (const one of cases) {
    if (one.client !== client) continue
    const { answer, text } = one
    // Something else has already taken care of it, or it has already gone wrong.
    if (answer.reactions.length) continue
    const { route, status = 0 } = client
    if (status >= 400) react(answer, { kind: 'failed', route, status })
    else {
      // The words of the model don't count as words of the app.
      const said = client
        .body()
        .replaceAll(text, '')
        .replaceAll(JSON.stringify(text).slice(1, -1), '')
      react(
        answer,
        SAYS_CUT.test(said) ? { kind: 'told-client', route } : { kind: 'answered', route, status },
      )
    }
  }
  saveSoon()
}

function react(answer: Answer, reaction: Reaction): void {
  const text = JSON.stringify(reaction)
  if (answer.reactions.some((known) => JSON.stringify(known) === text)) return
  // The worst comes first.
  if (isBad(reaction)) answer.reactions.unshift(reaction)
  else answer.reactions.push(reaction)
  saveSoon()
}

function save(): void {
  const notes: Notes = {
    pid: process.pid,
    node: process.versions.node,
    answers,
    unchanged,
    problems: cases.map(({ answer }) => answer),
  }
  writeFileSync(`${file}.tmp`, JSON.stringify(notes), { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
}

function saveSoon(): void {
  if (isWaitingToSave) return
  isWaitingToSave = true
  setTimeout(() => {
    isWaitingToSave = false
    quietly(save)
  }, SAVE_MS).unref()
}

/** The app matters more than the report. */
function quietly(action: () => void): void {
  try {
    action()
  } catch {
    // The folder can be gone, when the command has already ended.
  }
}
