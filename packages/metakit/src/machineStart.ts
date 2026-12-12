/**
 * Checking a machine's start. Its own module so `machine.ts` and the phase
 * readers it re-exports (`machinePhaseGraph.ts`) both import it, and neither
 * imports the other.
 */
import { Option, Result, Schema, SchemaIssue } from 'effect'
import type { Machine } from './machineTypes.js'

/** `value` itself where it satisfies the Schema's type side and every check on it; otherwise a throw naming `label` and the failing field. */
export const checkedState = <State>(
  schema: Schema.Codec<State, unknown, unknown, unknown>,
  value: State,
  label: string,
): State => {
  const decoded = Schema.decodeUnknownResult(Schema.toType(schema))(value)
  if (Result.isSuccess(decoded)) return value
  const { issues } = SchemaIssue.makeFormatterStandardSchemaV1()(decoded.failure.issue)
  const failed = issues
    .map(({ path, message }) => `${path?.map(String).join('.') || '(the state)'}: ${message}`)
    .join('; ')
  throw new Error(`[metakit] ${label} is not a state of the machine: ${failed}`)
}

/**
 * The states a reader that needs somewhere to begin (reachability, a walk)
 * starts from: `from`, each checked as `Machine.make` checks `start`, else the
 * machine's `start`. A machine with neither is refused, naming `reader`.
 */
export const startsOf = <State>(
  machine: Pick<Machine<State, never>, 'stateSchema' | 'start'>,
  reader: string,
  from?: ReadonlyArray<State>,
): ReadonlyArray<State> => {
  if (from === undefined) {
    return Option.match(machine.start, {
      onNone: () => {
        throw new Error(
          `[metakit] ${reader} needs a start: the machine has no start; give Machine.make a start, or pass from`,
        )
      },
      onSome: start => [start],
    })
  }
  if (from.length === 0) {
    throw new Error(`[metakit] ${reader} from is empty: it needs at least one state`)
  }
  return from.map((state, index) =>
    checkedState(machine.stateSchema, state, `${reader} from[${index}]`),
  )
}
