<img src="https://raw.githubusercontent.com/marden-melo/midsentence/main/assets/cover.webp" alt="A sentence that was cut: Revenue fell 4%. The report is ready. The rest, do not publish it before the board meets, is crossed out. Below it, the report of midsentence." width="100%">

# midsentence

Find the AI answers that ended in the middle, and see if your Node.js app used them as if they were complete.

[![CI](https://github.com/marden-melo/midsentence/actions/workflows/ci.yml/badge.svg)](https://github.com/marden-melo/midsentence/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/midsentence)](https://www.npmjs.com/package/midsentence)

[Português](https://github.com/marden-melo/midsentence/blob/main/README.pt-BR.md)

A model has a limit of tokens. When it gets there, it stops, even in the middle of a sentence or of the arguments of a tool. The call still ends with a 200, and the only sign is a field called `finish_reason` or `stop_reason`. If nobody reads it, half an answer passes for a whole one.

```sh
npx midsentence --cut 7 -- node examples/summary.js
```

[This small server](https://github.com/marden-melo/midsentence/blob/main/examples/summary.js) asks [a pretended model](https://github.com/marden-melo/midsentence/blob/main/examples/model.js) for a summary. The whole answer is "Revenue fell 4%. The report is ready. Do not publish it before the board meets." With the limit at 7 tokens:

```
200: Revenue fell 4%. The report is ready.

midsentence  Node.js 22.24.0, 1 AI answer

Used as if it were complete
  GET /summary  pretend-1 got to the limit of 7 tokens, after 37 characters
    the app answered 200 to its client, with no sign of it
    asked at examples/summary.js:9
```

The output is real. It reads well, it is a 200, and the warning is gone.

## Try it in your app

```sh
npx midsentence -- npm run dev
```

Nothing changes in your code. Use the app, stop it, and see which answers were not complete and what the app did next.

Limits are rare on your computer and common with real people, so make them happen:

```sh
npx midsentence --cut 30 -- npm run dev
```

`--cut` lowers the limit in each question, so the model that you already use really stops there. It is the true answer of the API, and it costs less than a normal one. `--drop 5` ends each stream after 5 pieces, as when a connection is lost on the way.

## What it finds

| The answer              | How it knows                                                             |
| ----------------------- | ------------------------------------------------------------------------ |
| got to the limit        | `length`, `max_tokens`, `max_output_tokens`, `MAX_TOKENS`...             |
| ended without an ending | The stream closed and never said why. Many apps take it as a normal end  |
| was refused or filtered | `content_filter`, `refusal`, `SAFETY`...                                 |
| is empty                | It ended well and has nothing, as when all the tokens went into thinking |

And what the app did with it, which is what matters:

- **Used as if it were complete:** it ran a tool with half of the arguments, put the text in a question to another model, or answered a 200 with no sign of the problem.
- **Not complete, and the app noticed:** it asked again, told the model that the tool failed, told its client, or answered with an error.
- **Nothing shows what the app did:** as in a script that has no clients.

## It happens to others

- [An app of chat saved half a note](https://github.com/lobehub/lobehub/issues/24584), ending in "Do NOT publish before the board me", and the model was told that it was saved.
- [A toolkit of agents wrote 16 of the 40 lines of a file](https://github.com/NVIDIA/NeMo-Agent-Toolkit/issues/2550) and printed "Done."
- [An agent ran `write_file` with empty arguments](https://github.com/NousResearch/hermes-agent/issues/6638), with no error.
- [A desktop app accepts cut summaries](https://github.com/janhq/jan/issues/9824) of the conversation and goes on from them.

## Fix it

Look at how the answer ended before you use it:

```js
const { choices } = await openai.chat.completions.create({ model, messages })
const [{ message, finish_reason }] = choices

if (finish_reason === 'length') {
  // Ask again with a higher limit, ask it to go on, or say that it is not complete.
}
```

| API              | Where                        | Whole when it is                          |
| ---------------- | ---------------------------- | ----------------------------------------- |
| OpenAI chat      | `choices[0].finish_reason`   | `stop` or `tool_calls`                    |
| OpenAI responses | `status`                     | `completed`                               |
| Anthropic        | `stop_reason`                | `end_turn`, `tool_use` or `stop_sequence` |
| Gemini           | `candidates[0].finishReason` | `STOP`                                    |
| Ollama           | `done_reason`                | `stop`                                    |
| Vercel AI SDK    | `finishReason`               | `stop` or `tool-calls`                    |

- **Never run a tool** if the answer was cut and its arguments are not valid JSON. Turning them into `{}` runs it with the default values.
- **In a stream,** if it ends and none of these came, it was dropped. It is not a normal end.

## Keep it fixed

It exits with 1 when an answer was used as if it were complete, so it can run your tests in CI.

| Option            |                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `--cut <tokens>`  | Lower the limit of each question to this many tokens                                                  |
| `--drop <pieces>` | End every stream after this many pieces                                                               |
| `--allow <text>`  | What may be cut: a part of a route, a file, a model or a tool, such as `POST /title`. Can be repeated |
| `--strict`        | Also fail when nothing shows what the app did                                                         |
| `--json`          | Print the report as JSON. What your command prints then goes to stderr                                |

| Exit code | Meaning                                                    |
| --------- | ---------------------------------------------------------- |
| `0`       | All the answers were complete, or the app noticed          |
| `1`       | An answer was used as if it were complete                  |
| `2`       | There was no answer, or midsentence could not watch it all |

If your command fails, its own exit code is kept.

## Tested with

The SDKs of OpenAI (chat and responses), Anthropic and Vercel AI, axios, and `fetch` with the formats of Gemini and Ollama, against a server that speaks as each one. Also Next.js 16.5 (`next dev` and `next start`), and Node.js 22.19 to 26.

Services that copy the addresses of these APIs, such as Azure OpenAI, OpenRouter, Groq and vLLM, are recognized by the address. I didn't test each one.

## Limits

- **"With no sign of it" is about words.** It looks for `finish_reason`, "truncated", "incomplete", "try again" and others in what the app answered, in English and Portuguese. If your app says it in another way, use `--allow`.
- **It doesn't judge the text.** A whole answer can also be wrong.
- **`--cut` and `--drop` only work with `fetch`,** which the SDKs above use. With axios and `node:http` it only watches. It says when it could not change a question.
- **With `--cut`, a model that thinks can spend all the tokens thinking,** and some APIs refuse a limit that is lower than the one for thinking.
- **It doesn't see** WebSockets, the realtime APIs, AWS Bedrock, or a model that runs inside of your process.
- **A process is not watched** if a script replaces `NODE_OPTIONS` or if it starts with an environment without it. The report lists them under `Not watched`.

It keeps the names of models and tools, places in your code, routes without ids, and counts. What people and models say is never written, and nothing is sent anywhere. It has no dependencies, and it is for development and tests.

It needs Node.js 22.19, 24 or newer.

## Contributing

[CONTRIBUTING.md](https://github.com/marden-melo/midsentence/blob/main/CONTRIBUTING.md) shows where things are. If midsentence accuses an app that had noticed, please open an issue: that is the bug that matters most here.

## Support

midsentence is free and will stay free. If it helped you, you can [support it on GitHub Sponsors](https://github.com/sponsors/marden-melo), from any country, or [through Mercado Pago](https://link.mercadopago.com.br/hangup) if you are in Brazil.

## License

[MIT](https://github.com/marden-melo/midsentence/blob/main/LICENSE)
