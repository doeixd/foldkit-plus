/**
 * Guarded, single-step state transitions (`Transition<State, Input, Emit, Supplied>`).
 *
 * Pure data: a `when` guard over `{ state, input, supplied }`, a list of
 * writes, each "this path becomes this value", and a list of
 * records it emits (`Transition.emit`), each a tag, fields and a condition:
 * data describing a Command, never running one. `Transition.opaque` declares
 * the footprint of a step written as code.
 *
 * The same `Transition` drives `Transition.step`, child lifting
 * (`Transition.lift`), SQL's guarded `UPDATE`, and static readers.
 */
import { Option, Schema } from 'effect'
import * as Node from './node.js'
import {
  toNode,
  wrap,
  type ExprInput,
  type NoInferEach,
  type UnionToIntersection,
  type ValueOfInput,
} from './ops/core.js'
import { addOp } from './ops/num.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import type { Expr as ExprType, StatePath } from './path.js'
import { assemble } from './transitionAssemble.js'
import { patchedFields } from './transitionPatch.js'
import { variantReads } from './variantWrite.js'
import {
  pathsOf,
  targetOf,
  type Emitted,
  type EmitOfEntries,
  type NoSupplied,
  type SuppliedShape,
  type Transition,
  type TransitionEnv,
  type TransitionPaths,
  type TransitionPostEnv,
  type TransitionPostPaths,
  type WriteEquation,
} from './transitionShape.js'
export { can } from './can.js'
export { assertLiftablePath, lift } from './transitionLift.js'
export {
  append,
  exclude,
  include,
  insert,
  move,
  patch,
  patchWhere,
  remove,
  removeWhere,
  setAt,
  type ElementInput,
  type Patch,
} from './transitionLists.js'
export { opaque } from './transitionOpaque.js'
export { replace, type ReplaceFields } from './transitionReplace.js'
export { Way, wayOf, type WaysByTag } from './transitionWay.js'
export type { WayOfWriting } from './properties.js'
export { checkOf } from './checkOf.js'
export { assemble } from './transitionAssemble.js'
export { isTransition, type TransitionParts } from './transitionRecorded.js'
export * from './transitionRun.js'
export * from './transitionShape.js'
export {
  admits,
  portableCheck,
  Check,
  Rule,
  type CheckOf,
  type PortableCheck,
  type Tested,
} from './valueCheck.js'

/**
 * Declare a write to a path inside `state`. Strictly requires a `Path` rooted
 * in `state` (such as `state.balance` from `apply: ({ state, input }) => [...]`).
 * The target decides the type: a value wider than the field is refused. Where the field is
 * a tagged union, a literal of any member is accepted, picked by its `_tag`.
 */
export const set = <State, Input, V, Supplied = NoSupplied>(
  target: StatePath<TransitionEnv<State, Input, Supplied>, V>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInferEach<V>>,
): WriteEquation<State, Input, V, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(target, 'set'),
  value: wrap<TransitionEnv<State, Input, Supplied>, V>(toNode(value)),
})

/**
 * Declare that a number in `state` grows by `amount` (a decrement adds the
 * negated amount): `target := target + amount`, refused past the safe range
 * and null where either is null, as `Num.add` is.
 */
export const add = <State, Input, V extends number | null, Supplied = NoSupplied>(
  target: StatePath<TransitionEnv<State, Input, Supplied>, V>,
  amount: ExprInput<TransitionEnv<State, Input, Supplied>, NoInfer<V>>,
): WriteEquation<State, Input, V, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(target, 'add'),
  value: wrap(Node.Call({ op: addOp, args: [target.node, toNode(amount)] })),
})

/** A declared binary operation `(S, S) => S` whose Schema's type is `V`. */
export interface BinaryOver<V> {
  readonly descriptor: Node.ForeignOp & {
    readonly args: readonly [{ readonly Type: V }, { readonly Type: V }]
    readonly result: { readonly Type: V }
  }
}

/**
 * Declare that `target` in `state` is combined with `value` through a declared
 * binary operation `op`: `target := op(target, value)`.
 */
export const combine = <State, Input, V, Supplied = NoSupplied>(
  target: StatePath<TransitionEnv<State, Input, Supplied>, V>,
  op: BinaryOver<NonNullable<NoInfer<V>>>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInferEach<V>>,
): WriteEquation<State, Input, V, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(target, 'combine'),
  value: wrap(Node.Call({ op: op.descriptor, args: [target.node, toNode(value)] })),
})

/** An emitted record's tag is its `_tag`; a payload field of that name would overwrite it. */
const rejectReservedField = (name: string): void => {
  if (name === '_tag') {
    throw new Error('[metakit] an emitted record reserves the field name "_tag"; nest it instead')
  }
}

/**
 * A record a step emits: `tag`, and each field's value over the state before
 * the step, as the written values are. With `when`, only where it is true.
 * A field that needs the state after reads the written value's expression.
 */
export const emit = <
  const Tag extends string,
  const F extends Readonly<Record<string, unknown>> & { readonly _tag?: never },
  W extends ExprInput<never, boolean | null> = true,
>(
  tag: Tag,
  fields: F,
  options?: { readonly when?: W },
): Emitted<
  UnionToIntersection<
    { [K in keyof F]: F[K] extends ExprType<infer E, unknown> ? E : unknown }[keyof F]
  > &
    (W extends ExprType<infer E, unknown> ? E : unknown),
  { readonly _tag: Tag } & { readonly [K in keyof F]: ValueOfInput<F[K]> }
> => {
  for (const name of Object.keys(fields)) rejectReservedField(name)
  return {
    _tag: 'Emitted',
    tag,
    fields: Object.entries(fields).map(([name, value]) => [name, toNode(value)] as const),
    when: Option.map(Option.fromUndefinedOr(options?.when), toNode),
  }
}

/** `node`, refused where it reads the element of a fold or list write it is not inside. */
const closed = (node: Node.Node, what: string): Node.Node => {
  if (Option.isSome(Node.unbound(node))) {
    throw new Error(
      `[metakit] Transition.make: ${what} reads the element of a body it is not inside; build what reads the element inside that body`,
    )
  }
  return node
}

/** The writes of one transition, checked: no target twice, and none under another. */
const checkedWrites = <W extends { readonly target: ReadonlyArray<string> }>(
  writes: ReadonlyArray<W>,
): ReadonlyArray<W> => {
  const seenTargets = new Set<string>()
  for (const eq of writes) {
    const targetKey = JSON.stringify(eq.target)
    if (seenTargets.has(targetKey)) {
      throw new Error(
        `[metakit] Transition.make duplicate write target "${Path.format(eq.target)}"`,
      )
    }
    seenTargets.add(targetKey)
  }
  // A write under another's target would depend on the order the two are applied in.
  for (const outer of writes) {
    const inner = writes.find(eq => eq !== outer && Path.isPrefix(outer.target, eq.target))
    if (inner !== undefined) {
      throw new Error(
        `[metakit] Transition.make overlapping write targets "${Path.format(outer.target)}" and "${Path.format(inner.target)}"`,
      )
    }
  }
  return Object.freeze([...writes])
}

/**
 * Construct a `Transition` from `state` and `input` Schemas, and the Schemas
 * of the values it is `supplied` when it runs.
 */
export const make = <
  S extends Schema.Top,
  I extends Schema.Top,
  const Entries extends ReadonlyArray<
    Emitted<TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, unknown>
  > = readonly [],
  Sup extends SuppliedShape = NoSupplied,
>(config: {
  readonly state: S
  readonly input: I
  readonly supplied?: Sup
  readonly when?: (
    env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, boolean | null>
  readonly apply: (
    env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ReadonlyArray<WriteEquation<S['Type'], I['Type'], unknown, Path.EnvOf<Sup>>>
  readonly emits?: (env: TransitionPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>) => Entries
  /** Optional relational postcondition over `{ state, input, supplied, next }`, proved by `Prove.transition` / `Prove.machine`. */
  readonly ensures?: (
    env: TransitionPostPaths<S['Type'], I['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<TransitionPostEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>, boolean | null>
}): Transition<
  S['Type'],
  I['Type'],
  EmitOfEntries<Entries>,
  Path.EnvOf<Sup>,
  I['DecodingServices'] | I['EncodingServices']
> => {
  type Env = TransitionEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>
  type PostEnv = TransitionPostEnv<S['Type'], I['Type'], Path.EnvOf<Sup>>
  const env = pathsOf(config.state, config.input, config.supplied ?? ({} as Sup))
  const whenExpr: ExprType<Env, boolean | null> = wrap(
    config.when === undefined
      ? Node.Lit({ value: true })
      : closed(toNode(config.when(env)), 'its guard'),
  )
  const ensuresExpr: Option.Option<ExprType<PostEnv, boolean | null>> =
    config.ensures === undefined
      ? Option.none()
      : Option.some(
          wrap(
            closed(
              toNode(
                config.ensures({
                  state: Path.accessor(['state'], Option.some(config.state.ast)),
                  input: Path.accessor(['input'], Option.some(config.input.ast)),
                  supplied: Path.accessor(
                    ['supplied'],
                    Option.some(Schema.Struct(config.supplied ?? {}).ast),
                  ),
                  next: Path.accessor(['next'], Option.some(config.state.ast)),
                }),
              ),
              'its postcondition',
            ),
          ),
        )
  const writes = checkedWrites(config.apply(env))
  for (const write of writes)
    closed(write.value.node, `its write to "${Path.format(write.target)}"`)
  return assemble<
    S['Type'],
    I['Type'],
    EmitOfEntries<Entries>,
    Path.EnvOf<Sup>,
    I['DecodingServices'] | I['EncodingServices']
  >({
    stateSchema: Option.some(config.state as Schema.Codec<S['Type'], unknown, unknown, unknown>),
    inputSchema: Option.some(
      config.input as Schema.Codec<
        I['Type'],
        unknown,
        I['DecodingServices'] | I['EncodingServices'],
        I['DecodingServices'] | I['EncodingServices']
      >,
    ),
    suppliedSchema: Option.some(
      // cast: Path.EnvOf<Sup> is a conditional over the unresolved Sup, which no value of Struct({}) is comparable to
      Schema.Struct(config.supplied ?? {}) as unknown as Schema.Codec<
        Path.EnvOf<Sup>,
        unknown,
        unknown,
        unknown
      >,
    ),
    when: whenExpr,
    writes,
    emits: (config.emits?.(env) ?? []).map(({ tag, fields, when }) => {
      for (const [name, value] of fields) {
        rejectReservedField(name)
        closed(value, `its emit of "${tag}"`)
      }
      if (Option.isSome(when)) closed(when.value, `its emit of "${tag}"`)
      return { tag, fields, when }
    }),
    ensures: ensuresExpr,
  })
}

/**
 * The paths a write changes, from the state: its target, or, for a `patch`
 * or `patchWhere`, each field it sets of every element (`todos.*.title`).
 */
export const writtenPaths = (
  write: Pick<WriteEquation<never, never, unknown, never>, 'target' | 'value'>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const { target } = write
  return patchedFields(write)?.map(([field]) => [...target, Path.EVERY, field]) ?? [target]
}

/** The nodes of a transition that read: its guard, each written value, and each emitted record. */
export const readingNodes = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
): ReadonlyArray<Node.Node> => [
  transition.when.node,
  ...transition.writes.map(eq => eq.value.node),
  ...transition.emits.flatMap(entry => [
    ...Option.toArray(entry.when),
    ...entry.fields.map(([, node]) => node),
  ]),
]

/**
 * Static read and write footprints of `transition`. The reads include the tag
 * of each union a write goes under to a field some variants lack, which the
 * step reads to refuse it on another variant.
 */
export const footprint = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
): {
  /** Every read, from the root of `{ state, input, supplied }`. None: an opaque term reads anything. */
  readonly reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  /** The reads of the state, from the state as `writes` are: the two compare directly. */
  readonly stateReads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  /** Every write, from the state; a `*` segment stands for every element of a list. */
  readonly writes: ReadonlyArray<ReadonlyArray<string>>
} => {
  const seen = new Map<string, ReadonlyArray<string>>()
  let unbounded = false
  for (const node of readingNodes(transition)) {
    const r = readsOfNode(node)
    if (Option.isNone(r)) {
      unbounded = true
      break
    }
    for (const segs of r.value) {
      const k = JSON.stringify(segs)
      if (!seen.has(k)) seen.set(k, segs)
    }
  }
  for (const segs of variantReads(transition)) seen.set(JSON.stringify(segs), segs)
  const reads = unbounded ? Option.none() : Option.some(Array.from(seen.values()))
  return {
    reads,
    stateReads: Option.map(reads, all =>
      all.filter(segments => segments[0] === 'state').map(segments => segments.slice(1)),
    ),
    writes: transition.writes.flatMap(writtenPaths),
  }
}

/** A transition whose implementation loads on demand. */
export interface LazyTransition<State, Input = unknown, Emit = never, Supplied = NoSupplied> {
  readonly _tag: 'LazyTransition'
  readonly isLoaded: () => boolean
  readonly current: () => Option.Option<Transition<State, Input, Emit, Supplied>>
  readonly resolve: () => Promise<Transition<State, Input, Emit, Supplied>>
}

/**
 * Wrap a dynamic import of a `Transition` so callers can check `isLoaded()`,
 * read `current()`, or await `resolve()` (deduplicating concurrent loads and
 * clearing in-flight state on rejection so a retry can succeed).
 */
export const lazy = <State, Input = unknown, Emit = never, Supplied = NoSupplied>(
  loader: () => Promise<
    | Transition<State, Input, Emit, Supplied>
    | { readonly default: Transition<State, Input, Emit, Supplied> }
  >,
): LazyTransition<State, Input, Emit, Supplied> => {
  let loaded: Option.Option<Transition<State, Input, Emit, Supplied>> = Option.none()
  let inflight: Promise<Transition<State, Input, Emit, Supplied>> | undefined
  const resolve = (): Promise<Transition<State, Input, Emit, Supplied>> => {
    if (Option.isSome(loaded)) return Promise.resolve(loaded.value)
    if (inflight !== undefined) return inflight
    inflight = Promise.resolve()
      .then(loader)
      .then(
        mod => {
          const transition = 'default' in mod ? mod.default : mod
          loaded = Option.some(transition)
          inflight = undefined
          return transition
        },
        err => {
          inflight = undefined
          throw err
        },
      )
    return inflight
  }
  return {
    _tag: 'LazyTransition',
    isLoaded: () => Option.isSome(loaded),
    current: () => loaded,
    resolve,
  }
}

/** Whether `value` is a `LazyTransition`. */
export const isLazy = (
  value: unknown,
): value is LazyTransition<unknown, unknown, unknown, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  // tag-check: open — runtime type guard over unknown values
  Reflect.get(value, '_tag') === 'LazyTransition'
