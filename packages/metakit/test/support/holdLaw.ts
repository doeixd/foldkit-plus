/**
 * W12 item 67 phase 0: what the differential law and the hold plan's own
 * round-trip laws hold readers to. A reader's answer is an `Outcome`: a value
 * (null included), a refusal with its reason, or a decline by name (a reader
 * that cannot answer says so, which is never a disagreement). Two outcomes
 * agree when both are values `sameAnswer` calls equal or both are refusals
 * for one reason.
 *
 * A disagreement the code still gives is kept in a list keyed by the issue
 * that reports it and asserted to still disagree, so the commit that fixes it
 * goes red here until the marker is removed (phase 0 "lands red").
 */
import { Match, Option, Result, Schema } from 'effect'
import { expect } from 'vitest'
import { Expr, Node, Path, Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import { residualizeNode, sameAnswer } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'

/** What a reader answered at one environment. */
export type Outcome =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'refused'; readonly reason: string }
  /** A judge's `False`: the predicate is false, null or refused, which it does not tell apart. */
  | { readonly kind: 'notTrue' }
  | { readonly kind: 'declined'; readonly why: string }

export const value = (answer: unknown): Outcome => ({ kind: 'value', value: answer })
export const declined = (why: string): Outcome => ({ kind: 'declined', why })
export const refused = (reason: string): Outcome => ({ kind: 'refused', reason })
const notTrue: Outcome = { kind: 'notTrue' }

/** A raw answer (a value or a `Node.Refusal`) as an outcome. */
export const outcomeOf = (answer: unknown): Outcome =>
  Node.isRefusal(answer) ? refused(answer.reason) : value(answer)

/** `Expr.evalResult`'s result as an outcome. */
export const resultOutcome = (result: Result.Result<unknown, Node.Refusal>): Outcome =>
  Result.match(result, { onSuccess: outcomeOf, onFailure: refusal => refused(refusal.reason) })

/** Whether `got` agrees with the reference's `want`; a decline agrees with anything. */
export const agrees = (want: Outcome, got: Outcome): boolean => {
  if (got.kind === 'declined' || want.kind === 'declined') return true
  if (got.kind === 'notTrue') return !(want.kind === 'value' && want.value === true)
  if (want.kind === 'notTrue') return !(got.kind === 'value' && got.value === true)
  if (want.kind === 'refused' || got.kind === 'refused') {
    return want.kind === 'refused' && got.kind === 'refused' && want.reason === got.reason
  }
  // A pass-through term may return an opaque object outside logical equality.
  // Only returning the very same object witnesses agreement in that case.
  try {
    return sameAnswer(want.value, got.value)
  } catch (error) {
    if (Node.isRefusal(error) && error.reason === 'unsupported')
      return Object.is(want.value, got.value)
    throw error
  }
}

/**
 * `thunk`'s answer; a decline where it threw a named refusal (a
 * `LowerUnsupportedError`, or an error MetaKit names, `[metakit…`); anything
 * else it threw is a crash, which agrees with no answer.
 */
export const caught = (thunk: () => Outcome): Outcome => {
  try {
    return thunk()
  } catch (error) {
    return thrown(error)
  }
}

const thrown = (error: unknown): Outcome => {
  const message = error instanceof Error ? error.message : String(error)
  return error instanceof LowerUnsupportedError || message.startsWith('[metakit')
    ? declined(message)
    : refused(`crashed: ${message}`)
}

/** The reference: `Expr.evalResult`. */
export const referenceOutcome = <Env, A>(
  expr: Expr.Expr<Env, A>,
  env: Env,
  options?: Expr.ReaderOptions,
): Outcome => resultOutcome(Expr.evalResult(expr, env, options))

/** `Compile.expr`, or a decline where it lowers no code for `expr`. */
export const compiledOutcome = <Env, A>(expr: Expr.Expr<Env, A>, env: Compile.Held<Env>): Outcome =>
  caught(() => {
    const answer = Compile.expr(expr)(env)
    return answer.ok ? value(answer.value) : refused(answer.refusal.reason)
  })

/** `Expr.residualize` over `known`, then the reference over `env`. */
export const residualOutcome = <Env, A>(
  expr: Expr.Expr<Env, A>,
  known: Expr.PartialEnv<Env>,
  env: Env,
): Outcome => caught(() => referenceOutcome(Expr.residualize(expr, known), env))

/**
 * The known parts of `value` that leave out one thing at some depth: a
 * record's field, or one field of a record inside a list, an `Option` or
 * another record (a row known in part). A keyed list is kept whole: its rows
 * held in part need its Schema (`Keyed.partial`). At most `limit`, outermost
 * first.
 */
const partsOf = (value: unknown, limit = 24): ReadonlyArray<unknown> => {
  const out: Array<unknown> = []
  const walk = (current: unknown, rebuild: (part: unknown) => unknown): void => {
    if (out.length >= limit || current === null || typeof current !== 'object') return
    if (Option.isOption(current)) {
      if (Option.isSome(current)) walk(current.value, part => rebuild(Option.some(part)))
      return
    }
    if (Array.isArray(current)) {
      current.forEach((each, at) =>
        walk(each, part => rebuild(current.map((row, index) => (index === at ? part : row)))),
      )
      return
    }
    if (Object.getPrototypeOf(current) !== Object.prototype) return
    const fields = Object.entries(current)
    for (const [key, field] of fields) {
      if (out.length >= limit) return
      out.push(rebuild(Object.fromEntries(fields.filter(([name]) => name !== key))))
      walk(field, part => rebuild({ ...Object.fromEntries(fields), [key]: part }))
    }
  }
  walk(value, part => part)
  return out
}

/**
 * `Expr.residualize` over each known part of `env` that leaves out one thing
 * at some depth (`partsOf`), then the reference over `env`: the first outcome
 * that disagrees with `want`, or `want` where every part agrees. It declines
 * an `env` outside the domain of an answer (`covers`).
 */
const residualOverParts = <Env, A>(
  schema: Schema.Top,
  expr: Expr.Expr<Env, A>,
  env: Env,
  want: Outcome,
): Outcome => {
  if (!covers(schema)(env)) return declined('outside the domain of an answer')
  for (const part of partsOf(env)) {
    const got = caught(() =>
      referenceOutcome(Expr.fromNode<Env, A>(residualizeNode(Path.nodeOf(expr), part)), env),
    )
    if (!agrees(want, got)) return got
  }
  return want
}

/** `Expr.judge` over `known`: `True` is true, `False` is not true, `Unknown` declines. */
export const judgeOutcome = <Env>(
  expr: Expr.Expr<Env, boolean | null>,
  known: Expr.PartialEnv<Env>,
): Outcome =>
  caught(() =>
    Verdict.match(Expr.judge(expr, known), {
      True: () => value(true),
      False: () => notTrue,
      Unknown: ({ reason }) => declined(`Unknown: ${reason}`),
    }),
  )

/**
 * `Abstract.checkInvariant` asked of `goal` over the domain of `covers(schema)`,
 * as an answer at one covered `env`: `True` says the goal is true there; a
 * `False` or `Unknown` says nothing of one environment, so declines.
 */
export const abstractOutcome = <S extends Schema.Top>(
  schema: S,
  goal: Expr.Expr<S['Type'], boolean | null>,
): Outcome =>
  caught(() =>
    Verdict.match(Abstract.checkInvariant(schema, goal), {
      True: () => value(true),
      False: () => declined('False, a claim about some admitted value'),
      Unknown: ({ reason }) => declined(`Unknown: ${reason}`),
    }),
  )

/** A kept pipeline's outcome; one that cannot answer yet (`Incomplete`) declines by its reason. */
export const keptOutcome = <A>(outcome: Kept.KeptOutcome<A>): Outcome =>
  Match.valueTags(outcome, {
    Value: ({ value: kept }) => value(kept),
    Refused: ({ refusal }) => refused(refusal.reason),
    Incomplete: ({ reason }) => declined(`Incomplete: ${reason}`),
  })

/** A value with its `Option`s, sets and keyed lists named, for a fixture that can be read and replayed. */
export const show = (held: unknown): string =>
  // A function replacer, so `this[key]` is the value before its own `toJSON` (an Option's) ran.
  JSON.stringify(held, function (this: Readonly<Record<string, unknown>>, key, json: unknown) {
    const each = Object.getOwnPropertyDescriptor(this, key)?.value
    return typeof each === 'object' && each !== null ? described(each) : plainly(json)
  })

/** A leaf JSON keeps but cannot spell (NaN, an infinity, undefined, a bigint), named. */
const plainly = (each: unknown): unknown =>
  typeof each === 'number' && !Number.isFinite(each)
    ? { number: String(each) }
    : each === undefined
      ? { undefined: true }
      : typeof each === 'bigint'
        ? { bigint: String(each) }
        : each

/** An object as the readers may see it: what an `Option` holds beside its parts, a collection's members, a class, symbol and hidden keys. */
const described = (each: object): unknown => {
  const own = Reflect.ownKeys(each)
  const symbols = own.filter(name => typeof name === 'symbol').map(String)
  const hidden = own.filter(
    name => typeof name === 'string' && !Object.getOwnPropertyDescriptor(each, name)?.enumerable,
  )
  const marks = {
    ...(symbols.length > 0 ? { symbols } : {}),
    ...(hidden.length > 0 && !Array.isArray(each) ? { hidden } : {}),
  }
  if (Option.isOption(each)) {
    const getter = Object.getOwnPropertyDescriptor(each, 'value')?.get !== undefined
    const extra = Object.keys(each).filter(name => !['_id', '_tag', 'value'].includes(name))
    return {
      Option: each._tag,
      ...(getter ? { getter: true } : Option.isSome(each) ? { value: each.value } : {}),
      ...(extra.length > 0 ? { extra } : {}),
      ...marks,
    }
  }
  if (Keyed.isKeyed(each)) return { Keyed: Keyed.toArray(each) }
  if (each instanceof Date) return { Date: each.getTime() }
  if (each instanceof Set) return { Set: [...each], ...marks }
  if (each instanceof Map) return { Map: [...each], ...marks }
  if (ArrayBuffer.isView(each))
    return { [each.constructor.name]: Array.from(new Uint8Array(each.buffer)) }
  const proto: unknown = Object.getPrototypeOf(each)
  const named = proto !== Object.prototype && proto !== null && !Array.isArray(each)
  const getters = Object.keys(each).filter(name => Object.getOwnPropertyDescriptor(each, name)?.get)
  if (!named && Object.keys(marks).length === 0 && getters.length === 0) return each
  return {
    ...(named ? { class: each.constructor.name } : {}),
    ...(getters.length > 0 ? { getters } : {}),
    ...marks,
    fields: Object.fromEntries(
      Object.keys(each)
        .filter(name => !getters.includes(name))
        .map(name => [name, Object.getOwnPropertyDescriptor(each, name)?.value]),
    ),
  }
}

/**
 * A known disagreement: `reader` answers `got` where the reference answers
 * `want`. Asserts the two still disagree, naming the issue, so the fix that
 * makes them agree fails here and the test becomes an agreement test.
 */
export const stillDisagrees = (issue: number, want: Outcome, got: Outcome): void => {
  expect(
    agrees(want, got),
    `#${issue} no longer reproduces (${show(got)} now agrees with ${show(want)}): the fix landed, so assert the agreement and drop this marker`,
  ).toBe(false)
}

/** The readers the differential law holds to the reference. */
export const readers = [
  'compiled',
  'residual over nothing',
  'residual over one field',
  'residual over everything',
  /** Residualized over each known part that leaves out one thing at some depth (`partsOf`). */
  'residual over a part at every depth',
  'judge over nothing',
  'judge over everything',
  'abstract',
  'kept, fresh',
  'kept, initialised',
  'kept, stepped',
  'visible, made',
  'visible, enqueued',
  /** The value the reference gives is admitted by the Schema the term declares for it (`Rec.schemaOf`). */
  'declared result',
  /** A term the plan reads alike, named by the family that draws it (`twin`). */
  'twin',
] as const
export type Reader = (typeof readers)[number]

/** One generated case of the differential law: a term over an admitted environment. */
export interface LawCase {
  /** The shape of row 267 H (or a family of its own) the case was drawn for. */
  readonly family: string
  /** The reference at `node`, and each reader's answer at it, for the shrinker to replay. */
  readonly at: (node: Node.Node) => {
    readonly want: Outcome
    readonly got: (reader: Reader) => Outcome
  }
  readonly node: Node.Node
  /** The environment, printed, restricted to the fields `node` reads. */
  readonly env: (node: Node.Node) => string
}

/**
 * A case of `expr` over `schema` at `env`. `known` are the partial
 * environments residualize and the judge are given (nothing, one field,
 * everything); `twin` is an outcome the plan says reads as `expr` does.
 */
export const lawCase = <S extends Schema.Top>(c: {
  readonly family: string
  readonly schema: S
  readonly expr: Expr.Expr<S['Type'], unknown>
  readonly env: S['Type'] & Compile.Held<S['Type']>
  readonly known: readonly [
    Expr.PartialEnv<S['Type']>,
    Expr.PartialEnv<S['Type']>,
    Expr.PartialEnv<S['Type']>,
  ]
  readonly visible?: (expr: Expr.Expr<S['Type'], unknown>) => readonly [Outcome, Outcome]
  readonly twin?: () => Outcome
}): LawCase => ({
  family: c.family,
  node: Path.nodeOf(c.expr),
  env: node => {
    const env: unknown = c.env
    return typeof env === 'object' && env !== null
      ? show(Object.fromEntries(Object.entries(env).filter(([name]) => readsField(node, name))))
      : show(env)
  },
  at: node => {
    const expr = Expr.fromNode<S['Type'], unknown>(node)
    const predicate = Expr.fromNode<S['Type'], boolean | null>(node)
    const want = referenceOutcome(expr, c.env)
    // A predicate refused on an admitted environment is still asked: a `True` there does not hold.
    const isPredicate =
      (want.kind === 'value' && (typeof want.value === 'boolean' || want.value === null)) ||
      (want.kind === 'refused' && Node.$is('Call')(node) && node.op.returns === 'boolean')
    const [nothing, one, everything] = c.known
    const visible = lazily(() =>
      c.visible === undefined
        ? ([declined('no machine'), declined('no machine')] as const)
        : caughtPair(() => c.visible!(expr)),
    )
    const kept = lazily(() => keptOutcomes(expr, c.env))
    const asked = (answer: () => Outcome) => () =>
      isPredicate ? answer() : declined('not a predicate')
    const table: Readonly<Record<Reader, () => Outcome>> = {
      compiled: () => compiledOutcome<S['Type'], unknown>(expr, c.env),
      'residual over nothing': () => residualOutcome(expr, nothing, c.env),
      'residual over one field': () => residualOutcome(expr, one, c.env),
      'residual over everything': () => residualOutcome(expr, everything, c.env),
      'residual over a part at every depth': () => residualOverParts(c.schema, expr, c.env, want),
      'judge over nothing': asked(() => judgeOutcome(predicate, nothing)),
      'judge over everything': asked(() => judgeOutcome(predicate, everything)),
      abstract: asked(() =>
        covers(c.schema)(c.env)
          ? abstractOutcome(c.schema, predicate)
          : declined('outside the domain of an answer'),
      ),
      'kept, fresh': () => kept()[0],
      'kept, initialised': () => kept()[1],
      'kept, stepped': () => kept()[2],
      'visible, made': () => visible()[0],
      'visible, enqueued': () => visible()[1],
      // The declared Schema is carried by the term built, not its node: a shrunk term has none.
      'declared result': () =>
        node === Path.nodeOf(c.expr)
          ? declaredResult(c.expr, want)
          : declined('no declared Schema'),
      // The twin is of the drawn term; a shrunk term has none.
      twin: () =>
        c.twin === undefined || node !== Path.nodeOf(c.expr) ? declined('no twin') : c.twin(),
    }
    return { want, got: reader => table[reader]() }
  },
})

const lazily = <A>(make: () => A): (() => A) => {
  let made: Option.Option<A> = Option.none()
  return () =>
    Option.getOrElse(made, () => {
      const fresh = make()
      made = Option.some(fresh)
      return fresh
    })
}

const caughtPair = (thunk: () => readonly [Outcome, Outcome]): readonly [Outcome, Outcome] => {
  try {
    return thunk()
  } catch (error) {
    const why = thrown(error)
    return [why, why]
  }
}

/** Whether `node` reads the top-level field `name` (a path whose first segment it is). */
const readsField = (node: Node.Node, name: string): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: ({ segments, bound }) => bound === undefined && segments[0] === name,
    Call: ({ args }) => args.some(arg => readsField(arg, name)),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].some(each => readsField(each, name)),
    Match: ({ on, cases, otherwise }) =>
      [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].some(each =>
        readsField(each, name),
      ),
    Opaque: () => true,
    Rows: rows =>
      [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].some(each => readsField(each, name)),
  })

const opened = (value: unknown) => (Option.isOption(value) ? value : Option.some(value))

/** What stands at `segments` of `env`, each Option on the way and at the end opened. */
const heldThrough = (segments: ReadonlyArray<string>, env: unknown): Option.Option<unknown> =>
  segments.reduce<Option.Option<unknown>>(
    (at, segment) =>
      Option.flatMap(at, value => Option.flatMap(Path.readStored([segment], value), opened)),
    Option.some(env),
  )

/**
 * A kept pipeline of `expr`, where it extracts one: evaluated afresh, started
 * on every row, and started on all but the last row then stepped by adding it.
 */
const keptOutcomes = <Env>(
  expr: Expr.Expr<Env, unknown>,
  env: Env,
): readonly [Outcome, Outcome, Outcome] => {
  try {
    const { sourcePath, pipeline } = Kept.fromExpr(expr)
    const list = Option.getOrUndefined(heldThrough(sourcePath, env))
    // A list held in part is not its rows: no caller hands a pipeline its known rows as the list.
    const rows = Array.isArray(list)
      ? list
      : Keyed.isKeyed(list) && list.whole
        ? Keyed.toArray(list)
        : undefined
    if (rows === undefined) {
      const why = declined('the source is no list the caller can hand over')
      return [why, why, why]
    }
    const entries = rows.map((row, at) => [at, row] as const)
    // The step starts where the environment held every row but the last, as a runtime's would.
    const before = Array.isArray(list) ? storedWithout(env, sourcePath, rows.slice(0, -1)) : env
    const start = Kept.initPipeline(pipeline, entries.slice(0, -1), before)
    const last = entries.at(-1)
    return [
      keptOutcome(Kept.evaluatePipeline(pipeline, entries, env)),
      keptOutcome(Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries, env))),
      last === undefined
        ? keptOutcome(Kept.pipelineOutcome(start))
        : keptOutcome(
            Kept.pipelineOutcome(
              Kept.stepPipeline(start, [Kept.addedDelta(last[0], last[1])]).state,
            ),
          ),
    ]
  } catch (error) {
    const why = thrown(error)
    return [why, why, why]
  }
}

/** `env` with the top-level list at `path` (one segment) held as `rows`; deeper paths keep `env`. */
const storedWithout = (
  env: unknown,
  path: ReadonlyArray<string>,
  rows: ReadonlyArray<unknown>,
): unknown =>
  path.length === 1 && typeof env === 'object' && env !== null ? { ...env, [path[0]!]: rows } : env

/** Where `expr` declares the Schema of its result, the reference's value must be one it admits. */
const declaredResult = <Env>(expr: Expr.Expr<Env, unknown>, want: Outcome): Outcome => {
  if (want.kind !== 'value' || want.value === null) return declined('no value to check')
  return caught(() =>
    Option.match(Rec.schemaOf(expr), {
      onNone: () => declined('no declared Schema'),
      // A term gives a value as it is read: a place of the Schema takes it as a write stores it.
      onSome: schema => {
        const At = Schema.Struct({ given: Schema.NullOr(schema) })
        const put = Transition.make({
          state: At,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state.given, Expr.fromNode(Node.Lit({ value: want.value }))),
          ],
        })
        return Result.match(Transition.step(put, { given: null }, {}), {
          onFailure: () => refused('refused by the declared Schema'),
          onSuccess: ({ state }) =>
            Schema.is(At)(state)
              ? value(Expr.evaluate(Path.from(At).given, state))
              : refused('not admitted by the declared Schema'),
        })
      },
    }),
  )
}

/** A disagreement the law found, shrunk, as a fixture that replays. */
export interface Disagreement {
  readonly family: string
  readonly reader: Reader
  readonly term: string
  readonly env: string
  readonly want: string
  readonly got: string
  /** How to regenerate the unshrunk case. */
  readonly replay: string
}

const size = (node: Node.Node): number =>
  1 + children(node).reduce((sum, child) => sum + size(child), 0)

const children = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Call: ({ args }) => args,
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on }) => [on],
    Opaque: () => [],
    Rows: rows => [Node.rowsSource(rows.over)],
  })

/** `node` with its `at`th child replaced by `by`, for the kinds whose children the shrinker rebuilds. */
const withChild = (node: Node.Node, at: number, by: Node.Node): Option.Option<Node.Node> =>
  Node.$match(node, {
    Lit: () => Option.none(),
    Path: () => Option.none(),
    Call: call =>
      Option.some(
        Node.Call({ op: call.op, args: call.args.map((arg, i) => (i === at ? by : arg)) }),
      ),
    If: ({ cond, then, otherwise }) => {
      const parts = [cond, then, otherwise].map((part, i) => (i === at ? by : part))
      return Option.some(Node.If({ cond: parts[0]!, then: parts[1]!, otherwise: parts[2]! }))
    },
    Match: match =>
      Option.some(Node.Match({ on: by, cases: match.cases, otherwise: match.otherwise })),
    Opaque: () => Option.none(),
    Rows: () => Option.none(),
  })

/** Every term one step smaller than `node`: a subterm replaced by one of its children or by a literal. */
const smaller = function* (node: Node.Node): Generator<Node.Node> {
  for (const child of children(node)) yield child
  for (const literal of [null, true, false, 0]) {
    if (!(Node.$is('Lit')(node) && Object.is(node.value, literal)))
      yield Node.Lit({ value: literal })
  }
  const parts = children(node)
  for (let at = 0; at < parts.length; at++) {
    for (const part of smaller(parts[at]!)) {
      const rebuilt = withChild(node, at, part)
      if (Option.isSome(rebuilt)) yield rebuilt.value
    }
  }
}

/** How two outcomes disagree: their kinds and, for values, their types. */
const signature = (want: Outcome, got: Outcome): string =>
  [want, got]
    .map(each =>
      each.kind === 'value'
        ? `value:${each.value === null ? 'null' : typeof each.value}`
        : each.kind,
    )
    .join('/')

/**
 * The smallest term `case_` still disagrees on for `reader`, reached by
 * replacing a subterm by a child or a literal and replaying the reference
 * and the reader at each step.
 */
export const shrink = (case_: LawCase, reader: Reader, replay: string): Disagreement => {
  let node = case_.node
  const first = case_.at(node)
  const kind = signature(first.want, first.got(reader))
  // A candidate must disagree the same way, so a shrink does not trade one fault for another.
  const disagrees = (candidate: Node.Node): boolean => {
    try {
      const { want, got } = case_.at(candidate)
      const answer = got(reader)
      return !agrees(want, answer) && signature(want, answer) === kind
    } catch {
      return false
    }
  }
  for (let progress = true; progress;) {
    progress = false
    for (const candidate of smaller(node)) {
      if (size(candidate) < size(node) && disagrees(candidate)) {
        node = candidate
        progress = true
        break
      }
    }
  }
  const { want, got } = case_.at(node)
  return {
    family: case_.family,
    reader,
    term: Expr.show(Expr.fromNode(node)),
    env: case_.env(node),
    want: show(want),
    got: show(got(reader)),
    replay,
  }
}

/**
 * The disagreements of `case_` that a reader gives, each shrunk. A reader
 * whose answer agrees or which declines by name contributes nothing.
 */
export const disagreementsOf = (case_: LawCase, replay: string): ReadonlyArray<Disagreement> => {
  const { want, got } = case_.at(case_.node)
  return readers
    .filter(reader => !agrees(want, got(reader)))
    .map(reader => shrink(case_, reader, replay))
}

/**
 * A known disagreement of the generated law: a family and reader it shows
 * on, the issue that reports it, and why.
 */
export interface Known {
  readonly issue: number | 'unfiled'
  /** The family it shows in; every family where none is named. */
  readonly family?: string
  /** The readers it shows in. */
  readonly readers: ReadonlyArray<Reader>
  /**
   * What the shrunk fixture (`term @ env => got`) holds, which tells this
   * disagreement from another of the same family and reader.
   */
  readonly holds?: RegExp
  readonly why: string
}

/** Whether `found` is the disagreement `known` names. */
export const isKnown = (known: Known, found: Disagreement): boolean =>
  (known.family === undefined || known.family === found.family) &&
  known.readers.includes(found.reader) &&
  (known.holds === undefined || known.holds.test(`${found.term} @ ${found.env} => ${found.got}`))

/**
 * A known break of a law that is not one reader against another (a write
 * whose result its Schema refuses, a fact proved of a state that refutes it):
 * asserts `holds` is still false, naming the issue.
 */
export const stillBroken = (issue: number, law: string, holds: boolean): void => {
  expect(
    holds,
    `#${issue} no longer reproduces (${law} now holds): the fix landed, so assert the law and drop this marker`,
  ).toBe(false)
}
