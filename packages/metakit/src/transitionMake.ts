/**
 * Building a transition (`Transition.make`, `set`, `add`, `combine`,
 * `emit`, `lazy`) and the walks that see only its shape (`writtenPaths`,
 * `readingNodes`; its footprint is `footprint.ts`'s), apart from the readers the `Transition`
 * namespace also groups (`step`, `run`, `can`), so building one reaches no
 * reader. `transition.ts` groups both.
 */
import { Option, type Schema } from 'effect'
import * as Node from './node.js'
import { outsideRoots } from './nodeReads.js'
import { labelled } from './nodeWalks.js'
import {
  nodeOf,
  toNode,
  wrap,
  type EnvOfEach,
  type ExprInput,
  type NoInferEach,
  type ValueOfInput,
} from './ops/core.js'
import { refuseCallsApart } from './ops/passedOn.js'
import { storedBeside } from './ops/writtenBeside.js'
import { addOp } from './ops/num.js'
import * as Path from './path.js'
import type { Expr as ExprType, Held, StatePath, StoredAt } from './path.js'
import { ofSchemas, writeTargetsProblem } from './transitionAssemble.js'
import { ownSchema } from './schemaOwn.js'
export { writeTargetsProblem }
import { patchedFields } from './transitionPatch.js'
import {
  pathsOfSchemas,
  suppliedStruct,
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
import { ownTransition } from './transitionMade.js'

/**
 * Attach an author-declared public label to a guard expression (or clause).
 * `Transition.refusal` includes this label in wire-safe client refusals when
 * the clause fails, without exposing internal state places or values. All
 * other readers (evaluation, SQL, prover, hashes) ignore it. A label on a
 * clause that branches on state reveals which branch was taken: the input
 * fields reported under it are those of the branch state chose.
 */
export const label = <E extends ExprType<never, boolean | null>>(expr: E, text: string): E => {
  if (text.trim().length === 0) {
    throw new Error('[metakit] Transition.label: label must be non-empty')
  }
  return wrap(labelled(nodeOf(expr), text)) as E
}

/**
 * Declare a write to a path inside `state`. Strictly requires a `Path` rooted
 * in `state` (such as `state.balance` from `apply: ({ state, input }) => [...]`).
 * The target decides the type: a value wider than the field is refused. Where the field is
 * a tagged union, a literal of any member is accepted, picked by its `_tag`.
 */
export const set = <State, Input, V, Supplied = NoSupplied, S = unknown>(
  target: StatePath<TransitionEnv<State, Input, Supplied>, V> & StoredAt<S>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInferEach<V>> | NoInfer<Held<S>>,
): WriteEquation<State, Input, V, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(target, 'set'),
  value: wrap<TransitionEnv<State, Input, Supplied>, V>(
    storedBeside(target.node.ast, value, 'Transition.set'),
  ),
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
export const combine = <State, Input, V, Supplied = NoSupplied, S = unknown>(
  target: StatePath<TransitionEnv<State, Input, Supplied>, V> & StoredAt<S>,
  op: BinaryOver<NonNullable<NoInfer<V>>>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInferEach<V>> | NoInfer<Held<S>>,
): WriteEquation<State, Input, V, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(target, 'combine'),
  value: wrap(
    Node.Call({
      op: op.descriptor,
      args: [target.node, storedBeside(target.node.ast, value, 'Transition.combine')],
    }),
  ),
})

/**
 * Why an emitted record cannot hold fields named `names`, or none: its tag is
 * its `_tag`, which a field of that name would overwrite, and a name given
 * twice would keep only one of the two values.
 */
export const emitFieldsProblem = (names: ReadonlyArray<string>): Option.Option<string> => {
  if (names.includes('_tag')) {
    return Option.some('an emitted record reserves the field name "_tag"; nest it instead')
  }
  const twice = names.find((name, i) => names.indexOf(name) !== i)
  return twice === undefined
    ? Option.none()
    : Option.some(`an emitted record names the field "${twice}" twice`)
}

const rejectReservedField = (name: string): void => {
  const problem = emitFieldsProblem([name])
  if (Option.isSome(problem)) throw new Error(`[metakit] ${problem.value}`)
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
  EnvOfEach<F[keyof F] | W>,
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

const roots = ['state', 'input', 'supplied']

/**
 * `node`, refused where it reads the element of a fold or list write it is not inside, or
 * reads outside its environment: a path from `Path.from(State)` reads `secret`, not
 * `state.secret`, which no step has, so its guard would be always false.
 */
const closed = (node: Node.Node, what: string, env = roots): Node.Node => {
  if (Option.isSome(Node.unbound(node))) {
    throw new Error(
      `[metakit] Transition.make: ${what} reads the element of a body it is not inside; build what reads the element inside that body`,
    )
  }
  const outside = outsideRoots(node, env)
  if (Option.isSome(outside))
    throw new Error(
      `[metakit] Transition.make: ${what} reads "${Path.format(outside.value.segments)}", outside ${env.map(root => `"${root}"`).join(', ')}; build it from the paths the callback is given`,
    )
  refuseCallsApart(node)
  return node
}

/** The writes of one transition, snapshotted once and checked: no target twice, and none under another. */
const checkedWrites = <State, Input, Supplied>(
  writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>,
): ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>> => {
  const snapped = Object.freeze(
    Array.from(writes, write => {
      const target = Object.freeze(Array.from(write.target, segment => segment))
      const value = write.value
      return Object.freeze({ _tag: 'WriteEquation' as const, target, value })
    }),
  )
  const problem = writeTargetsProblem(snapped.map(write => write.target))
  if (Option.isSome(problem)) throw new Error(`[metakit] Transition.make ${problem.value}`)
  return snapped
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
  const { when, apply, emits, ensures } = config
  const whenExpr: ExprType<Env, boolean | null> = wrap(
    when === undefined ? Node.Lit({ value: true }) : closed(toNode(when(env)), 'its guard'),
  )
  const ensuresExpr: Option.Option<ExprType<PostEnv, boolean | null>> =
    ensures === undefined
      ? Option.none()
      : Option.some(
          wrap(
            closed(
              toNode(
                ensures({
                  state: Path.accessor(['state'], Option.some(state.ast)),
                  input: Path.accessor(['input'], Option.some(input.ast)),
                  supplied: Path.accessor(['supplied'], Option.some(supplied.ast)),
                  next: Path.accessor(['next'], Option.some(state.ast)),
                }),
              ),
              'its postcondition',
              [...roots, 'next'],
            ),
          ),
        )
  const writes = checkedWrites(apply(env))
  for (const write of writes)
    closed(nodeOf(write.value), `its write to "${Path.format(write.target)}"`)
  return ofSchemas<
    S['Type'],
    I['Type'],
    EmitOfEntries<Entries>,
    Path.EnvOf<Sup>,
    I['DecodingServices'] | I['EncodingServices']
  >({
    carried: [],
    stateSchema: Option.some(state),
    inputSchema: Option.some(input),
    suppliedSchema: Option.some(supplied),
    when: whenExpr,
    writes,
    emits: Array.from(emits?.(env) ?? [], ({ tag, fields, when }) => ({
      tag,
      fields: Array.from(fields, ([name, value]) => {
        rejectReservedField(name)
        return [name, closed(value, `its emit of "${tag}"`)] as const
      }),
      when: Option.map(when, node => closed(node, `its emit of "${tag}"`)),
    })),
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
): ReadonlyArray<Node.Node> => {
  const { when, writes, emits } = ownTransition(transition)
  return [
    when.node,
    ...writes.map(eq => eq.value.node),
    ...emits.flatMap(entry => [
      ...Option.toArray(entry.when),
      ...entry.fields.map(([, node]) => node),
    ]),
  ]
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
          const transition = ownTransition('default' in mod ? mod.default : mod)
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
