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
import { Option, Result, type Schema } from 'effect'
import { checkOf } from './checkOf.js'
import { isPrefix } from './pathSegments.js'
import { format } from './pathStore.js'
import type {
  EmitSpec,
  Keeps,
  NoSupplied,
  Owner,
  Transition,
  WrittenStage,
} from './transitionShape.js'
import { frozen } from './schemaFreeze.js'
import { rebuilt } from './schemaRebuild.js'
import {
  recorded,
  unsealRecorded,
  type RecordedAdmission,
  type RecordedValueAdmission,
  type TransitionParts,
} from './transitionRecorded.js'
import { admits, Check } from './valueCheck.js'
import { variantOf } from './variantWrite.js'
import { stepCheckOf, stepCopyOf } from './stepCheck.js'
import { checkerOf, type WholeCheck, WholeFailure } from './wholeCheck.js'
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

const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>
  Object.freeze(Array.from(items, segment => segment))

const snapshotOption = <A>(opt: Option.Option<A>): Option.Option<A> =>
  Option.isSome(opt) ? Option.some(opt.value) : Option.none()

/** Compose two written stages in order: `first` runs, then `second` checks the copy `first` made. */
const composeWritten = (first: WrittenStage, second: WrittenStage): WrittenStage => ({
  copy: given => Result.flatMap(first.copy(given), copied => second.copy(copied)),
  check: (before, candidate, writes, given) =>
    Result.flatMap(first.check(before, candidate, writes, given), checked =>
      second.check(before, checked, writes, given),
    ),
  under: path => composeWritten(first.under(path), second.under(path)),
})

/** Compose a live Schema whole check with a recorded input/supplied admission over the live copy. */
const composeValueCheck = (
  live: WholeCheck,
  recordedAdmission: RecordedValueAdmission,
): WholeCheck => {
  return value => {
    const first = live(value)
    if (Result.isFailure(first)) return first
    const checked = Option.isSome(recordedAdmission.keeps)
      ? recordedAdmission.keeps.value(first.success)
      : first
    if (Result.isFailure(checked)) return checked
    return admits(recordedAdmission.accepts, checked.success)
      ? checked
      : Result.fail(WholeFailure.Invalid({ at: [] }))
  }
}

/** Throws, naming `schema`'s role, where the step's whole check could not walk it: binding declines it by name. */
const declineUnwalkable = (role: string, schema: Option.Option<Schema.Top>): void => {
  const problem = Option.flatMap(schema, ({ ast }) => unwalkable(ast))
  if (Option.isSome(problem)) {
    throw new Error(`[metakit] Transition: the ${role} Schema ${problem.value}`)
  }
}

const checkOfSchema = (
  schema: Option.Option<Schema.Top>,
  rec: Option.Option<RecordedValueAdmission>,
): Check =>
  Option.match(schema, {
    onNone: () =>
      Option.match(rec, {
        onNone: () => Check.Anything(),
        onSome: entry => entry.accepts,
      }),
    onSome: checkOf,
  })

/** The whole checks of `parts`' Schemas composed with any recorded-only admission obligations. */
const keepsOf = (parts: {
  readonly stateSchema: Option.Option<Schema.Top>
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
  readonly carried: ReadonlyArray<Owner>
  readonly recorded: RecordedAdmission
}): Keeps => {
  // Each check runs the Schema whose identified checks are the ones their identities name.
  const owed = [
    ...Option.toArray(Option.map(parts.stateSchema, schema => ({ schema, at: [] }))),
    ...parts.carried,
  ].map(({ schema, at }) => ({ schema: rebuilt(schema), at }))
  const liveInput = Option.map(parts.inputSchema, schema => checkerOf(rebuilt(schema)))
  const liveSupplied = Option.map(parts.suppliedSchema, schema => checkerOf(rebuilt(schema)))
  const liveWritten: Option.Option<WrittenStage> =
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
        )
  const liveOwners = owed.map(({ schema, at }) => ({ at, check: checkOf(schema) }))
  const rec = parts.recorded
  return {
    input: Option.match(liveInput, {
      onNone: () => Option.flatMap(rec.input, entry => entry.keeps),
      onSome: live =>
        Option.match(rec.input, {
          onNone: () => Option.some(live),
          onSome: entry => Option.some(composeValueCheck(live, entry)),
        }),
    }),
    supplied: Option.match(liveSupplied, {
      onNone: () => Option.flatMap(rec.supplied, entry => entry.keeps),
      onSome: live =>
        Option.match(rec.supplied, {
          onNone: () => Option.some(live),
          onSome: entry => Option.some(composeValueCheck(live, entry)),
        }),
    }),
    written: Option.match(rec.state, {
      onNone: () => liveWritten,
      onSome: recState =>
        Option.match(liveWritten, {
          onNone: () => Option.some(recState.written),
          onSome: live => Option.some(composeWritten(live, recState.written)),
        }),
    }),
    owners: Option.match(rec.state, {
      onNone: () => liveOwners,
      onSome: recState => [...liveOwners, ...recState.owners],
    }),
    recorded: rec,
  }
}

/**
 * A `Transition` of `parts`, snapshotted once into owned frozen data, with
 * `accepts` (from live Schemas or `keeps.recorded`; anything where neither is
 * present), each write's `variant` (from the state Schema; nothing to check
 * where it has none), and each write's Schema-driven hold plan. Recorded-only
 * admission in `parts.keeps.recorded` is composed beside live Schemas so
 * reassembly cannot silently drop loaded obligations. The step reads these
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
  const stateSchema = snapshotOption(parts.stateSchema)
  const inputSchema = snapshotOption(parts.inputSchema)
  const suppliedSchema = snapshotOption(parts.suppliedSchema)
  const carried = Object.freeze(
    Array.from(parts.carried, owner => {
      const schema = owner.schema
      const at = snapshotStrings(owner.at)
      return Object.freeze({ schema, at })
    }),
  )
  const when = parts.when
  const writes = Object.freeze(
    Array.from(parts.writes, write => {
      const target = snapshotStrings(write.target)
      const value = write.value
      return Object.freeze({ _tag: 'WriteEquation' as const, target, value })
    }),
  )
  const emits: ReadonlyArray<EmitSpec> = Object.freeze(
    Array.from(parts.emits, entry => {
      const tag = entry.tag
      const fields = Object.freeze(
        Array.from(entry.fields, pair => Object.freeze([pair[0], pair[1]] as const)),
      )
      const emitWhen = snapshotOption(entry.when)
      return Object.freeze({ tag, fields, when: emitWhen })
    }),
  )
  const ensures = snapshotOption(parts.ensures)
  const rec = unsealRecorded(parts.keeps)

  if (Option.isNone(stateSchema) && carried.length === 0 && Option.isNone(rec.state)) {
    throw new Error(
      '[metakit] Transition.assemble: a transition must carry a state Schema or a carried owner so its step checks its state',
    )
  }
  const targetProblem = writeTargetsProblem(writes.map(write => write.target))
  if (Option.isSome(targetProblem)) {
    throw new Error(`[metakit] Transition.assemble: ${targetProblem.value}`)
  }
  // Each Schema the step reads is frozen as it is taken, so the checks it passed stay its checks.
  for (const schema of [
    ...Option.toArray(stateSchema),
    ...Option.toArray(inputSchema),
    ...Option.toArray(suppliedSchema),
    ...carried.map(({ schema }) => schema),
  ])
    frozen(schema)
  declineUnwalkable('state', stateSchema)
  declineUnwalkable('input', inputSchema)
  declineUnwalkable('supplied values', suppliedSchema)
  const state = Option.map(stateSchema, schema => schema.ast)
  // Walk the root state Schema once to validate against raw ReadonlySet/HashSet even for 0-write transitions,
  // and reuse the compiled root plan for any whole-state write (`target.length === 0`).
  const rootPlan = Option.flatMap(state, ast => writePlanOf(ast, []))
  return recorded<State, Input, Emit, Supplied, InputServices>({
    stateSchema,
    inputSchema,
    suppliedSchema,
    carried,
    when,
    emits,
    ensures,
    accepts: {
      input: checkOfSchema(inputSchema, rec.input),
      supplied: checkOfSchema(suppliedSchema, rec.supplied),
    },
    keeps: keepsOf({ stateSchema, inputSchema, suppliedSchema, carried, recorded: rec }),
    writes: writes.map(write => {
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
