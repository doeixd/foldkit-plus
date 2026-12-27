/**
 * A failure on the server's side as each side has it: reported whole there, and one
 * fixed sentence with an id to the caller. It stands beside the wire because Effect
 * RPC encodes an answer after the handler has given it, so an answer that does not
 * encode is met by the wire's own Schemas (`serverDefect`).
 */
import { Cause, Effect, Schema, SchemaGetter } from 'effect'
import { Diagnostics, type Diagnostic } from 'foldkit-surface'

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
  /** What was being answered: `read Note`, `query Notes`, `mutate SaveNote`, `live Note`; `request` where no handler was reached. An answer Effect RPC could not encode has the operation alone: `read`. */
  readonly during: string
}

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

/** A server's failure as a client's defect: `clientLayer` fails the call with it, as the call's own error. */
export class ReportedDefect implements InternalFailure {
  readonly message: string
  readonly incident: string
  constructor(said: InternalFailure) {
    this.message = said.message
    this.incident = said.incident
  }
}

/**
 * The `defect` Schema of an RPC: an answer that does not encode is reported on the
 * server and tells the client nothing of why. Effect's own sends the reason.
 */
export const serverDefect = (during: string) =>
  Schema.Struct({ message: Schema.String, incident: Schema.String }).pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transform((said): unknown => new ReportedDefect(said)),
      encode: SchemaGetter.transformEffect((defect: unknown) =>
        internalFailure(during, Cause.die(defect)),
      ),
    }),
  )
