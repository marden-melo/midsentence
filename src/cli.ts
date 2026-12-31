#!/usr/bin/env node
import { constants } from 'node:os'
import { parseArgs } from 'node:util'
import { CUT_VARIABLE, DIR_VARIABLE, DROP_VARIABLE } from './evidence.ts'
import { formatReport, formatUnwatched } from './format.ts'
import { findScriptThatReplacesOptions, withPreload } from './node-options.ts'
import { Notebook } from './notes.ts'
import { createReport, type Finding, type Report } from './report.ts'
import { CommandNotFound, run, type Ending } from './run.ts'
import { NEEDED, isSupported } from './supported.ts'
import { version } from './version.ts'

const HELP = `
  Runs a Node.js app and shows the AI answers that ended in the middle, and what the app did
  with them.

  Usage
    midsentence [options] -- <command>

  Options
    --cut <tokens>    make every answer end in the middle: lower the limit of each question to
                      this many tokens. The model really stops there
    --drop <pieces>   end every stream after this many pieces, as when a connection is lost
    --allow <text>    what may be cut: a part of a route, a file, a model or a tool, such as
                      POST /title. Can be repeated
    --strict          also fail when nothing shows what the app did
    --json            print the report as JSON. What the command prints then goes to stderr
    -h, --help        show this
    -v, --version     show the version

  Exit code: the one of your command. If it is 0, then 1 when an answer was used as if it were
  complete and 2 when there was no answer or midsentence could not watch a process.
`

const OPTIONS = {
  cut: { type: 'string' },
  drop: { type: 'string' },
  allow: { type: 'string', multiple: true },
  strict: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const

class UsageError extends Error {}

const say = (message: string) => process.stderr.write(`midsentence: ${message}\n`)

async function main(args: string[]): Promise<number> {
  const [own, [program, ...rest]] = split(args)
  const options = readOptions(own)
  if (options.help) return (console.log(HELP), 0)
  if (options.version) return (console.log(version), 0)
  const { node } = process.versions
  if (!isSupported(node)) throw new UsageError(`This is Node.js ${node}. It needs ${NEEDED}.`)
  if (!program) throw new UsageError('Say what to run, as in: midsentence -- npm test')

  const command: [string, ...string[]] = [program, ...rest]
  const script = findScriptThatReplacesOptions(command, process.cwd())
  if (script !== undefined) {
    say(
      `the "${script}" script in package.json replaces NODE_OPTIONS, so what it runs is not ` +
        'watched. Start the value with $NODE_OPTIONS to fix it.',
    )
  }

  const { ending, report, failure } = await watch(command, {
    cut: readNumber('--cut', options.cut),
    drop: readNumber('--drop', options.drop),
    allowed: options.allow ?? [],
    quietStdout: options.json,
  })
  const code = codeOf(ending)
  if (failure) say(`a process of the app could not be watched: ${failure}`)
  if (report.unchanged) {
    say(
      `${report.unchanged} of the questions could not be changed, because they were not made ` +
        'with fetch or the answer is not a stream.',
    )
  }
  if (options.json) console.log(JSON.stringify(report, null, 2))
  if (!report.answers) {
    say('the app got no answer from an AI, so there is nothing to say. Use it while it runs.')
    if (report.unwatched.length) console.error(`\n${formatUnwatched(report.unwatched)}`)
    return code || 2
  }
  const color = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR
  if (!options.json) console.error(`\n${formatReport(report, { color })}`)
  const isWrong = ({ verdict }: Finding) =>
    verdict === 'used' || (options.strict && verdict === 'unknown')
  // What is missing in the report can't pass for a good result.
  return code || (report.findings.some(isWrong) ? 1 : failure || report.unwatched.length ? 2 : 0)
}

function readNumber(name: string, text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  if (!/^[1-9]\d*$/.test(text)) {
    throw new UsageError(`${name} needs a number such as 30, and got "${text}".`)
  }
  return Number(text)
}

interface Watched {
  ending: Ending
  report: Report
  failure: string | undefined
}

interface WatchOptions {
  cut: number | undefined
  drop: number | undefined
  allowed: string[]
  quietStdout: boolean | undefined
}

async function watch(
  command: readonly [string, ...string[]],
  { cut, drop, allowed, quietStdout = false }: WatchOptions,
): Promise<Watched> {
  const notebook = new Notebook()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: withPreload(process.env.NODE_OPTIONS),
    [DIR_VARIABLE]: notebook.folder,
    [CUT_VARIABLE]: String(cut ?? ''),
    [DROP_VARIABLE]: String(drop ?? ''),
  }
  try {
    const ending = await run(command, env, { quietStdout })
    const notes = await notebook.readLast()
    const report = createReport(notes, { allowed, unwatched: notebook.escapes() })
    return { ending, report, failure: notebook.failure() }
  } finally {
    notebook.remove()
  }
}

const codeOf = ({ code, signal }: Ending) => code ?? 128 + (signal ? constants.signals[signal] : 0)

/** Everything after `--`, or after the first word that is not an option, is the command. */
function split(args: string[]): [own: string[], command: string[]] {
  let index = 0
  while (index < args.length) {
    const word = args[index]!
    if (word === '--') return [args.slice(0, index), args.slice(index + 1)]
    if (!word.startsWith('-')) break
    const option = OPTIONS[word.slice(2) as keyof typeof OPTIONS]
    index += option?.type === 'string' ? 2 : 1
  }
  return [args.slice(0, index), args.slice(index)]
}

function readOptions(args: string[]) {
  try {
    return parseArgs({ args, options: OPTIONS }).values
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  // The system refused something, such as the temporary folder.
  const isOfSystem = error instanceof Error && 'syscall' in error
  if (!(error instanceof UsageError || error instanceof CommandNotFound || isOfSystem)) throw error
  say(error.message)
  if (error instanceof UsageError) console.error('See the options with: midsentence --help')
  process.exitCode = error instanceof CommandNotFound ? 127 : 2
}
