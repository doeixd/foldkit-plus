/**
 * The one function that builds a `Transition` from Schemas. It reads, once,
 * what the step needs of them (a step holds no Schema): the check of the
 * input and of the supplied values (`checkOf`), what the state must hold
 * for each write to go (`variantOf`), and the single Schema-driven hold plan
 * (`compileHoldPlan`). `make`, `lift`, `opaque` and `Machine.each` all build
 * through it, so no transition lacks the records; it builds through `recorded`,
 * as a trusted loader does from records it already holds.
 */
import { Option, type Schema } from 'effect'
import { checkOf } from './checkOf.js'
import type { NoSupplied, Transition } from './transitionShape.js'
import { recorded, type TransitionParts } from './transitionRecorded.js'
import { Check } from './valueCheck.js'
import { variantOf } from './variantWrite.js'
import { compileHoldPlan } from './writeHoldsOf.js'

const checkOfSchema = (schema: Option.Option<Schema.Top>): Check =>
  Option.match(schema, { onNone: () => Check.Anything(), onSome: checkOf })

/**
 * A `Transition` of `parts`, with `accepts` (what its input and supplied
 * values must be, from their Schemas; anything where one has none), each
 * write's `variant` (from the state Schema; nothing to check where it has
 * none), and each write's Schema-driven hold plan. The step reads these
 * records and no Schema.
 */
export const assemble = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: TransitionParts<State, Input, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> => {
  const state = Option.map(parts.stateSchema, schema => schema.ast)
  // Walk the root state Schema once to validate against raw ReadonlySet/HashSet even for 0-write transitions,
  // and reuse the compiled root plan for any whole-state write (`target.length === 0`).
  const rootPlan = Option.flatMap(state, ast => compileHoldPlan(ast, []))
  return recorded<State, Input, Emit, Supplied, InputServices>({
    ...parts,
    accepts: {
      input: checkOfSchema(parts.inputSchema),
      supplied: checkOfSchema(parts.suppliedSchema),
    },
    writes: parts.writes.map(write => {
      const compiled =
        write.target.length === 0
          ? rootPlan
          : Option.flatMap(state, ast => compileHoldPlan(ast, write.target))
      return {
        ...write,
        variant: variantOf(state, write.target),
        ...(Option.isSome(compiled)
          ? compiled.value.hasKeyedOrSet
            ? { holds: compiled.value.writeHolds }
            : { optionHold: compiled.value.writeHolds }
          : {}),
      }
    }),
  })
}
