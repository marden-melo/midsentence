import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cases, cli, execute, lineOf, midsentence, run } from './helpers.ts'

const STREAMS = ['openai chat stream', 'openai responses stream', 'anthropic stream', 'ollama']
const ALL = [
  ...['openai chat', 'openai responses', 'anthropic', 'ai sdk', 'ai sdk stream'],
  ...['gemini', 'gemini stream', 'axios', ...STREAMS],
]

describe('midsentence', { concurrency: 4 }, () => {
  for (const name of ALL) {
    it(`finds an answer that got to the limit: ${name}`, async () => {
      const { report, finding, code, seen } = await run(name, 'limit')
      assert.equal(seen!.status, 200)
      assert.equal(report.answers, 1)
      assert.equal(report.findings.length, 1)
      assert.equal(finding!.problem, 'limit')
      assert.equal(finding!.model, 'pretend-1')
      assert.equal(finding!.verdict, 'used')
      assert.equal(finding!.characters, 62)
      assert.deepEqual(finding!.reactions, [
        { kind: 'answered', route: 'GET /report', status: 200 },
      ])
      assert.equal(code, 1)
    })

    it(`says nothing of a whole answer: ${name}`, async () => {
      const { report, code } = await run(name, 'complete')
      assert.equal(report.answers, 1)
      assert.deepEqual(report.findings, [])
      assert.equal(code, 0)
    })
  }

  for (const name of STREAMS) {
    it(`finds a stream that ended without an ending: ${name}`, async () => {
      const { finding, code } = await run(name, 'dropped')
      assert.equal(finding!.problem, 'dropped')
      assert.equal(finding!.verdict, 'used')
      assert.equal(code, 1)
    })
  }

  for (const [ending, name] of [
    ['refused', 'openai chat'],
    ['refused', 'openai responses'],
    ['refused', 'anthropic'],
    ['refused', 'gemini'],
    ['empty', 'openai chat'],
    ['empty', 'openai responses'],
    ['empty', 'anthropic'],
  ] as const) {
    it(`finds an answer that is ${ending}: ${name}`, async () => {
      const { finding } = await run(name, ending)
      assert.equal(finding!.problem, ending)
    })
  }

  for (const [name, ending] of [
    ['runs the tool', 'limit'],
    ['runs the tool of anthropic', 'limit'],
    ['runs the tool of anthropic', 'dropped'],
  ] as const) {
    it(`sees that the app ran a tool with half of the arguments: ${name}, ${ending}`, async () => {
      const { report, finding, code } = await run(name, ending, 'tool')
      assert.equal(report.answers, 2)
      assert.equal(finding!.tool, 'save_note')
      assert.deepEqual(finding!.reactions, [{ kind: 'ran-tool', tool: 'save_note' }])
      assert.equal(code, 1)
      assert.deepEqual((await run(name, 'complete', 'tool')).report.findings, [])
    })
  }

  it('sees that the app put it in another question', async () => {
    const { finding, code } = await run('sends it on', 'limit')
    assert.deepEqual(finding!.reactions, [{ kind: 'sent-on', model: 'gpt' }])
    assert.equal(finding!.place, lineOf('openai.chat.completions.create({ ...chat, ...body })'))
    assert.equal(code, 1)
  })

  for (const [name, kind, reaction] of [
    ['fine: tells the model that the tool failed', 'tool', 'told-model'],
    ['fine: marks the result of the tool as an error', 'tool', 'told-model'],
    ['agent of the ai sdk', 'tool', 'told-model'],
    ['fine: asks to go on', 'text', 'asked-again'],
    ['fine: tells its client', 'text', 'told-client'],
    ['fine: tells its client, compressed', 'text', 'told-client'],
    ['fine: answers with an error', 'text', 'failed'],
  ] as const) {
    it(`accuses nobody when the app noticed: ${name}`, async () => {
      const { finding, code } = await run(name, 'limit', kind)
      assert.equal(finding!.problem, 'limit')
      assert.equal(finding!.verdict, 'handled')
      assert.equal(finding!.reactions[0]!.kind, reaction)
      assert.equal(code, 0)
    })
  }

  it('does not take the words of the model for words of the app', async () => {
    const { finding, code } = await run('openai chat', 'limit', 'words')
    assert.equal(finding!.verdict, 'used')
    assert.equal(code, 1)
  })

  it('does not mix clients that ask the same at the same time', async () => {
    const { report } = await run('two clients at once', 'limit')
    const found = report.findings.map(({ route, verdict }) => `${route} ${verdict}`)
    assert.deepEqual(found.sort(), ['GET /other used', 'GET /report used'])
  })

  it('says nothing when the app stops reading on its own', async () => {
    const { report, code } = await run('fine: stops reading', 'limit')
    assert.deepEqual(report.findings, [])
    assert.equal(code, 2)
  })

  it('does not know what a program without clients did, and fails with --strict', async () => {
    const { finding, code } = await run('script', 'limit')
    assert.equal(finding!.verdict, 'unknown')
    assert.equal(finding!.route, null)
    assert.equal(code, 0)
    assert.equal((await run('script', 'limit', 'text', ['--strict'])).code, 1)
  })

  it('lowers the limit of each question with --cut', async () => {
    const limits: [string, (asked: Record<string, unknown>) => unknown, number][] = [
      ['openai chat', (asked) => asked.max_tokens, 30],
      ['openai chat stream', (asked) => asked.max_tokens, 30],
      ['openai responses', (asked) => asked.max_output_tokens, 30],
      ['anthropic', (asked) => asked.max_tokens, 30],
      ['ai sdk', (asked) => asked.max_tokens, 30],
      ['gemini', (asked) => (asked.generationConfig as Record<string, number>).maxOutputTokens, 30],
      ['ollama', (asked) => (asked.options as Record<string, number>).num_predict, 30],
    ]
    for (const [name, limitOf, expected] of limits) {
      const { seen, finding } = await run(name, 'limit', 'text', ['--cut', '30'])
      assert.equal(limitOf(seen!.asked), expected, name)
      assert.equal(finding!.limit, expected, name)
      // All the rest is the same.
      assert.match(JSON.stringify(seen!.asked), /Summarize March/)
    }
  })

  it('ends the streams with --drop, and the app does not get the ending', async () => {
    for (const name of STREAMS) {
      const { finding, seen } = await run(name, 'complete', 'text', ['--drop', '1'])
      assert.equal(finding!.problem, 'dropped', name)
      assert.ok(seen!.text.length < 62, name)
      // A short stream also loses its ending.
      const short = await run(name, 'complete', 'text', ['--drop', '100'])
      assert.equal(short.finding!.problem, 'dropped', name)
    }
  })

  it('says when it could not change a question', async () => {
    const { report, stderr } = await run('axios', 'complete', 'text', ['--cut', '5'])
    assert.equal(report.unchanged, 1)
    assert.match(stderr, /1 of the questions could not be changed/)
  })

  it('accepts what is in --allow', async () => {
    for (const part of ['GET /report', 'cases.mjs', 'pretend-1']) {
      const { report, code } = await run('openai chat', 'limit', 'text', ['--allow', part])
      assert.deepEqual(report.findings, [])
      assert.equal(code, 0)
    }
    assert.equal((await run('openai chat', 'limit', 'text', ['--allow', 'other'])).code, 1)
  })

  it('never writes what the model or the person said', async () => {
    const { report } = await run('sends it on', 'limit')
    assert.doesNotMatch(JSON.stringify(report), /Revenue|Summarize/)
  })

  it('prints what the README shows', async () => {
    const [bad, good] = await Promise.all(
      ['summary', 'fixed'].map((name) => midsentence(['--cut', '7'], [`examples/${name}.js`])),
    )
    assert.equal(bad!.stdout, '200: Revenue fell 4%. The report is ready.\n')
    assert.match(
      bad!.stderr,
      /Used as if it were complete\n {2}GET \/summary {2}pretend-1 got to the limit of 7 tokens, after 37 characters\n {4}the app answered 200 to its client, with no sign of it\n {4}asked at examples\/summary\.js:9/,
    )
    assert.equal(bad!.code, 1)
    assert.equal(good!.stdout, '502: The summary is not complete. Try again.\n')
    assert.match(good!.stderr, /Not complete, and the app noticed/)
    assert.equal(good!.code, 0)
  })

  it('keeps the exit code of the command, and says when there was no answer', async () => {
    assert.equal((await midsentence([], ['-e', 'process.exit(7)'])).code, 7)
    const { code, stderr } = await midsentence([], ['-e', '0'])
    assert.equal(code, 2)
    assert.match(stderr, /got no answer from an AI/)
  })

  it('explains what is wrong with the options', async () => {
    const runs = await Promise.all([
      execute([cli]),
      execute([cli, '--cut', 'some', '--', 'node']),
      execute([cli, '--drop', '0', '--', 'node']),
      execute([cli, '--what', '--', 'node']),
      execute([cli, '--', 'no-such-command-here']),
    ])
    assert.deepEqual(
      runs.map(({ code }) => code),
      [2, 2, 2, 2, 127],
    )
    assert.match(runs[1]!.stderr, /--cut needs a number such as 30, and got "some"/)
  })

  it('does not change what the app sees', async () => {
    const [alone, watched] = await Promise.all([
      execute(['test/apps/same.mjs']),
      midsentence([], ['test/apps/same.mjs']),
    ])
    assert.equal(alone.code, 0)
    assert.ok(alone.stdout.length > 200)
    assert.equal(watched.stdout, alone.stdout)
    assert.ok(cases)
  })
})
