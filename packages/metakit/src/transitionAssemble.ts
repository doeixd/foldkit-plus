/**
 * A `Transition` from Schemas. `liveParts` reads, once, what the step needs
 * of its Schemas (a step holds no Schema): the check of the input and of the
 * supplied values (`checkOf`), the whole checks its Schemas owe
 * (`checkerOf`), what the state must hold for each write to go
 * (`variantOf`), and each write's plan (`writePlanOf`: its held forms, and
 * what a null stores). `ofSchemas` builds from those alone (`make`,
 * `opaque`); `assemble` (`transitionReassemble.ts`), the published one, puts
 * them beside the admission a transition already carried. Both build
 * through `produced`, as a trusted loader (`Interpreter.load`) does, so no
 * transition lacks the records.
 */
import { Option, type Schema } from 'effect'
import { checkOf } from './checkOf.js'
import { hasOwn } from './platform.js'
import { format } from './pathStore.js'
import { isLiteralPrefix } from './pathSegments.js'
import type { Checks, NoSupplied, Transition } from './transitionShape.js'
import { ownSchema } from './schemaOwn.js'
import { rebuilt } from './schemaRebuild.js'
import { destinationOf } from './transitionEmit.js'
import {
  frozenOption,
  recordedNone,
  produced,
  type RecordedParts,
  snapshotStrings,
  type TransitionParts,
} from './transitionRecorded.js'
import { variantOf } from './variantWrite.js'
import { stepCheckOf, stepCopyOf } from './stepCheck.js'
import { checkerOf, type WholeCheck } from './wholeCheck.js'
import { unwalkable } from './wholeCheckWalkable.js'
import { destinationPlanOf } from './writeHoldsOf.js'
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
    const inner = targets.find((target, j) => j !== i && isLiteralPrefix(outer, target))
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

const checksOfSchema = (schema: Option.Option<Schema.Top>): Checks =>
  Option.toArray(Option.map(schema, checkOf))

/** The whole check of `schema`, which runs the Schema whose identified checks are the ones their identities name. */
const wholeOf = (schema: Option.Option<Schema.Top>): Option.Option<WholeCheck> =>
  Option.map(schema, known => checkerOf(rebuilt(known)))

/** What a transition is made of where no recorded admission comes with it: its Schemas say all it owes. */
type LiveParts<State, Input, Supplied, InputServices> = Omit<
  TransitionParts<State, Input, Supplied, InputServices>,
  'keeps'
> & {
  readonly keeps?: never
}

/**
 * `parts`, each read once, with every record its own Schemas give: `accepts`,
 * the whole checks (`keeps`), each write's `variant` and its hold plan. Each
 * record is empty where no Schema gives one. `admitted` says a recorded
 * admission, which `assemble` (`transitionReassemble.ts`) puts beside these,
 * checks the state; without one or a Schema, nothing would.
 */
export const liveParts = <State, Input, Supplied, InputServices>(
  parts: LiveParts<State, Input, Supplied, InputServices>,
  admitted = false,
): RecordedParts<State, Input, Supplied, InputServices> => {
  // Each Schema the step reads is frozen as it is taken, so the checks it passed stay its checks.
  const stateSchema = frozenOption(Option.map(parts.stateSchema, ownSchema))
  const inputSchema = frozenOption(Option.map(parts.inputSchema, ownSchema))
  const suppliedSchema = frozenOption(Option.map(parts.suppliedSchema, ownSchema))
  const carried = Array.from(parts.carried, ({ schema, at }) => ({
    schema: ownSchema(schema),
    at: snapshotStrings(at),
  }))
  const { when, ensures } = parts
  // By `Array.from`, as every list given here: `listOf` reads by index and so gives nothing of a generator.
  const emits = Array.from(parts.emits, entry => {
    // Inheriting the fields of a declared emit without its own destination would erase placement.
    if (!hasOwn(entry, 'tag') || !hasOwn(entry, 'fields') || !hasOwn(entry, 'when'))
      throw new Error('[metakit] Transition: an emit must own its tag, fields and condition')
    return {
      tag: entry.tag,
      fields: Array.from(entry.fields, ([name, node]) => [name, node] as const),
      when: entry.when,
      destination: destinationOf(entry),
    }
  })
  const writes = Array.from(parts.writes, ({ target, value }) => ({
    target: snapshotStrings(target),
    value,
  }))
  if (Option.isNone(stateSchema) && carried.length === 0 && !admitted) {
    throw new Error(
      '[metakit] Transition.assemble: a transition must carry a state Schema or a carried owner so its step checks its state',
    )
  }
  const targetProblem = writeTargetsProblem(writes.map(write => write.target))
  if (Option.isSome(targetProblem)) {
    throw new Error(`[metakit] Transition.assemble: ${targetProblem.value}`)
  }
  declineUnwalkable('state', stateSchema)
  declineUnwalkable('input', inputSchema)
  declineUnwalkable('supplied values', suppliedSchema)
  // Each check runs the Schema whose identified checks are the ones their identities name.
  const owed = [
    ...Option.toArray(Option.map(stateSchema, schema => ({ schema, at: [] }))),
    ...carried,
  ].map(({ schema, at }) => ({ schema: rebuilt(schema), at }))
  const state = Option.map(stateSchema, schema => schema.ast)
  // Walk the root state Schema once to validate against raw ReadonlySet/HashSet even for 0-write transitions,
  // and reuse the compiled root plan for any whole-state write (`target.length === 0`).
  const rootPlan = Option.flatMap(state, ast => destinationPlanOf(ast, []))
  return {
    stateSchema,
    inputSchema,
    suppliedSchema,
    carried,
    when,
    emits,
    ensures,
    accepts: { input: checksOfSchema(inputSchema), supplied: checksOfSchema(suppliedSchema) },
    keeps: {
      input: wholeOf(inputSchema),
      supplied: wholeOf(suppliedSchema),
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
      recorded: recordedNone,
    },
    writes: writes.map(({ target, value }) => {
      const compiled =
        target.length === 0
          ? rootPlan
          : Option.flatMap(state, ast => destinationPlanOf(ast, target))
      return {
        _tag: 'WriteEquation' as const,
        target,
        value,
        variant: variantOf(state, target),
        ...Option.match(compiled, {
          onNone: () => ({}),
          onSome: ({ hasKeyedOrSet, writeHolds }) =>
            hasKeyedOrSet ? { holds: writeHolds } : { optionHold: writeHolds },
        }),
      }
    }),
  }
}

/**
 * A `Transition` of `parts` whose Schemas say all it owes: `assemble`
 * (`transitionReassemble.ts`) where there is no recorded admission to
 * compose, so a page that only defines transitions keeps no composing. Its
 * type refuses `keeps`: parts that carry an admission go through `assemble`.
 */
export const ofSchemas = <
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
>(
  parts: LiveParts<State, Input, Supplied, InputServices>,
): Transition<State, Input, Emit, Supplied, InputServices> =>
  produced<State, Input, Emit, Supplied, InputServices>(liveParts(parts))
