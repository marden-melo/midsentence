import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import type { Report } from '../src/report.ts'

export const root = fileURLToPath(new URL('..', import.meta.url))
export const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url))
export const cases = 'test/apps/cases.mjs'

export async function execute(args: string[], env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, NO_COLOR: '1', ...env },
  })
  child.stdin.end()
  const [stdout, stderr, code] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    new Promise<number | null>((resolve) => child.once('close', resolve)),
  ])
  return { stdout, stderr, code }
}

export const midsentence = (options: string[], command: string[]) =>
  execute([cli, ...options, '--', process.execPath, ...command])

interface Seen {
  status: number
  text: string
  asked: Record<string, unknown>
}

/** Runs one case, and gives the report and what the client of the app saw. */
export async function run(name: string, ending: string, kind = 'text', options: string[] = []) {
  const command = [cases, name, ending, kind]
  const { stdout, stderr, code } = await midsentence(['--json', ...options], command)
  if (!stdout) throw new Error(`There is no report. ${stderr}`)
  const seen = stderr.split('\n').find((line) => line.startsWith('{"status"'))
  const report = JSON.parse(stdout) as Report
  return {
    ...{ report, stderr, code, finding: report.findings[0] },
    seen: seen ? (JSON.parse(seen) as Seen) : undefined,
  }
}

/** Where a line of the cases is, by what is written in it. */
export function lineOf(mark: string): string {
  const lines = readFileSync(`${root}/${cases}`, 'utf8').split('\n')
  return `${cases}:${lines.findIndex((line) => line.includes(mark)) + 1}`
}
