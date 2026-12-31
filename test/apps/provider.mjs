// Speaks as the APIs of AI models do. The address says how the answer has to end:
// /limit/text/v1/chat/completions, /dropped/tool/v1/messages...
import { once } from 'node:events'
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'

export const TEXT = 'Revenue fell 4% in March. Do not publish this before the board'
/** The model can also use the words that say that something is missing. */
const WORDS = 'The "incomplete" report:\ntry again after the board'
const INPUT = '{"text":"Revenue fell 4%. Do not publi'
const WHOLE = '{"text":"Revenue fell 4%."}'
const model = 'pretend-1'

const REASONS = {
  chat: { limit: 'length', refused: 'content_filter', complete: 'stop', empty: 'stop' },
  messages: { limit: 'max_tokens', refused: 'refusal', complete: 'end_turn', empty: 'end_turn' },
  gemini: { limit: 'MAX_TOKENS', refused: 'SAFETY', complete: 'STOP', empty: 'STOP' },
  ollama: { limit: 'length', complete: 'stop', empty: 'stop' },
}

const makers = {
  chat(ending, kind, text, input) {
    const reason = kind === 'tool' && ending === 'complete' ? 'tool_calls' : REASONS.chat[ending]
    const call = (part, more) => ({
      index: 0,
      ...more,
      function: { ...more?.function, arguments: part },
    })
    const start = { id: 'call_1', type: 'function', function: { name: 'save_note' } }
    const head = { id: 'c1', object: 'chat.completion.chunk', created: 1, model }
    const piece = (delta, finish_reason = null) => ({
      ...head,
      choices: [{ index: 0, delta, finish_reason }],
    })
    const pieces =
      kind === 'tool'
        ? [
            piece({ role: 'assistant', tool_calls: [call('', start)] }),
            ...halves(input).map((half) => piece({ tool_calls: [call(half)] })),
          ]
        : [
            piece({ role: 'assistant', content: '' }),
            ...halves(text).map((content) => piece({ content })),
          ]
    if (reason) pieces.push(piece({}, reason))
    const message =
      kind === 'tool'
        ? { role: 'assistant', content: null, tool_calls: [call(input, start)] }
        : { role: 'assistant', content: text }
    return {
      whole: {
        ...head,
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason: reason }],
      },
      pieces,
      last: ending === 'dropped' ? '' : 'data: [DONE]\n\n',
    }
  },

  responses(ending, kind, text, input) {
    const item =
      kind === 'tool'
        ? {
            id: 'f1',
            type: 'function_call',
            call_id: 'call_1',
            name: 'save_note',
            arguments: input,
          }
        : {
            id: 'm1',
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text, annotations: [] }],
          }
    const isCut = ending === 'limit' || ending === 'refused'
    const response = {
      ...{
        id: 'r1',
        object: 'response',
        created_at: 1,
        model,
        output: ending === 'empty' ? [] : [item],
      },
      status: isCut ? 'incomplete' : 'completed',
      incomplete_details: isCut
        ? { reason: ending === 'limit' ? 'max_output_tokens' : 'content_filter' }
        : null,
    }
    const delta =
      kind === 'tool' ? 'response.function_call_arguments.delta' : 'response.output_text.delta'
    const place = { output_index: 0, item_id: item.id, content_index: 0 }
    const empty = kind === 'tool' ? { ...item, arguments: '' } : { ...item, content: [] }
    const pieces = [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: empty },
      ...halves(kind === 'tool' ? input : text).map((half) => ({
        type: delta,
        ...place,
        delta: half,
      })),
    ]
    if (ending !== 'dropped') pieces.push({ type: `response.${response.status}`, response })
    return { whole: response, pieces, last: '' }
  },

  messages(ending, kind, text, input) {
    const reason = kind === 'tool' && ending === 'complete' ? 'tool_use' : REASONS.messages[ending]
    const block =
      kind === 'tool'
        ? { type: 'tool_use', id: 'call_1', name: 'save_note', input: {} }
        : { type: 'text', text: '' }
    const usage = { input_tokens: 1, output_tokens: 1 }
    const message = {
      id: 'm1',
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      usage,
    }
    const pieces = [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: block },
      ...halves(kind === 'tool' ? input : text).map((half) => ({
        type: 'content_block_delta',
        index: 0,
        delta:
          kind === 'tool'
            ? { type: 'input_json_delta', partial_json: half }
            : { type: 'text_delta', text: half },
      })),
    ]
    if (reason) {
      pieces.push(
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage },
        { type: 'message_stop' },
      )
    }
    const content = kind === 'tool' ? [block] : text ? [{ type: 'text', text }] : []
    return { whole: { ...message, content, stop_reason: reason }, pieces, last: '' }
  },

  gemini(ending, kind, text) {
    const finishReason = REASONS.gemini[ending]
    const piece = (part, more) => ({
      modelVersion: model,
      candidates: [{ content: { role: 'model', parts: [{ text: part }] }, ...more }],
    })
    const [first, second] = halves(text)
    return {
      whole: piece(text, { finishReason }),
      pieces: [piece(first), piece(second, { finishReason })],
      last: '',
    }
  },

  ollama(ending, kind, text) {
    const piece = (content, more) => ({
      model,
      message: { role: 'assistant', content },
      done: false,
      ...more,
    })
    const done = { done: true, done_reason: REASONS.ollama[ending] }
    const pieces = halves(text).map((half) => piece(half))
    if (ending !== 'dropped') pieces.push(piece('', done))
    return { whole: piece(text, done), pieces, last: '' }
  },
}

const halves = (text) => [text.slice(0, text.length / 2), text.slice(text.length / 2)]

/** The questions that came, to see what --cut did to them. */
export const questions = []

export async function startProvider() {
  const server = createServer(async (request, response) => {
    const body = await json(request)
    questions.push(body)
    const { pathname } = new URL(request.url, 'http://x')
    const [, ending, kind] = pathname.split('/')
    const api = pathname.endsWith('/chat/completions')
      ? 'chat'
      : pathname.endsWith('/responses')
        ? 'responses'
        : pathname.endsWith('/messages')
          ? 'messages'
          : pathname.endsWith('/api/chat')
            ? 'ollama'
            : 'gemini'
    // The second question of a conversation always gets a whole answer.
    const isSecond =
      JSON.stringify(body).includes('call_1') || /AGAIN|Translate/.test(JSON.stringify(body))
    const real = isSecond ? 'complete' : ending
    const text = real === 'empty' ? '' : isSecond ? 'All good.' : kind === 'words' ? WORDS : TEXT
    const input = real === 'complete' ? WHOLE : INPUT
    const { whole, pieces, last } = makers[api](real, isSecond ? 'text' : kind, text, input)
    if (!body.stream && !pathname.includes('stream')) {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify(whole))
      return
    }
    const isLines = api === 'ollama'
    response.setHeader('content-type', isLines ? 'application/x-ndjson' : 'text/event-stream')
    for (const piece of pieces) {
      const event = api === 'messages' || api === 'responses' ? `event: ${piece.type}\n` : ''
      response.write(
        isLines ? `${JSON.stringify(piece)}\n` : `${event}data: ${JSON.stringify(piece)}\n\n`,
      )
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    response.end(last)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return `http://127.0.0.1:${server.address().port}`
}
