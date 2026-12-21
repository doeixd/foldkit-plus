/**
 * The one function that builds a `Transition` from Schemas. `assemble` reads,
 * once, what the step needs of its Schemas (a step holds no Schema): the check
 * of the input and of the supplied values (`checkOf`), the whole checks its
 * Schemas owe (`checkerOf`), what the state must hold for each write to go
 * (`variantOf`), and each write's plan (`writePlanOf`: its held forms, and
 * what a null stores). `make`, `lift`, `opaque` and `Machine.each` all build
 * through it, so no transition lacks the records; it builds through `recorded`,
 * as a trusted loader (`Interpreter.load`) does from the recorded checks and
 * stages it carries.
 */
import { Option, type Schema } from 'effect'
import { checkOf } from './checkOf.js'
import { isPrefix } from './pathSegments.js'
import { format } from './pathStore.js'
import type { Keeps, NoSupplied, Transition } from './transitionShape.js'
import { frozen } from './schemaFreeze.js'
import { rebuilt } from './schemaRebuild.js'
import { recorded, type TransitionParts } from './transitionRecorded.js'
import { Check } from './valueCheck.js'
import { variantOf } from './variantWrite.js'
import { stepCheckOf, stepCopyOf } from './stepCheck.js'
import { checkerOf } from './wholeCheck.js'
import { unwalkable } from './wholeCheckWalkable.js'
import { writePlanOf } from './writeHoldsOf.js'
import { writtenStage } from './writtenStage.js'

/**
 * Why one step cannot make writes to `targets`, or none: a target written
 * twice, or one under another, would give an answer that depends on the order
 * the writes are applied in.
 */
export const writeTargetsProblem = (
  targets: ReadonlyArray<ReadonlyArray<string>>,
): Option.Option<string> => {
  const seenTargets = new Set<string>()
  for (const target of targets) {
    const targetKey = JSON.stringify(target)
    if (seenTargets.has(targetKey)) {
      return Option.some(`duplicate write target "${format(target)}"`)
    }
    seenTargets.add(targetKey)
  }
  for (const [i, outer] of targets.entries()) {
    const inner = targets.find((target, j) => j !== i && isPrefix(outer, target))
    if (inner !== undefined) {
      return Option.some(`overlapping write targets "${format(outer)}" and "${format(inner)}"`)
    }
  }
  return Option.none()
}

/** Throws, naming `schema`'s role, where the step's whole check could not walk it: binding declines it by name. */
const declineUnwalkable = (role: string, schema: Option.Option<Schema.Top>): void => {
  const problem = Option.flatMap(schema, ({ ast }) => unwalkable(ast))
  if (Option.isSome(problem)) {
    throw new Error(`[metakit] Transition: the ${role} Schema ${problem.value}`)
  }
}

const checkOfSchema = (schema: Option.Option<Schema.Top>): Check =>
  Option.match(schema, { onNone: () => Check.Anything(), onSome: checkOf })

/** The whole checks of `parts`' Schemas: input, supplied values, the bound Schema at the root and each carried one at its place. */
const keepsOf = (
  parts: Pick<
    TransitionParts<unknown, unknown, unknown, unknown>,
    'stateSchema' | 'inputSchema' | 'suppliedSchema' | 'carried'
  >,
): Keeps => {
  // Each check runs the Schema whose identified checks are the ones their identities name.
  const owed = [
    ...Option.toArray(Option.map(parts.stateSchema, schema => ({ schema, at: [] }))),
    ...parts.carried,
  ].map(({ schema, at }) => ({ schema: rebuilt(schema), at }))
  return {
    input: Option.map(parts.inputSchema, schema => checkerOf(rebuilt(schema))),
    supplied: Option.map(parts.suppliedSchema, schema => checkerOf(rebuilt(schema))),
    written:
      owed.length === 0
        ? Option.none()
        : Option.some(
            writtenStage(
              owed.map(({ schema, at }) => ({
                at,
                check: stepCheckOf(schema),
                copy: stepCopyOf(schema),
              })),
            ),
          ),
    owners: owed.map(({ schema, at }) => ({ at, check: checkOf(schema) })),
  }
}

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
  if (Option.isNone(parts.stateSchema) && parts.carried.length === 0) {
    throw new Error(
      '[metakit] Transition.assemble: a transition must carry a state Schema or a carried owner so its step checks its state',
    )
  }
  const targetProblem = writeTargetsProblem(parts.writes.map(write => write.target))
  if (Option.isSome(targetProblem)) {
    throw new Error(`[metakit] Transition.assemble: ${targetProblem.value}`)
  }
  // Each Schema the step reads is frozen as it is taken, so the checks it passed stay its checks.
  for (const schema of [
    ...Option.toArray(parts.stateSchema),
    ...Option.toArray(parts.inputSchema),
    ...Option.toArray(parts.suppliedSchema),
    ...parts.carried.map(({ schema }) => schema),
  ])
    frozen(schema)
  declineUnwalkable('state', parts.stateSchema)
  declineUnwalkable('input', parts.inputSchema)
  declineUnwalkable('supplied values', parts.suppliedSchema)
  const state = Option.map(parts.stateSchema, schema => schema.ast)
  // Walk the root state Schema once to validate against raw ReadonlySet/HashSet even for 0-write transitions,
  // and reuse the compiled root plan for any whole-state write (`target.length === 0`).
  const rootPlan = Option.flatMap(state, ast => writePlanOf(ast, []))
  return recorded<State, Input, Emit, Supplied, InputServices>({
    ...parts,
    accepts: {
      input: checkOfSchema(parts.inputSchema),
      supplied: checkOfSchema(parts.suppliedSchema),
    },
    keeps: keepsOf(parts),
    writes: parts.writes.map(write => {
      const compiled =
        write.target.length === 0
          ? rootPlan
          : Option.flatMap(state, ast => writePlanOf(ast, write.target))
      return {
        _tag: write._tag,
        target: write.target,
        value: write.value,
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
