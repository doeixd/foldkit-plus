/** The current reader can share its descriptor snapshot. A pair of abstract
 * corners may also postpone the first call until both inputs are admitted.
 * A lookalike supplied from JavaScript has neither authority.
 */
import type { Copying } from './copyWalk.js'

type Ready = (invoke: () => unknown) => unknown

class Invocation {
  readonly #reads: Copying | undefined
  readonly #ready: Ready | undefined
  constructor(reads?: Copying, ready?: Ready) {
    this.#reads = reads
    this.#ready = ready
  }
  static is(value: unknown): value is Invocation {
    return typeof value === 'object' && value !== null && #reads in value
  }
  static reads(frame: Invocation): Copying | undefined {
    return frame.#reads
  }
  static run(frame: Invocation | undefined, invoke: () => unknown): unknown {
    const ready = frame === undefined ? undefined : frame.#ready
    return ready === undefined ? invoke() : ready(invoke)
  }
}

export type CallFrame = Invocation
export const atRead = (reads: Copying): CallFrame => new Invocation(reads)
export const whenAdmitted = (ready: Ready): CallFrame => new Invocation(undefined, ready)
export const readOf = Invocation.reads
export const runAdmitted = Invocation.run

export const isFrame = Invocation.is
