/** The folder where the processes of the app write what they see. */
export const DIR_VARIABLE = 'MIDSENTENCE_DIR'
/** The most tokens that each answer may have, if asked for. */
export const CUT_VARIABLE = 'MIDSENTENCE_CUT'
/** After how many pieces to end each stream, if asked for. */
export const DROP_VARIABLE = 'MIDSENTENCE_DROP'

export interface Frame {
  file: string
  line: number
  column: number
}

/**
 * - `limit`: it got to the most tokens that it could have.
 * - `dropped`: the stream ended without saying that the answer had ended.
 * - `refused`: the model or a filter stopped it.
 * - `empty`: it ended well, and there is nothing in it.
 */
export type Problem = 'limit' | 'dropped' | 'refused' | 'empty'

/** What the app did after an answer that is not whole. */
export type Reaction =
  /** It ran a tool with arguments that had not ended. */
  | { kind: 'ran-tool'; tool: string }
  /** It put the answer in the question of another call. */
  | { kind: 'sent-on'; model: string }
  /** Its own client got a good response that says nothing about it. */
  | { kind: 'answered'; route: string; status: number }
  | { kind: 'told-model'; tool: string }
  | { kind: 'asked-again' }
  | { kind: 'told-client'; route: string }
  | { kind: 'failed'; route: string; status: number }

/** With these, an answer that is not whole passed for a good one. */
export const isBad = ({ kind }: Reaction) =>
  kind === 'ran-tool' || kind === 'sent-on' || kind === 'answered'

/** An answer of an AI that is not whole. */
export interface Answer {
  problem: Problem
  model: string
  host: string
  /** The limit that the app asked for, or null when it did not. */
  limit: number | null
  /** How many characters of text came. */
  characters: number
  /** The tool that it was asking for when it stopped. */
  tool: string | null
  /** The line of the app that asked. */
  place: string | null
  /** The request that the app was answering, such as `POST /chat`. */
  route: string | null
  reactions: Reaction[]
}

/** What a process or a worker thread writes. */
export interface Notes {
  pid: number
  node: string
  /** How many answers were read until the end. */
  answers: number
  /** Requests that --cut or --drop could not change. */
  unchanged: number
  problems: Answer[]
}
