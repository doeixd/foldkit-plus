/**
 * Why a boolean term has the verdict it has on what is known: the smallest
 * parts of it that decide it, each with the value it has and the places it
 * read. A tool asks for it to say why a control is disabled or why a Message
 * was refused (`qty < stock`, read `qty = 2` and `stock = 2`). Nothing a step
 * runs imports this module, so a step computes none of it and a page that
 * never asks keeps none of it.
 *
 * It reads a term through its connectives as evaluation does: a conjunction
 * is decided by its false parts, a disjunction by its true ones, a refusal by
 * the refused parts, null by the null ones, and a term left open by the open
 * ones; a choice by the arm it takes, or by its condition where that arm is a
 * literal or the condition is not known. An `any` over a keyed list whose
 * test pins the key (as `Machine.each` asks a row's guard) is read in the one
 * row the key finds, the other rows failing on their key. Anything else is a
 * part as a whole.
 */
import { Option } from 'effect'
import type * as Expr from './expr.js'
import { pinOf } from './keyedPin.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { matchArm } from './ops/eval.js'
import { Settled, judgeNode, settleNode } from './ops/judge.js'
import type { Expr as Expression } from './path.js'
import { isHeldList } from './pathStore.js'
import { Dynamic, type Place, type Segment } from './place.js'
import type { Transition, TransitionEnv } from './transitionShape.js'
import type * as Verdict from './verdict.js'

/** A place a part read, with the value the environment holds there; none where it holds none whole. */
export interface Reading {
  readonly place: Place
  readonly value: Option.Option<unknown>
}

/**
 * A part of the term that decides its verdict: the subterm, what it
 * evaluates to on what is known (a value, null or a `Node.Refusal`; none where
 * it is left open), and each place it read. A part read in a row of a keyed
 * list reads that row's element, and its places name the row by its key
 * (`Graph.Dynamic.Key`).
 */
export interface Part<Env> {
  readonly term: Expression<Env, unknown>
  readonly value: Option.Option<unknown>
  readonly reads: ReadonlyArray<Reading>
}

/** A verdict, as `Expr.judge` gives it, with the parts that decide it. */
export interface Explanation<Env> {
  readonly verdict: Verdict.Verdict<Node.Refusal>
  readonly parts: ReadonlyArray<Part<Env>>
}

/** Where the element each binder in scope holds is: the place a bound read starts from. */
type Scope = ReadonlyMap<Node.Binder, Place>

/** What a node settles to on an environment: a value, null or a refusal; none where it is left open. */
type Settle = (node: Node.Node, env: unknown) => Option.Option<unknown>

const sameOutcome = (left: Option.Option<unknown>, right: Option.Option<unknown>): boolean =>
  Option.isNone(left)
    ? Option.isNone(right)
    : Option.isSome(right) &&
      (left.value === right.value || (Node.isRefusal(left.value) && Node.isRefusal(right.value)))

/**
 * Each place `node` reads, with what `env` holds there: a read of the
 * environment, of an element a fold in `scope` binds, or one an opaque term
 * declares. A read of an element no fold in scope binds is one a fold inside
 * `node` makes, and names no place.
 */
const readsIn = (
  node: Node.Node,
  env: unknown,
  scope: Scope,
  settle: Settle,
): ReadonlyArray<Reading> => {
  const inner = (part: Node.Node) => readsIn(part, env, scope, settle)
  return Node.$match(node, {
    Lit: () => [],
    Path: path =>
      Option.toArray(placeOf(path, scope)).map(place => ({ place, value: settle(path, env) })),
    Call: ({ args }) => args.flatMap(inner),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].flatMap(inner),
    Match: ({ on, cases, otherwise }) => [
      ...inner(on),
      ...cases.flatMap(([, arm]) => inner(arm)),
      ...Option.toArray(otherwise).flatMap(inner),
    ],
    Opaque: opaque =>
      Option.getOrElse(opaque.reads, () => []).map(segments => ({
        place: segments,
        value: settle(Node.Path({ segments, ast: Option.none() }), env),
      })),
    Rows: rows => [inner(Node.rowsSource(rows.over)), ...Node.rowsBody(rows).map(inner)].flat(),
  })
}

const placeOf = (path: Node.PathNode, scope: Scope): Option.Option<Place> =>
  path.bound === undefined
    ? Option.some(path.segments)
    : Option.map(Option.fromUndefinedOr(scope.get(path.bound)), base => [...base, ...path.segments])

const segmentKey = (segment: Segment): string =>
  typeof segment === 'string'
    ? JSON.stringify(segment)
    : Dynamic.$match(segment, {
        Key: ({ field, value }) => `key:${JSON.stringify(field)}=${Node.key(value)}`,
        At: ({ index }) => `at:${Node.key(index)}`,
      })

/** Each place once, in the order first read. */
const once = (readings: ReadonlyArray<Reading>): ReadonlyArray<Reading> => [
  ...new Map(readings.map(reading => [reading.place.map(segmentKey).join('/'), reading])).values(),
]

/**
 * The parts of a connective that decide `result`, the connective's value:
 * the refused ones of a refusal, those equal to `decisive` (false for `and`,
 * true for `or`) where it is the result, the null ones of null, every part
 * where none was decisive, and the open ones where it is left open.
 */
const deciding = (
  result: Option.Option<unknown>,
  values: ReadonlyArray<Option.Option<unknown>>,
  decisive: boolean,
): ReadonlyArray<number> => {
  const indices = values.map((_, index) => index)
  const where = (test: (held: unknown) => boolean) =>
    indices.filter(index => Option.exists(values[index]!, test))
  if (Option.isNone(result)) return indices.filter(index => Option.isNone(values[index]!))
  const held = result.value
  if (Node.isRefusal(held)) return where(Node.isRefusal)
  if (held === decisive || held === null) return where(each => each === held)
  if (held === !decisive) return indices
  return []
}

const explainNode = <Env>(
  node: Node.Node,
  env: unknown,
  scope: Scope,
  settle: Settle,
): ReadonlyArray<Part<Env>> => {
  const value = settle(node, env)
  const whole = (): ReadonlyArray<Part<Env>> => [
    { term: wrap<Env, unknown>(node), value, reads: once(readsIn(node, env, scope, settle)) },
  ]
  const each = (nodes: ReadonlyArray<Node.Node>): ReadonlyArray<Part<Env>> =>
    nodes.flatMap(part => explainNode<Env>(part, env, scope, settle))
  /** A literal arm decides nothing: the choice is decided by what chose it. */
  const arm = (taken: Node.Node, chooser: Node.Node): ReadonlyArray<Part<Env>> =>
    Node.$is('Lit')(taken) ? each([chooser]) : each([taken])

  return Node.$match(node, {
    Call: ({ op, args }) => {
      if (op.id === 'bool.not' && args.length === 1) return each(args)
      if (op.id !== 'bool.and' && op.id !== 'bool.or') return whole()
      const values = args.map(arg => settle(arg, env))
      const chosen = deciding(value, values, op.id === 'bool.or').map(index => args[index]!)
      // A law may decide a connective no single part does (`x and x`): it is a part whole.
      return chosen.length === 0 ? whole() : each(chosen)
    },
    If: branch => {
      // A condition that is not a boolean (open, null, refused) decides the choice itself.
      const cond = settle(branch.cond, env)
      if (Option.contains(cond, true)) return arm(branch.then, branch.cond)
      if (Option.contains(cond, false)) return arm(branch.otherwise, branch.cond)
      return each([branch.cond])
    },
    Match: match =>
      Option.match(settle(match.on, env), {
        onNone: () => each([match.on]),
        onSome: on => {
          const taken = matchArm(match, on)
          return 'arm' in taken ? arm(taken.arm, match.on) : each([match.on])
        },
      }),
    Rows: rows =>
      Option.getOrElse(
        // The row's answer must be the fold's, or another row decides it too.
        Option.map(pinnedRow(rows, env, scope, settle), ({ test, rowEnv, rowScope }) =>
          sameOutcome(settle(test, rowEnv), value)
            ? explainNode<Env>(test, rowEnv, rowScope, settle)
            : whole(),
        ),
        whole,
      ),
    Lit: whole,
    Path: whole,
    Opaque: whole,
  })
}

/**
 * The one row an `any` asks its test of, where its test pins a key the
 * environment holds and its list is a read the environment holds whole: a
 * held list's row at the key, or the one element of an array holding it.
 */
const pinnedRow = (
  rows: Node.Rows,
  env: unknown,
  scope: Scope,
  settle: Settle,
): Option.Option<{
  readonly test: Node.Node
  readonly rowEnv: unknown
  readonly rowScope: Scope
}> => {
  const source = Node.rowsSource(rows.over)
  if (rows.fold.id !== 'any' || Option.isNone(rows.where) || !Node.$is('Path')(source))
    return Option.none()
  const test = rows.where.value
  return Option.flatMap(pinOf(rows), pin => {
    if (pin.negated) return Option.none()
    return Option.flatMap(
      Option.all([
        placeOf(source, scope),
        settle(source, env),
        Option.filter(settle(pin.value, env), key => key !== null && !Node.isRefusal(key)),
      ]),
      ([listPlace, list, key]) =>
        Option.map(rowAt(list, pin.field, key), element => ({
          test,
          rowEnv: Object.assign({}, env, { [rows.binder.slot]: element }),
          rowScope: new Map(scope).set(rows.binder, [
            ...listPlace,
            Dynamic.Key({ field: pin.field, value: Node.Lit({ value: key }) }),
          ]),
        })),
    )
  })
}

/** The row of `list` whose `field` is `key`: a held list's by its index, where `field` is its key, or an array's only one. */
const rowAt = (list: unknown, field: string, key: unknown): Option.Option<unknown> => {
  if (isHeldList(list)) {
    if (field !== list.keyField) return Option.none()
    return Option.flatMap(list.keyOf(key), found => list.get(found))
  }
  if (!Array.isArray(list)) return Option.none()
  const found = list.filter(
    each =>
      typeof each === 'object' &&
      each !== null &&
      Object.hasOwn(each, field) &&
      Reflect.get(each, field) === key,
  )
  return found.length === 1 ? Option.some(found[0]) : Option.none()
}

const settlerOf =
  (options: Expr.ReaderOptions | undefined): Settle =>
  (node, env) =>
    Settled.$match(settleNode(node, env, options?.foreign, options?.rewritePolicy), {
      Known: ({ value }) => Option.some(value),
      Open: () => Option.none(),
    })

/**
 * Why `expr` has the verdict `Expr.judge` gives it on `partialEnv`: that
 * verdict, and the smallest parts of `expr` that decide it, each with its
 * value and the places it read. For a false verdict, the false parts; for a
 * refused one, the refused parts; for `Unknown`, the parts left open; for a
 * true one, the parts that make it hold.
 */
export const explain = <Env>(
  expr: Expression<Env, boolean | null>,
  partialEnv: NoInfer<Expr.PartialEnv<Env>>,
  options?: Expr.ReaderOptions,
): Explanation<Env> => ({
  verdict: judgeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy),
  parts: explainNode<Env>(expr.node, partialEnv, new Map(), settlerOf(options)),
})

/**
 * Why `transition`'s guard has the verdict `Transition.can` gives it on
 * `partial`: give it the state and input of a refused step to ask what
 * refused it, or a partial state to ask why a control is disabled or pending.
 */
export const explainGuard = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  partial: NoInfer<Expr.PartialEnv<TransitionEnv<State, Input, Supplied>>>,
  options?: Expr.ReaderOptions,
): Explanation<TransitionEnv<State, Input, Supplied>> => explain(transition.when, partial, options)
