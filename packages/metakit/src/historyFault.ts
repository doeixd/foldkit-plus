/** What stops a run and is no decision of its machine: a fault of an implementation, or of the runner. */
import { Data } from 'effect'
import type { ForeignFault } from './implementationTable.js'

/**
 * A run met a fault of the implementations it was given: none for an
 * operation it called, one that threw, or one whose answer is outside the
 * operation's result Schema. That is no decision of the step's, so nothing
 * was recorded.
 */
export class ImplementationError extends Data.TaggedError('ImplementationError')<{
  readonly faults: ReadonlyArray<ForeignFault>
}> {
  override get message(): string {
    const each = this.faults.map(({ operation, fault }) => `${operation} (${fault})`)
    return `[metakit/history] an implementation did not answer, and nothing was recorded: ${each.join(', ')}`
  }
}

/** Error raised when a runner fails during `step`; `implementation` comes with the `faults` met. */
export class RunFailed extends Data.TaggedError('RunFailed')<{
  readonly reason: 'crashed' | 'invalid-answer' | 'internal' | 'implementation'
  readonly at: ReadonlyArray<string>
  readonly faults?: ReadonlyArray<ForeignFault>
}> {
  override get message(): string {
    const where = this.at.length === 0 ? 'root' : this.at.join('.')
    return `[metakit/history] runner failed (${this.reason}) at ${where}`
  }
}
