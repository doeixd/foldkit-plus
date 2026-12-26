/**
 * `Transition.opaque`: a step that is ordinary code (parsing a URL, decoding
 * stored strings through a Schema), declared by the paths it reads and
 * writes. Each written value is an opaque term over the declared reads, so
 * its footprint is the declared one, every checker answers Unknown for a rule
 * over what it writes, and SQL refuses it.
 */
import { Option, Schema } from 'effect'
import { Absent } from './absent.js'
import { handedAsHeld, handOver } from './handedOver.js'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import * as Path from './path.js'
import { isPlainObject } from './platform.js'
import { isHeldList, readAt, rowsOf } from './pathStore.js'
import { isLiteralPrefix } from './pathSegments.js'
import type { Path as PathType, StatePath } from './path.js'
import { ofSchemas } from './transitionAssemble.js'
import { ownSchema } from './schemaOwn.js'
import { snapshotStrings } from './transitionRecorded.js'
import {
  pathsOfSchemas,
  suppliedStruct,
  targetOf,
  type Emitted,
  type NoSupplied,
  type SuppliedShape,
  type Transition,
  type TransitionEnv,
  type TransitionPaths,
} from './transitionShape.js'

/**
 * Whether two lists differ by their rows alone: both arrays, or both keyed by one declaration and
 * known as far. A structured key's `keyField` is the text of its whole shape, which a field may
 * also be named.
 */
const sameKindOfList = (before: unknown, after: unknown): boolean =>
  isHeldList(before)
    ? isHeldList(after) &&
      before.keyField === after.keyField &&
      (before.structured === undefined) === (after.structured === undefined) &&
      before.whole === after.whole
    : !isHeldList(after)

/** A path `after` changed from `before` that is neither a declared write nor under one. */
const strayWrite = (
  before: unknown,
  after: unknown,
  declared: ReadonlyArray<ReadonlyArray<string>>,
  at: ReadonlyArray<string> = [],
): Option.Option<ReadonlyArray<string>> => {
  if (Object.is(before, after) || declared.some(target => isLiteralPrefix(target, at))) {
    return Option.none()
  }
  // A list is compared row by row, as a declared place inside it names a row by its index. One
  // of another length or kind is changed whole.
  const rows = rowsOf(before)
  const left = rowsOf(after)
  if (
    Option.isSome(rows) &&
    Option.isSome(left) &&
    rows.value.length === left.value.length &&
    sameKindOfList(before, after)
  ) {
    for (let index = 0; index < rows.value.length; index++) {
      const stray = strayWrite(rows.value[index], left.value[index], declared, [...at, `${index}`])
      if (Option.isSome(stray)) return stray
    }
    return Option.none()
  }
  if (!isPlainObject(before) || !isPlainObject(after)) return Option.some(at)
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    const stray = strayWrite(
      Object.hasOwn(before, key) ? before[key] : Absent,
      Object.hasOwn(after, key) ? after[key] : Absent,
      declared,
      [...at, key],
    )
    if (Option.isSome(stray)) return stray
  }
  return Option.none()
}

/**
 * Declare a step written as code: the paths `reads` and `writes` name are its
 * footprint, and `run` computes the next state from the state, the input and
 * the supplied values. A step is refused where `when` is not true; `run`
 * throws where it changes a path `writes` does not name.
 *
 * `run` is handed a state it cannot reach the step's own through: plain data
 * is frozen, and a part that changes in place all the same (a `Set`, a
 * `Date`, a class instance) is a copy of its own. Changing one changes that
 * copy: left in the state it returns, the change is a write there, checked as
 * any other is and refused by name where `writes` does not declare it.
 *
 * `run` must give one answer for two sets that hold the same members, and for two
 * maps that hold the same entries: MetaKit calls the two one state, and a history
 * records them in one order, whatever order they were built in. `History.verify`
 * names a value that breaks this (`Differs`). It never compares a secret, so one
 * that breaks it is not named: the step is counted as `tainted`, the run is
 * `Partial`, and `History.passed` is false.
 */
export const opaque = <
  S extends Schema.Top,
  I extends Schema.Top,
  Sup extends SuppliedShape = NoSupplied,
  E = never,
>(config: {
  readonly name: string
  readonly state: S
  readonly input: I
  readonly supplied?: Sup
  readonly when?: (
    env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, boolean | null>
  readonly reads: (
    env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ReadonlyArray<PathType<TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, unknown>>
  readonly writes: (
    env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ReadonlyArray<StatePath<TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, unknown>>
  readonly run: (state: S['Type'], input: I['Type'], supplied: Path.EnvOf<Sup>) => S['Type']
  readonly emits?: (
    env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ReadonlyArray<Emitted<TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, E>>
}): Transition<
  S['Type'],
  I['Type'],
  E,
  Path.EnvOf<Sup>,
  I['DecodingServices'] | I['EncodingServices']
> => {
  type Env = TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>
  // Each is read here, once: the paths, the checks and the transition are of one Schema.
  const state = ownSchema(config.state as Schema.Codec<S['Type'], unknown, unknown, unknown>)
  const input = ownSchema(
    config.input as Schema.Codec<
      I['Type'],
      unknown,
      I['DecodingServices'] | I['EncodingServices'],
      I['DecodingServices'] | I['EncodingServices']
    >,
  )
  const supplied = ownSchema(suppliedStruct<Sup>(config.supplied))
  const env = pathsOfSchemas<typeof state, typeof input, Sup>(state, input, supplied)
  const { name, when, run, emits } = config
  // Each list the program gives is read once, into one of ours: its own `map` is not asked. By `Array.from` and
  // not `listOf`, which reads by index and so gives nothing of a generator, and the step would lose what it named.
  const targets = Array.from(config.writes(env)).map(path => targetOf(path, 'opaque'))
  if (targets.length === 0) {
    throw new Error(`[metakit] Transition.opaque "${name}" must declare at least one written path`)
  }
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      if (isLiteralPrefix(targets[i]!, targets[j]!) || isLiteralPrefix(targets[j]!, targets[i]!)) {
        throw new Error(
          `[metakit] Transition.opaque "${name}" declares overlapping targets "${Path.format(targets[i]!)}" and "${Path.format(targets[j]!)}"`,
        )
      }
    }
  }
  // A written path's value before is read too: `run` is given it, and what it leaves there may rest on it.
  const reads = [
    ...Array.from(config.reads(env), path => snapshotStrings(path.segments)),
    ...targets.map(target => ['state', ...target]),
  ]
  // One run per step: each written value reads its part of the same next state.
  const ran = new WeakMap<object, S['Type']>()
  const next = (step: Env): S['Type'] => {
    const known = ran.get(step)
    if (known !== undefined) return known
    const after = handOver(step, ({ state, input, supplied }) => run(state, input, supplied))
    Option.match(strayWrite(step.state, after, targets), {
      onNone: () => {},
      onSome: stray => {
        throw new Error(
          `[metakit] Transition.opaque "${name}" wrote "${Path.format(stray)}", which its writes do not name`,
        )
      },
    })
    ran.set(step, after)
    return after
  }
  return ofSchemas<
    S['Type'],
    I['Type'],
    never,
    Path.EnvOf<Sup>,
    I['DecodingServices'] | I['EncodingServices']
  >({
    carried: [],
    stateSchema: Option.some(state),
    inputSchema: Option.some(input),
    suppliedSchema: Option.some(supplied),
    when: wrap<Env, boolean>(when === undefined ? Node.Lit({ value: true }) : toNode(when(env))),
    writes: targets.map(target => ({
      _tag: 'WriteEquation' as const,
      target,
      value: wrap<Env, unknown>(
        Node.Opaque({
          name: `${name}:${Path.format(target)}`,
          gives: Node.storedResult,
          reads: Option.some(reads),
          // A key the body left out is deleted, not written as null.
          run: handedAsHeld(step =>
            Option.getOrElse(readAt(target, next(step as Env)), (): unknown => Absent),
          ),
        }),
      ),
    })),
    emits: emits?.(env) ?? [],
    ensures: Option.none(),
  })
}
