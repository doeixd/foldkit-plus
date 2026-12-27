/**
 * What a Remote server answers past without telling the caller why: a failure
 * on its side it answered "Internal error", a committed mutation whose answer,
 * its read or its live publish failed, and a client's time it would not take. Each is
 * reported through `Diagnostics.report`, so a host's log (a Worker's
 * `wrangler tail`) shows it by default.
 */
import { Cause, Effect } from 'effect'
import { Diagnostics, type Diagnostic } from 'foldkit-remote'

const source = 'foldkit-remote-server'

/**
 * A failure on this side, answered "Internal error": a defect, or a Source's
 * failure it did not write for its caller (`RemoteServer.tell`). The caller is
 * told `incident` and nothing of the cause.
 */
export interface ServerDefect extends Diagnostic {
  readonly _tag: 'ServerDefect'
  readonly cause: Cause.Cause<unknown>
  /** The id the caller was answered with, to find this report by. */
  readonly incident: string
  /** What was being answered: `read Note`, `query Notes`, `mutate SaveNote`, `live Note`; `request` where no handler was reached. */
  readonly during: string
}

/**
 * A mutation that committed, answered without the read of the rows it names or
 * of a list it was asked for: the client reads them again.
 */
export interface AnswerUnread extends Diagnostic {
  readonly _tag: 'AnswerUnread'
  readonly mutation: string
  /** Why the read failed. */
  readonly reason: string
}

/**
 * A mutation that committed and answered with a value that is not its
 * `Output`: the client is told that it applied, and nothing of the answer.
 */
export interface AnswerUnsent extends Diagnostic {
  readonly _tag: 'AnswerUnsent'
  readonly mutation: string
  /** What its `Output` says of the value, which it may quote. */
  readonly cause: Cause.Cause<unknown>
}

/** A mutation that committed, whose live publish failed: live subscribers do not hear it. */
export interface PublishFailed extends Diagnostic {
  readonly _tag: 'PublishFailed'
  readonly mutation: string
  readonly cause: Cause.Cause<unknown>
}

/**
 * A write sent at a time further from this server's clock than its
 * `clockSkew`: the server wrote its own time instead, so what the client
 * predicted of it is off until the answer lands.
 */
export interface ClockSkewed extends Diagnostic {
  readonly _tag: 'ClockSkewed'
  readonly mutation: string
  /** The client's time, in milliseconds since the epoch. */
  readonly sent: number
  /** This server's clock when it read the write, which it wrote instead. */
  readonly own: number
  /** The bound, in milliseconds. */
  readonly bound: number
}

/**
 * A read the server judged public answered otherwise for who asked than for
 * the visitor (`serveFetch`'s `cache.check`): its declaration or a source's
 * `read` depends on who asks, so it must not be cached. The asker was given
 * their own answer.
 */
export interface CachedReadDiffers extends Diagnostic {
  readonly _tag: 'CachedReadDiffers'
  /** The request, as the JSON it was sent as. */
  readonly request: string
}

/** Every diagnostic a Remote server reports. */
export type RemoteServerDiagnostic =
  | ServerDefect
  | AnswerUnread
  | AnswerUnsent
  | PublishFailed
  | ClockSkewed
  | CachedReadDiffers

/** What a caller reads of a failure on this side, whatever broke. */
const INTERNAL_ERROR = 'Internal error'

/**
 * 64 random bits as hex, short enough to quote. `getRandomValues` exists
 * where `randomUUID` does not: a server run in a page over plain HTTP.
 */
const mintIncident = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('')

/** What a caller is told of a failure on this side: that there was one, and the id it was reported under. */
export interface InternalFailure {
  readonly message: string
  readonly incident: string
}

/**
 * Reports `cause` as a `ServerDefect` and answers what its caller is told
 * instead: the one place a failure on this side becomes words for a caller.
 */
export const internalFailure = (
  during: string,
  cause: Cause.Cause<unknown>,
): Effect.Effect<InternalFailure> =>
  Effect.suspend(() => {
    const incident = mintIncident()
    const defect: ServerDefect = {
      _tag: 'ServerDefect',
      source,
      level: 'error',
      message: `incident ${incident}: ${during} failed on this side. No caller is told more of it than this id.\n${Cause.pretty(cause)}`,
      cause,
      incident,
      during,
    }
    return Effect.as(Diagnostics.report(defect), { message: INTERNAL_ERROR, incident })
  })

export const answerUnread = (mutation: string, reason: string): AnswerUnread => ({
  _tag: 'AnswerUnread',
  source,
  level: 'warning',
  message: `${mutation} committed, but reading its answer failed (${reason}): the client reads what it lacks again.`,
  mutation,
  reason,
})

export const answerUnsent = (mutation: string, cause: Cause.Cause<unknown>): AnswerUnsent => ({
  _tag: 'AnswerUnsent',
  source,
  level: 'error',
  message: `${mutation} committed, but part of what it answered cannot be sent (an output its Output does not take, or a row's value the wire cannot hold), so the client is told of it without that part\n${Cause.pretty(cause)}`,
  mutation,
  cause,
})

export const publishFailed = (mutation: string, cause: Cause.Cause<unknown>): PublishFailed => ({
  _tag: 'PublishFailed',
  source,
  level: 'error',
  message: `${mutation} committed, but its live publish failed, so live subscribers do not hear it\n${Cause.pretty(cause)}`,
  mutation,
  cause,
})

export const clockSkewed = (
  facts: Pick<ClockSkewed, 'mutation' | 'sent' | 'own' | 'bound'>,
): ClockSkewed => ({
  _tag: 'ClockSkewed',
  source,
  level: 'warning',
  message: `${facts.mutation} was sent at ${facts.sent}, ${Math.abs(facts.sent - facts.own)} ms from this server's clock (${facts.own}), past its clockSkew of ${facts.bound} ms: it was written at the server's time, so the client's prediction of it moves when the answer lands. The client's clock is off, or the request waited that long.`,
  ...facts,
})

export const cachedReadDiffers = (request: string): CachedReadDiffers => ({
  _tag: 'CachedReadDiffers',
  source,
  level: 'error',
  message: `a read judged public was answered otherwise for who asked than for a visitor, so it is not the same for everyone and must not be cached; find what in its sources depends on who asks: ${request}`,
  request,
})
