/**
 * Checking a machine's start. Its own module so `machine.ts` and the phase
 * readers it re-exports (`machinePhaseGraph.ts`) both import it, and neither
 * imports the other.
 */
import { Option, Result, Schema, SchemaIssue } from 'effect'
import type { Machine } from './machineTypes.js'
import { rebuiltType } from './schemaRebuild.js'
import { copying, isStop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import { formatPlace, type Segment } from './storedPath.js'
import { checkData, stopped, WholeFailure } from './wholeCheck.js'
import { precedes } from './wholeCheckPath.js'

/** One key of a path Effect's formatter gives. */
type Step = PropertyKey | { readonly key: PropertyKey }

const keyOf = (step: Step): PropertyKey => (typeof step === 'object' ? step.key : step)

/** Whether the path `a` comes before `b`: by its first key that differs (`precedes`), else the shorter. */
const before = (a: ReadonlyArray<Step>, b: ReadonlyArray<Step>): boolean => {
  for (let at = 0; at < a.length && at < b.length; at++) {
    if (precedes(keyOf(a[at]!), keyOf(b[at]!))) return true
    if (precedes(keyOf(b[at]!), keyOf(a[at]!))) return false
  }
  return a.length < b.length
}

/**
 * The copy of `value` a step's whole check makes and checks, where
 * `value` is a state of the Schema; otherwise a throw naming `label` and the
 * failing field. `value` is read once, into the copy: the failure is told
 * from the copy (Effect's parse of it names the field), never by reading
 * `value` again. A step from the copy takes it as it is, so a step that
 * changes nothing gives it back. Each identified check is the one its
 * identity names (`schemaRebuild.ts`).
 */
export const checkedState = <State>(
  schema: Schema.Codec<State, unknown, unknown, unknown>,
  value: State,
  label: string,
): State => {
  const type = rebuiltType(schema.ast)
  const copy = copyUnder(type, value, undefined, copying())
  const checked = isStop<Segment>(copy) ? stopped(copy) : checkData(type, copy)
  // cast: the copy of a value its Schema's whole check admitted
  if (Result.isSuccess(checked)) return copy as State
  if (!isStop(copy)) {
    const decoded = Schema.decodeUnknownResult(Schema.make<Schema.Codec<unknown>>(type))(copy, {
      errors: 'all',
    })
    if (Result.isFailure(decoded)) {
      const { issues } = SchemaIssue.makeFormatterStandardSchemaV1()(decoded.failure.issue)
      // The issue at the least place, as the step's check reports one, whatever the field order.
      const { path, message } = issues.reduce((least, each) =>
        before(each.path ?? [], least.path ?? []) ? each : least,
      )
      throw new Error(
        `[metakit] ${label} is not a state of the machine: ${path?.map(String).join('.') || '(the state)'}: ${message}`,
      )
    }
  }
  // No copy could be made, or Effect's parse admits the copy: its decoded form does not, and says where.
  const why = WholeFailure.$match(checked.failure, {
    Invalid: ({ at }) => `not in decoded form at ${formatPlace(at)}`,
    Unreadable: ({ at, kind }) => `it holds ${kind} at ${formatPlace(at)}`,
    Unavailable: () => 'its check could not finish synchronously',
  })
  throw new Error(`[metakit] ${label} is not a state of the machine: ${why}`)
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
