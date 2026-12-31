import type { Escape } from './escapes.ts'
import type { Reaction } from './evidence.ts'
import type { Finding, Report, Verdict } from './report.ts'

interface FormatOptions {
  color?: boolean
}

export function formatReport(report: Report, { color = false }: FormatOptions = {}): string {
  const paint = painter(color)
  const { node, answers, findings, unwatched } = report
  const lines = [`${paint.bold('midsentence')}  Node.js ${node}, ${count(answers, 'AI answer')}`]
  const groups: [Verdict, string][] = [
    ['used', paint.red('Used as if it were complete')],
    ['unknown', paint.yellow('Not complete, and nothing shows what the app did about it')],
    ['handled', paint.green('Not complete, and the app noticed')],
  ]
  for (const [verdict, title] of groups) {
    const group = findings.filter((finding) => finding.verdict === verdict)
    if (!group.length) continue
    lines.push('', title)
    for (const finding of group) {
      const { route, times } = finding
      const start = route ? `${paint.bold(route)}  ` : ''
      lines.push(`  ${start}${describe(finding)}${times > 1 ? `, ${times} times` : ''}`)
      for (const reaction of finding.reactions) lines.push(`    ${explain(reaction)}`)
      if (finding.place) lines.push(`    ${paint.dim(whoAsked(finding.place))}`)
    }
  }
  if (!findings.length) lines.push('', paint.green('All the answers were complete.'))
  if (unwatched.length) lines.push('', formatUnwatched(unwatched, { color }))
  return lines.join('\n')
}

function describe({ problem, model, limit, characters, tool }: Finding): string {
  const after = characters ? ` after ${count(characters, 'character')}` : ''
  const where = tool ? `in the arguments of the tool ${tool}` : `${after.trim() || 'with no text'}`
  switch (problem) {
    case 'limit':
      return `${model} got to the limit${limit ? ` of ${count(limit, 'token')}` : ''}, ${where}`
    case 'dropped':
      return `the stream of ${model} ended without an ending, ${where}`
    case 'refused':
      return `${model} refused or was filtered${after}`
    case 'empty':
      return `${model} ended well and wrote nothing`
  }
}

function explain(reaction: Reaction): string {
  switch (reaction.kind) {
    case 'ran-tool':
      return `the app ran ${reaction.tool} with what had come of the arguments`
    case 'sent-on':
      return `the app put it in a question to ${reaction.model}`
    case 'answered':
      return `the app answered ${reaction.status} to its client, with no sign of it`
    case 'told-model':
      return `the app told the model that ${reaction.tool} did not work`
    case 'asked-again':
      return 'the app asked again'
    case 'told-client':
      return 'the answer of the app to its client says it'
    case 'failed':
      return `the app answered ${reaction.status} to its client`
  }
}

/** In a library, its name says more than the line. */
function whoAsked(place: string): string {
  const [, name] = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(place) ?? []
  return name ? `asked by ${name}` : `asked at ${place}`
}

export const formatUnwatched = (unwatched: Escape[], { color = false }: FormatOptions = {}) => {
  const width = Math.max(...unwatched.map(({ name }) => name.length))
  return [
    painter(color).yellow('Not watched, so their answers are not here'),
    ...unwatched.map(({ name, reason }) => `    ${name.padEnd(width)}  ${reason}`),
  ].join('\n')
}

const count = (number: number, what: string) => `${number} ${what}${number === 1 ? '' : 's'}`

function painter(color: boolean) {
  const paint = (code: number) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
  return {
    ...{ bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33) },
  }
}
