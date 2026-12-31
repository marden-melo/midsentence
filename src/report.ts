import type { Escape } from './escapes.ts'
import { isBad, type Answer, type Notes } from './evidence.ts'

/**
 * - `used`: the app went on as if the answer were whole.
 * - `handled`: it noticed.
 * - `unknown`: nothing shows what it did.
 */
export type Verdict = 'used' | 'handled' | 'unknown'

export interface Finding extends Answer {
  verdict: Verdict
  times: number
}

export interface Report {
  node: string
  /** How many answers of AI models the app got. */
  answers: number
  /** How many could not be changed by --cut or --drop. */
  unchanged: number
  findings: Finding[]
  unwatched: Escape[]
}

export function verdictOf({ reactions }: Answer): Verdict {
  if (reactions.some(isBad)) return 'used'
  return reactions.length ? 'handled' : 'unknown'
}

export function createReport(
  notes: Notes[],
  { allowed, unwatched }: { allowed: string[]; unwatched: Escape[] },
): Report {
  const findings = new Map<string, Finding>()
  for (const answer of notes.flatMap(({ problems }) => problems)) {
    const names = [answer.route, answer.place, answer.model, answer.tool]
    if (allowed.some((part) => names.some((name) => name?.includes(part)))) continue
    const { characters, ...same } = answer
    const key = JSON.stringify(same)
    const known = findings.get(key)
    if (known) {
      known.times++
      known.characters = Math.max(known.characters, characters)
    } else findings.set(key, { ...answer, verdict: verdictOf(answer), times: 1 })
  }
  const sum = (name: 'answers' | 'unchanged') => notes.reduce((all, one) => all + one[name], 0)
  return {
    node: notes[0]?.node ?? process.versions.node,
    answers: sum('answers'),
    unchanged: sum('unchanged'),
    findings: [...findings.values()],
    unwatched,
  }
}
