/**
 * The five laws of the equality design (row 296, `#904`,
 * `docs/design/metakit-equality-congruence-DESIGN.md`) asked over small
 * enumerated inputs and the review's shapes (H1–H5), across every reader
 * (`reference`, `Compile.expr`, `Compile.transition`, `Interpreter.prepare`,
 * `Interpreter.load`, `Expr.residualize`), judged by an independent
 * logical-value oracle (`support/logicalOracle.ts`):
 *
 * 1. **Congruence.** Two values the kernel (`same`) calls equal give answers
 *    the referee calls one under every primitive operator, at every place
 *    beside every other operand of a pool, and inside a list and a record.
 * 2. **Answers are logical.** Every reader's answer, every operator's result
 *    on logical operands, and every literal ingress lies in the logical domain
 *    at every depth (checked by the independent oracle, walking keyed rows and
 *    requiring every read the oracle expects to succeed to succeed).
 * 3. **A whole value reads as its parts.** A whole record equals the record of
 *    its parts' reads (`rec.get(read(s), k)` agrees with `read(s.k)`), and
 *    each list position and keyed row reads as its logical row.
 * 4. **An index changes no answer.** For every list operator and every keyed
 *    list `k`, `f(k, …)` agrees with `f(rowsOf(k), …)`, refusals included.
 * 5. **Stored equality is finer than logical equality (qualified).** For
 *    stored values `s`, `t` of the same Schema at the same place whose reads
 *    both succeed, `sameStored(s, t)` implies `same(read(s), read(t))`.
 *
 * Until Steps 2–9 land, each class of fault is recorded as a known entry keyed
 * `#904` in `small-agreement-equality.test.ts` that must keep reproducing red.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { Arr, Expr, Node, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreArity, coreOps, same } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Language from '@doeixd/metakit/language'
import { enumerateForSchema } from '../../src/conformanceEnumerate.js'
import { readSegments } from '../../src/pathRead.js'
import { sameAnswer } from '../../src/ops/sameAnswer.js'
import { isHeldList, rowsOf } from '../../src/pathStore.js'
import { isPlainObject } from '../../src/platform.js'
import { sameStored } from '../../src/storedSame.js'
import {
  domainViolations,
  expectedLogical,
  isLogicalValue,
  oracleEqual,
  Place,
} from './logicalOracle.js'
import {
  answered,
  attempt,
  bump,
  compare,
  expectAgreement,
  tally,
  toHeldOptions,
  type Answer,
  type Found,
  type Known,
  type Scope,
  type Tally,
} from './smallAgreement.js'

export { domainViolations, expectedLogical, isLogicalValue, oracleEqual, Place }

// ---------------------------------------------------------------------------
// Schemas and their independent declared-place tables

const Row = Schema.Struct({ id: Schema.Int })
const Lines = Arr.keyed(Row, row => row.id)
const RecordSchema = Schema.Struct({ tags: Sets.of(Schema.String), a: Schema.Option(Schema.Int) })
/** The main state: a record holding a set and an `Option`, and a keyed list. */
const Held = Schema.Struct({ p: RecordSchema, lines: Lines })
/** The same state with its list as plain rows: the other Schema of a held list's pair. */
const Plain = Schema.Struct({ p: RecordSchema, lines: Schema.Array(Row) })

/** Keyed list whose rows hold an `Option` field (H5: oracle must walk keyed rows). */
const OptRow = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.Int) })
const OptRows = Arr.keyed(OptRow, row => row.id)
const KeyedOptState = Schema.Struct({ rows: OptRows })

/** Plain Option-shaped record beside a genuine `Option` (H5: place disambiguates). */
const PlainSomeSchema = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
const PlainTaggedState = Schema.Struct({ plain: PlainSomeSchema, opt: Schema.Option(Schema.Int) })

/** Optional-key struct (absent field materializes as `null`). */
const OptionalRecInner = Schema.Struct({ a: Schema.optionalKey(Schema.Int), b: Schema.Int })
const OptionalRecState = Schema.Struct({ p: OptionalRecInner })

/** Untagged ambiguous union of two optional-key structs (H4). */
const OptA = Schema.Struct({ a: Schema.optionalKey(Schema.Int) })
const OptB = Schema.Struct({ b: Schema.optionalKey(Schema.Int) })
const AmbiguousOptionalState = Schema.Struct({ u: Schema.Union([OptA, OptB]) })

// H4: both reader entry points must reject this place before preparing a reader,
// even if a particular stored value would be unambiguous to the logical oracle.
const held = Schema.Option(Schema.Int)
const tagged = 'a union mixing Option with a struct tagged Some or None'
const open = 'a union mixing Option with Unknown or Any'
export const ambiguousOptionReads = [
  { name: 'Some', other: PlainSomeSchema, plain: { _tag: 'Some', value: 1 }, reason: tagged },
  { name: 'None', other: Schema.TaggedStruct('None', {}), plain: { _tag: 'None' }, reason: tagged },
  { name: 'Unknown', other: Schema.Unknown, plain: { _tag: 'Some', value: 1 }, reason: open },
  { name: 'Any', other: Schema.Any, plain: { _tag: 'None' }, reason: open },
].flatMap(({ name, other, plain, reason }) =>
  [Schema.Union([held, other]), Schema.Union([other, held])].map((u, index) => ({
    name: index === 0 ? 'Option before ' + name : name + ' before Option',
    schema: Schema.Struct({ u }),
    inputs: [{ u: Option.some(1) }, { u: plain }, { u: Option.none() }],
    reason,
  })),
)

/** Scalar text state for lone-surrogate reads (H3; also loadable via `Interpreter.load`). */
const TextState = Schema.Struct({ s: Schema.String })

/** Record keyed by strings around lone surrogates (H3). */
const RecSurrogateState = Schema.Struct({ rec: Schema.Record(Schema.String, Schema.Int) })

const RecordPlace = Place.struct({
  tags: { place: Place.set(Place.text()) },
  a: { place: Place.option(Place.scalar()) },
})
const RowPlace = Place.struct({ id: { place: Place.scalar() } })
const OptRowPlace = Place.struct({
  id: { place: Place.scalar() },
  note: { place: Place.option(Place.scalar()) },
})
const PlainSomePlace = Place.struct({
  _tag: { place: Place.literal('Some') },
  value: { place: Place.scalar() },
})
const OptionalRecPlace = Place.struct({
  a: { place: Place.scalar(), optional: true },
  b: { place: Place.scalar() },
})
const AmbiguousOptionalPlace = Place.union([
  {
    admits: Schema.is(OptA),
    place: Place.struct({ a: { place: Place.scalar(), optional: true } }),
  },
  {
    admits: Schema.is(OptB),
    place: Place.struct({ b: { place: Place.scalar(), optional: true } }),
  },
])

type Env = Readonly<Record<string, unknown>>

const profile = Language.safeIntK3
export const operators = Object.values(coreOps)

const call = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op: coreOps[id], args })

export const pathAt = (
  root: unknown,
  segments: ReadonlyArray<string>,
): Expr.Expr<never, unknown> => {
  let at: unknown = root
  for (const segment of segments)
    at = typeof at === 'object' && at !== null ? Reflect.get(at, segment) : undefined
  if (!Path.isPath(at)) throw new Error(`no path at ${segments.join('.')}`)
  return at as Expr.Expr<never, unknown>
}

const typedRead = (schema: Schema.Top, segments: ReadonlyArray<string>): Node.Node =>
  pathAt(Path.forSchema(schema), segments).node

const reasons: ReadonlyArray<Node.Refusal['reason']> = [
  'unsafe-integer',
  'non-finite',
  'ill-typed',
  'unmatched',
  'unportable',
  'unsupported',
  'failed',
  'duplicate-key',
  'ambiguous',
]

const toRefusal = (refusal: {
  readonly reason: string
  readonly at: string
  readonly detail: string
}): Node.Refusal => {
  const reason = reasons.find(each => each === refusal.reason)
  return new Node.Refusal({
    reason: reason ?? 'unsupported',
    at: refusal.at,
    detail: refusal.detail,
  })
}

// ---------------------------------------------------------------------------
// The readers: reference, Compile.expr, Compile.transition, Interpreter.prepare,
// Interpreter.load, and Expr.residualize (with empty environment).

export const readerNames = [
  'reference',
  'Compile.expr',
  'Compile.transition',
  'Interpreter.prepare',
  'Interpreter.load',
  'Expr.residualize',
] as const

export type ReaderName = (typeof readerNames)[number]

/** One compiled/prepared evaluation function per reader, or a decline reason where a reader declined by name. */
export interface ReaderPlan {
  readonly name: ReaderName
  readonly eval: Result.Result<(env: unknown) => unknown, string>
}

const referenceEval = (node: Node.Node, env: unknown): unknown => {
  const result = Expr.evalResult(Expr.fromNode<unknown, unknown>(node), env)
  return result._tag === 'Success' ? result.success : result.failure
}

/**
 * Prepares all readers for one expression built from `stateSchema`:
 * - `reference` (`Expr.evalResult`)
 * - `Compile.expr`
 * - `Compile.transition` (a lowered step emitting `{ out: expr }`)
 * - `Interpreter.prepare` (the loaded/prepared expression evaluator)
 * - `Interpreter.load` (encoded `PortableTransitionBundle` loaded and stepped)
 * - `Expr.residualize` (residualized with an empty environment `{}`)
 */
export const prepareReaders = async <S extends Schema.Top>(
  stateSchema: S,
  buildExpr: (statePaths: unknown) => Node.Node,
): Promise<ReadonlyArray<ReaderPlan>> => {
  const topNode = buildExpr(Path.forSchema(stateSchema))
  const topExpr = Expr.fromNode<unknown, unknown>(topNode)

  const compiledExpr = attempt(() => {
    const fn = Compile.expr(topExpr)
    return (env: unknown): unknown => {
      const outcome = fn(toHeldOptions(env))
      return outcome.ok ? outcome.value : toRefusal(outcome.refusal)
    }
  })

  const preparedRes = await Effect.runPromise(Effect.result(Interpreter.prepare(topExpr)))
  const preparedEval: Result.Result<(env: unknown) => unknown, string> = Result.match(preparedRes, {
    onFailure: err => Result.fail(String(err)),
    onSuccess: plan => Result.succeed((env: unknown) => plan.evaluateSync(env)),
  })

  const residualized = attempt(() => {
    const residual = Expr.residualize(topExpr, {})
    return (env: unknown): unknown => referenceEval(residual.node, env)
  })

  const transitionRes = attempt(() =>
    Transition.make({
      state: stateSchema,
      input: Schema.Struct({}),
      apply: () => [],
      emits: ({ state }) => [
        Transition.emit('Read', { out: Expr.fromNode<unknown, unknown>(buildExpr(state)) }),
      ],
    }),
  )

  const compiledStep = Result.flatMap(transitionRes, t =>
    attempt(() => {
      const fn = Compile.transition(t)
      return (env: unknown): unknown => {
        const outcome = fn(toHeldOptions(env) as never, {})
        if (outcome.ok) {
          const emitted = outcome.emitted[0] as { readonly out?: unknown } | undefined
          return emitted?.out
        }
        if (outcome.why._tag === 'Evaluation' || outcome.why._tag === 'GuardRefused')
          return toRefusal(outcome.why.refusal)
        return new Node.Refusal({
          reason: 'unsupported',
          at: 'step',
          detail: `step refused as ${outcome.why._tag}`,
        })
      }
    }),
  )

  let loadedStep: Result.Result<(env: unknown) => unknown, string>
  if (Result.isFailure(transitionRes)) {
    loadedStep = Result.fail(transitionRes.failure)
  } else {
    const encoded = await Effect.runPromise(
      Effect.result(Artifact.encodeLoadable(transitionRes.success, { profile })),
    )
    if (Result.isFailure(encoded)) {
      loadedStep = Result.fail(encoded.failure._tag)
    } else {
      const loaded = Interpreter.load(encoded.success, operators)
      loadedStep = Result.match(loaded, {
        onFailure: missing => Result.fail(missing._tag),
        onSuccess: stepTransition =>
          Result.succeed((env: unknown): unknown => {
            const stepped = Transition.step(stepTransition, env as never, {})
            if (Result.isSuccess(stepped)) {
              const emitted = stepped.success.emitted[0] as { readonly out?: unknown } | undefined
              return emitted?.out
            }
            const why = stepped.failure.why
            if (why._tag === 'Evaluation' || why._tag === 'GuardRefused') return why.refusal
            return new Node.Refusal({
              reason: 'unsupported',
              at: 'step',
              detail: `loaded step refused as ${why._tag}`,
            })
          }),
      })
    }
  }

  return [
    { name: 'reference', eval: Result.succeed((env: unknown) => referenceEval(topNode, env)) },
    { name: 'Compile.expr', eval: compiledExpr },
    { name: 'Compile.transition', eval: compiledStep },
    { name: 'Interpreter.prepare', eval: preparedEval },
    { name: 'Interpreter.load', eval: loadedStep },
    { name: 'Expr.residualize', eval: residualized },
  ]
}

// ---------------------------------------------------------------------------
// The environments

interface State {
  readonly label: string
  /** The state as `Held` declares it: the list held. */
  readonly held: Env
  /** The same state under `Plain`: the list as rows. */
  readonly plain: Env
}

const isEnv = (value: unknown): value is Env => isPlainObject(value)

/** Every state of `Held` up to `size` that it admits, the list held and as rows. */
export const states = (size: number): ReadonlyArray<State> =>
  enumerateForSchema(Held, { size })
    .map(each => each.value)
    .filter(isEnv)
    .filter(value => Schema.is(Held)(value))
    .map((value, at) => {
      const rows = rowsOf(value['lines'])
      const plain = { ...value, lines: Option.getOrElse(rows, () => []) }
      return { label: `state ${at}`, held: value, plain }
    })

// ---------------------------------------------------------------------------
// Extended pool & H1/H2/H3/H4 shapes

/** Record with a non-enumerable own property `x: 2`, which `same` equates with `{}` (H3). */
const withNonEnumerableProp = (): Record<string, number> => {
  const record: Record<string, number> = {}
  Object.defineProperty(record, 'x', { value: 2, enumerable: false, configurable: true })
  return record
}

/** Field descriptor tuple list carrying non-enumerable `FieldHoldKey` vs a plain clone without it (H1). */
const recMakeFieldHoldPair = (): readonly [unknown, unknown] => {
  const built = Rec.make(RecordSchema, { tags: ['a'], a: 1 }).node
  if (built._tag !== 'Call') throw new Error('expected Call from Rec.make')
  const fieldsLit = built.args[0]
  if (fieldsLit === undefined || fieldsLit._tag !== 'Lit' || !Array.isArray(fieldsLit.value))
    throw new Error('expected Lit field list on Rec.make')
  const withHold = fieldsLit.value as ReadonlyArray<ReadonlyArray<unknown>>
  const withoutHold = withHold.map(tuple => [...tuple])
  return [withHold, withoutHold]
}

const pool: ReadonlyArray<unknown> = [
  null,
  1,
  'a',
  'x',
  '',
  '\uFFFD',
  '\uD800',
  [1],
  ['a'],
  true,
  { id: 0 },
  { id: 1 },
  { '\uFFFD': 4 },
]

const logicalPool: ReadonlyArray<unknown> = pool.filter(isLogicalValue)

const placeFrom = (
  sourcePool: ReadonlyArray<unknown>,
  hole: unknown,
): ReadonlyArray<ReadonlyArray<unknown>> => {
  const out: Array<ReadonlyArray<unknown>> = [
    [hole],
    [[hole]],
    [{ k: hole }],
    [hole, 'id', 1, 1],
    [1, hole, 1, 1],
    [1, 1, hole, 1],
    [1, 1, 1, hole],
  ]
  for (const other of sourcePool) {
    out.push([hole, other], [other, hole], [[hole], other], [other, [hole]])
    for (const third of sourcePool.slice(0, 2))
      out.push([hole, other, third], [other, hole, third], [other, third, hole])
  }
  return out
}

const place = (hole: unknown): ReadonlyArray<ReadonlyArray<unknown>> => placeFrom(pool, hole)

const run = (op: Node.Op, args: ReadonlyArray<unknown>): Answer => value(Node.apply(op, args))

const found = (reader: string, label: string, at: unknown, want: Answer, got: Answer): Found => ({
  reader,
  label,
  at,
  admitted: true,
  want,
  got,
})

const value = (each: unknown): Answer => ({ kind: 'value', value: each })

// ---------------------------------------------------------------------------
// Law 1: congruence

/**
 * Whether two answers are one for the laws: refusals by reason and place,
 * values by the kernel itself. The referee is finer than the kernel until
 * Step 9 removes its form clause, and a law that asked it would report every
 * operator that merely hands its operand back.
 */
const compare1 = (want: Answer, got: Answer): boolean =>
  want.kind === 'value' &&
  got.kind === 'value' &&
  (Node.isRefusal(want.value) || Node.isRefusal(got.value)
    ? sameAnswer(want.value, got.value)
    : same(want.value, got.value))

/** Applies `change` at every depth (walking held lists' rows too) to build form-swap pairs. */
const swapForms = (
  val: unknown,
  change: (each: unknown) => Option.Option<unknown>,
): { readonly value: unknown; readonly changed: boolean } => {
  const here = change(val)
  if (Option.isSome(here)) return { value: here.value, changed: true }
  if (Option.isOption(val))
    return Option.match(val, {
      onNone: () => ({ value: val, changed: false }),
      onSome: inner => {
        const next = swapForms(inner, change)
        return { value: next.changed ? Option.some(next.value) : val, changed: next.changed }
      },
    })
  if (Array.isArray(val)) {
    const next = val.map(each => swapForms(each, change))
    return next.some(each => each.changed)
      ? { value: next.map(each => each.value), changed: true }
      : { value: val, changed: false }
  }
  if (isHeldList(val)) {
    const rows = val.toArray()
    const next = rows.map(each => swapForms(each, change))
    return next.some(each => each.changed)
      ? { value: next.map(each => each.value), changed: true }
      : { value: val, changed: false }
  }
  if (isPlainObject(val)) {
    const entries = Object.entries(val).map(([k, v]) => [k, swapForms(v, change)] as const)
    return entries.some(([, each]) => each.changed)
      ? { value: Object.fromEntries(entries.map(([k, each]) => [k, each.value])), changed: true }
      : { value: val, changed: false }
  }
  return { value: val, changed: false }
}

const formSwaps: ReadonlyArray<{
  readonly name: string
  readonly change: (each: unknown) => Option.Option<unknown>
}> = [
  {
    name: 'a set ~ its list',
    change: each => {
      if (!(each instanceof Set)) return Option.none()
      const exp = expectedLogical(each, Place.set(Place.text()))
      return exp.ok ? Option.some(exp.value) : Option.none()
    },
  },
  {
    name: 'a held list ~ its rows',
    change: each => (isHeldList(each) ? rowsOf(each) : Option.none()),
  },
  {
    name: 'an Effect Option ~ its plain record',
    change: each =>
      Option.isOption(each)
        ? Option.some(Option.isSome(each) ? { _tag: 'Some', value: each.value } : { _tag: 'None' })
        : Option.none(),
  },
]

const pairsOf = (val: unknown): ReadonlyArray<{ readonly name: string; readonly other: unknown }> =>
  formSwaps.flatMap(({ name, change }) => {
    const next = swapForms(val, change)
    return next.changed && same(val, next.value) ? [{ name, other: next.value }] : []
  })

const askPair = (
  result: Tally,
  seen: Set<string>,
  key: string,
  op: Node.Op,
  context: string,
  left: unknown,
  right: unknown,
): void => {
  if (seen.has(key)) return
  const lefts = place(left)
  const rights = place(right)
  const at = lefts.findIndex(
    (args, index) =>
      args.length >= coreArity[op.id] && !compare1(run(op, args), run(op, rights[index]!)),
  )
  bump(result.answers, 'congruence')
  if (at === -1) return
  seen.add(key)
  result.found.push(
    found(
      'congruence',
      key,
      { context, args: lefts[at] },
      run(op, lefts[at]!),
      run(op, rights[at]!),
    ),
  )
}

const heldReads: ReadonlyArray<{
  readonly path: string
  readonly segments: ReadonlyArray<string>
  readonly place: Place
}> = [
  { path: 'p', segments: ['p'], place: RecordPlace },
  { path: 'p.tags', segments: ['p', 'tags'], place: Place.set(Place.text()) },
  { path: 'p.a', segments: ['p', 'a'], place: Place.option(Place.scalar()) },
  { path: 'lines', segments: ['lines'], place: Place.keyed(RowPlace) },
]

const plainLinesNode = typedRead(Plain, ['lines'])

const congruence = (result: Tally, all: ReadonlyArray<State>): void => {
  const seen = new Set<string>()
  for (const state of all) {
    for (const read of heldReads) {
      const whole = referenceEval(typedRead(Held, read.segments), state.held)
      if (Node.isRefusal(whole)) continue
      for (const pair of pairsOf(whole))
        for (const op of operators)
          askPair(
            result,
            seen,
            `${op.id} | ${pair.name} | ${read.path}`,
            op,
            state.label,
            whole,
            pair.other,
          )
    }
    // The held list across two Schemas: its read and the rows' read.
    const held = referenceEval(typedRead(Held, ['lines']), state.held)
    const rows = referenceEval(plainLinesNode, state.plain)
    if (!Node.isRefusal(held) && !Node.isRefusal(rows) && same(held, rows))
      for (const op of operators)
        askPair(
          result,
          seen,
          `${op.id} | a held list ~ its rows | across two Schemas`,
          op,
          state.label,
          held,
          rows,
        )
  }

  // H1: field descriptor carrying non-enumerable FieldHoldKey vs plain tuple list.
  // Two field lists `same` equates produce a `Set` vs an array under `rec.make`,
  // which `sameAnswer` (and any non-Set-reading consumer) distinguishes.
  const [fieldsWithHold, fieldsWithoutHold] = recMakeFieldHoldPair()
  if (same(fieldsWithHold, fieldsWithoutHold)) {
    const withRes = run(coreOps['rec.make'], [fieldsWithHold, ['a'], 1])
    const withoutRes = run(coreOps['rec.make'], [fieldsWithoutHold, ['a'], 1])
    bump(result.answers, 'congruence')
    if (
      withRes.kind === 'value' &&
      withoutRes.kind === 'value' &&
      !sameAnswer(withRes.value, withoutRes.value)
    ) {
      result.found.push(
        found(
          'congruence',
          'rec.make | field hold metadata ~ plain field list',
          { context: 'H1 field hold', args: [fieldsWithHold, ['a'], 1] },
          withRes,
          withoutRes,
        ),
      )
    }
  }

  // H3: logical-domain pairs the kernel currently equates (surrogates, non-enumerable props, key order).
  const h3Pairs: ReadonlyArray<{
    readonly name: string
    readonly left: unknown
    readonly right: unknown
  }> = [
    { name: 'lone surrogate ~ U+FFFD', left: '\uD800', right: '\uFFFD' },
    { name: 'trailing surrogate ~ U+FFFD', left: '\uDC00', right: '\uFFFD' },
    { name: 'embedded lone surrogate ~ U+FFFD', left: 'a\uD800b', right: 'a\uFFFDb' },
    {
      name: 'record with non-enumerable prop ~ empty record',
      left: {},
      right: withNonEnumerableProp(),
    },
    { name: 'records with keys in two orders', left: { a: 1, b: 2 }, right: { b: 2, a: 1 } },
  ]
  for (const pair of h3Pairs) {
    if (!same(pair.left, pair.right)) continue
    for (const op of operators)
      askPair(result, seen, `${op.id} | ${pair.name}`, op, pair.name, pair.left, pair.right)
  }
}

// ---------------------------------------------------------------------------
// Law 2: answers are logical (independent oracle across all readers)

interface OracleCheck {
  readonly label: string
  readonly schema: Schema.Top
  readonly buildExpr: (statePaths: unknown) => Node.Node
  readonly cases: ReadonlyArray<{
    readonly stateLabel: string
    readonly env: Env
    /** Expected logical value or expected refusal, computed by the independent oracle. */
    readonly expected: ReturnType<typeof expectedLogical>
  }>
}

const rawAt = (env: Env, segments: ReadonlyArray<string>): unknown => {
  let at: unknown = env
  for (const segment of segments)
    at = typeof at === 'object' && at !== null ? Reflect.get(at, segment) : undefined
  return at
}

const buildOracleChecks = (all: ReadonlyArray<State>): ReadonlyArray<OracleCheck> => {
  const checks: Array<OracleCheck> = []

  // 1. Main `Held` reads
  for (const read of heldReads) {
    checks.push({
      label: `read ${read.path}`,
      schema: Held,
      buildExpr: state => pathAt(state, read.segments).node,
      cases: all.map(st => ({
        stateLabel: st.label,
        env: st.held,
        expected: expectedLogical(rawAt(st.held, read.segments), read.place),
      })),
    })
  }

  // 2. Keyed list with Option fields inside rows (H5: walks keyed rows!)
  const optRowStates: ReadonlyArray<{ readonly label: string; readonly env: Env }> = [
    { label: 'empty keyed opt rows', env: { rows: Keyed.empty(OptRows) } },
    {
      label: 'keyed row with None',
      env: { rows: Keyed.make(OptRows, [{ id: 1, note: Option.none() }]) },
    },
    {
      label: 'keyed row with Some(1)',
      env: { rows: Keyed.make(OptRows, [{ id: 1, note: Option.some(1) }]) },
    },
    {
      label: 'keyed rows mixed Some/None',
      env: {
        rows: Keyed.make(OptRows, [
          { id: 1, note: Option.some(1) },
          { id: 2, note: Option.none() },
        ]),
      },
    },
  ]
  checks.push({
    label: 'read keyed rows with Option field',
    schema: KeyedOptState,
    buildExpr: state => pathAt(state, ['rows']).node,
    cases: optRowStates.map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(st.env['rows'], Place.keyed(OptRowPlace)),
    })),
  })

  // 3. Plain `{ _tag: 'Some', value }` record beside genuine `Option` (H5: place disambiguates)
  const plainTaggedStates: ReadonlyArray<{ readonly label: string; readonly env: Env }> = [
    {
      label: 'plain Some beside Option.some(1)',
      env: { plain: { _tag: 'Some', value: 1 }, opt: Option.some(1) },
    },
    {
      label: 'plain Some beside Option.none()',
      env: { plain: { _tag: 'Some', value: 2 }, opt: Option.none() },
    },
  ]
  checks.push({
    label: 'read plain Option-shaped record',
    schema: PlainTaggedState,
    buildExpr: state => pathAt(state, ['plain']).node,
    cases: plainTaggedStates.map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(st.env['plain'], PlainSomePlace),
    })),
  })
  checks.push({
    label: 'read genuine Option beside plain record',
    schema: PlainTaggedState,
    buildExpr: state => pathAt(state, ['opt']).node,
    cases: plainTaggedStates.map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(st.env['opt'], Place.option(Place.scalar())),
    })),
  })

  // 4. Optional-key struct (absent field materializes as `null`)
  const optionalStates: ReadonlyArray<{ readonly label: string; readonly env: Env }> = [
    { label: 'optional key omitted', env: { p: { b: 1 } } },
    { label: 'optional key present', env: { p: { a: 2, b: 1 } } },
  ]
  checks.push({
    label: 'read struct with optionalKey',
    schema: OptionalRecState,
    buildExpr: state => pathAt(state, ['p']).node,
    cases: optionalStates.map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(st.env['p'], OptionalRecPlace),
    })),
  })
  // Scalar leaf of optionalKey struct (also loadable via `Interpreter.load`)
  checks.push({
    label: 'read optionalKey leaf',
    schema: OptionalRecState,
    buildExpr: state => pathAt(state, ['p', 'a']).node,
    cases: optionalStates.map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(
        rawAt(st.env, ['p', 'a']) === undefined ? null : rawAt(st.env, ['p', 'a']),
        Place.scalar(),
      ),
    })),
  })

  // 5. H4: Untagged ambiguous unions
  checks.push({
    label: 'read ambiguous optional-key union',
    schema: AmbiguousOptionalState,
    buildExpr: state => pathAt(state, ['u']).node,
    cases: [
      {
        stateLabel: 'empty object in Union(optional a, optional b)',
        env: { u: {} },
        expected: expectedLogical({}, AmbiguousOptionalPlace),
      },
    ],
  })

  // 6. H3: Lone surrogate in text (loadable via `Interpreter.load`) and in record key
  checks.push({
    label: 'read text with lone surrogate',
    schema: TextState,
    buildExpr: state => pathAt(state, ['s']).node,
    cases: [
      { label: 'lone surrogate text', env: { s: '\uD800' } },
      { label: 'U+FFFD text', env: { s: '\uFFFD' } },
      { label: 'valid surrogate pair text', env: { s: '\uD83D\uDE00' } },
    ].map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(st.env['s'], Place.text()),
    })),
  })
  checks.push({
    label: 'read record with lone-surrogate key',
    schema: RecSurrogateState,
    buildExpr: state => pathAt(state, ['rec']).node,
    cases: [
      { label: 'record keyed by U+FFFD', env: { rec: { '\uFFFD': 4 } } },
      { label: 'record keyed by lone surrogate', env: { rec: { '\uD800': 4 } } },
    ].map(st => ({
      stateLabel: st.label,
      env: st.env,
      expected: expectedLogical(st.env['rec'], Place.record(Place.scalar())),
    })),
  })

  // 7. H1: Operator-built storage (`rec.make` with option/set fields, `arr.append` on keyed list)
  const sampleHeld = all[0]!
  checks.push({
    label: 'Rec.make with Set and Option fields',
    schema: Held,
    buildExpr: () => Rec.make(RecordSchema, { tags: ['b', 'a'], a: 1 }).node,
    cases: [
      {
        stateLabel: sampleHeld.label,
        env: sampleHeld.held,
        expected: { ok: true, value: { tags: ['a', 'b'], a: 1 } },
      },
    ],
  })
  // Over `TextState` (scalar state), so `Interpreter.load` runs this bundle too!
  checks.push({
    label: 'rec.make raw option field',
    schema: TextState,
    buildExpr: () => call('rec.make', Node.Lit({ value: [['a', true]] }), Node.Lit({ value: 1 })),
    cases: [
      {
        stateLabel: 'scalar text state',
        env: { s: 'ok' },
        expected: { ok: true, value: { a: 1 } },
      },
    ],
  })
  checks.push({
    label: 'arr.append row with option field onto keyed list',
    schema: KeyedOptState,
    buildExpr: state =>
      call(
        'arr.append',
        pathAt(state, ['rows']).node,
        Node.Lit({
          value: [
            ['id', false],
            ['note', true],
          ],
        }),
        Node.Lit({ value: 99 }),
        Node.Lit({ value: 7 }),
      ),
    cases: [
      {
        stateLabel: 'empty keyed opt rows',
        env: { rows: Keyed.empty(OptRows) },
        expected: { ok: true, value: [{ id: 99, note: 7 }] },
      },
    ],
  })

  return checks
}

const logicalAnswers = async (result: Tally, all: ReadonlyArray<State>): Promise<void> => {
  const checks = buildOracleChecks(all)
  for (const check of checks) {
    const plans = await prepareReaders(check.schema, check.buildExpr)
    for (const plan of plans) {
      const reader = `answers are logical: ${plan.name}`
      if (Result.isFailure(plan.eval)) {
        bump(result.declines, reader)
        continue
      }
      const evalFn = plan.eval.success
      for (const c of check.cases) {
        const got = answered(() => value(evalFn(c.env)))
        if (got.kind === 'declined') {
          bump(result.declines, reader)
          continue
        }
        bump(result.answers, reader)
        if (got.kind !== 'value') {
          result.found.push(
            found(
              reader,
              `${check.label}: crashed`,
              c.stateLabel,
              c.expected.ok ? value(c.expected.value) : { kind: 'refused', why: c.expected.reason },
              got,
            ),
          )
          continue
        }
        if (c.expected.ok) {
          // Oracle expects a logical value: a refusal is a finding, NEVER silently skipped!
          if (Node.isRefusal(got.value)) {
            result.found.push(
              found(
                reader,
                `${check.label}: unexpected refusal (${got.value.reason})`,
                c.stateLabel,
                value(c.expected.value),
                got,
              ),
            )
            continue
          }
          const violations = domainViolations(got.value)
          if (violations.length > 0) {
            result.found.push(
              found(
                reader,
                `${check.label}: ${violations[0]}`,
                c.stateLabel,
                value(c.expected.value),
                got,
              ),
            )
            continue
          }
          if (!oracleEqual(c.expected.value, got.value)) {
            result.found.push(
              found(
                reader,
                `${check.label}: value differs from logical oracle`,
                c.stateLabel,
                value(c.expected.value),
                got,
              ),
            )
          }
        } else {
          // Oracle expects a named refusal (e.g. ambiguous union).
          if (!Node.isRefusal(got.value)) {
            result.found.push(
              found(
                reader,
                `${check.label}: expected refusal (${c.expected.reason}), got value`,
                c.stateLabel,
                { kind: 'refused', why: c.expected.reason },
                got,
              ),
            )
          }
        }
      }
    }
  }

  // Operators of strictly logical operands (valid arities): every non-refusal result must be logical.
  const logicalOperands: Array<unknown> = []
  for (const state of all) {
    for (const read of heldReads) {
      const exp = expectedLogical(rawAt(state.held, read.segments), read.place)
      if (exp.ok && isLogicalValue(exp.value)) logicalOperands.push(exp.value)
    }
  }
  logicalOperands.push(
    Keyed.empty(Lines),
    Keyed.make(Lines, [{ id: 1 }]),
    [['a', true]],
    { a: 1, b: 2 },
    { b: 2, a: 1 },
  )
  const seenOp = new Set<string>()
  for (const operand of logicalOperands) {
    const lists = placeFrom(logicalPool, operand)
    for (const op of operators) {
      if (seenOp.has(op.id)) continue
      const need = coreArity[op.id]
      for (const args of lists) {
        if (args.length < need) continue
        const got = run(op, args)
        bump(result.answers, 'answers are logical: operators')
        if (got.kind !== 'value' || Node.isRefusal(got.value)) continue
        const violations = domainViolations(got.value)
        if (violations.length > 0) {
          seenOp.add(op.id)
          result.found.push(
            found(
              'answers are logical: operators',
              `${op.id}: ${violations[0]}`,
              args,
              value(undefined),
              got,
            ),
          )
          break
        }
      }
    }
  }

  // H3 ingress: `Expr.lit` must refuse a record with a non-enumerable own property.
  bump(result.answers, 'answers are logical: ingress')
  const hidden = withNonEnumerableProp()
  try {
    Expr.lit(hidden)
    result.found.push(
      found(
        'answers are logical: ingress',
        'Expr.lit accepts a record with a non-enumerable own property',
        'non-enumerable x: 2',
        { kind: 'refused', why: 'throws outside logical domain' },
        value(hidden),
      ),
    )
  } catch {
    // Expected: refused at ingress.
  }
}

// ---------------------------------------------------------------------------
// Law 3: a whole value reads as its parts (records, list positions, keyed rows)

const partReaderNames = [
  'reference',
  'Compile.expr',
  'Compile.transition',
  'Interpreter.prepare',
  'Expr.residualize',
] as const

const partsOfValue = async (result: Tally, all: ReadonlyArray<State>): Promise<void> => {
  const fields = ['tags', 'a'] as const
  const wholePlans = await prepareReaders(Held, state => pathAt(state, ['p']).node)
  const partPlansList = await Promise.all(
    fields.map(field => prepareReaders(Held, state => pathAt(state, ['p', field]).node)),
  )

  const planByName = (plans: ReadonlyArray<ReaderPlan>, name: ReaderName): ReaderPlan =>
    plans.find(p => p.name === name)!

  // Cache `eq.is(p, literal)` reader plans by serialized literal so we prepare each unique literal once.
  const eqPlanCache = new Map<string, ReadonlyArray<ReaderPlan>>()
  const eqPlansFor = async (literalValue: unknown): Promise<ReadonlyArray<ReaderPlan>> => {
    const key = JSON.stringify(literalValue)
    const hit = eqPlanCache.get(key)
    if (hit !== undefined) return hit
    const built = await prepareReaders(Held, st =>
      call('eq.is', pathAt(st, ['p']).node, Node.Lit({ value: literalValue })),
    )
    eqPlanCache.set(key, built)
    return built
  }

  for (const name of partReaderNames) {
    const reader = `a whole value reads as its parts: ${name}`
    const wholePlan = planByName(wholePlans, name)
    const partPlans = partPlansList.map(list => planByName(list, name))
    if (Result.isFailure(wholePlan.eval) || partPlans.some(p => Result.isFailure(p.eval))) {
      bump(result.declines, reader)
      continue
    }
    const readWhole = wholePlan.eval.success
    const readParts = partPlans.map(p => Result.getOrThrow(p.eval))

    for (const state of all) {
      const parts = readParts.map(fn => fn(state.held))
      if (parts.some(Node.isRefusal)) {
        result.found.push(
          found(
            reader,
            'a part read refused unexpectedly',
            state.label,
            value('logical part'),
            value(parts),
          ),
        )
        continue
      }
      const rebuilt = Object.fromEntries(fields.map((field, at) => [field, parts[at]]))
      const equalPlan = planByName(await eqPlansFor(rebuilt), name)
      if (Result.isFailure(equalPlan.eval)) {
        bump(result.declines, reader)
      } else {
        const equal = equalPlan.eval.success(state.held)
        // States whose tags contain NUL legitimately refuse `eq.is` as `unportable`; every other refusal is a finding.
        if (Node.isRefusal(equal) && equal.reason === 'unportable') bump(result.declines, reader)
        else
          compare(
            result,
            found(
              reader,
              `eq.is(p, the record of its parts' reads)`,
              state.label,
              value(true),
              value(equal),
            ),
          )
      }

      const some = Option.isSome(
        Reflect.get(state.held['p'] as object, 'a') as Option.Option<number>,
      )
      if (some) {
        const other = { ...rebuilt, a: { _tag: 'Some', value: parts[1] } }
        const unequalPlan = planByName(await eqPlansFor(other), name)
        if (Result.isFailure(unequalPlan.eval)) {
          bump(result.declines, reader)
        } else {
          const unequal = unequalPlan.eval.success(state.held)
          if (Node.isRefusal(unequal) && unequal.reason === 'unportable')
            bump(result.declines, reader)
          else
            compare(
              result,
              found(
                reader,
                `eq.is(p, a record whose a is a plain Some)`,
                state.label,
                value(false),
                value(unequal),
              ),
            )
        }
      }

      // rec.get(read(p), field) agrees with read(p.field)
      const whole = readWhole(state.held)
      fields.forEach((field, at) => {
        const got = run(coreOps['rec.get'], [whole, field])
        bump(result.answers, reader)
        if (!compare1(value(parts[at]), got))
          result.found.push(
            found(reader, `rec.get(p, ${field})`, state.label, value(parts[at]), got),
          )
      })
    }
  }

  // List positions and keyed rows: `arr.at(read(list), i)` agrees with the oracle's logical row i.
  const listReader = 'a whole value reads as its parts: list positions'
  const linesNode = typedRead(Held, ['lines'])
  for (const state of all) {
    const whole = referenceEval(linesNode, state.held)
    const exp = expectedLogical(state.held['lines'], Place.keyed(RowPlace))
    if (!exp.ok || !Array.isArray(exp.value)) continue
    exp.value.forEach((expectedRow, index) => {
      const got = run(coreOps['arr.at'], [whole, index])
      bump(result.answers, listReader)
      if (
        got.kind !== 'value' ||
        Node.isRefusal(got.value) ||
        !isLogicalValue(got.value) ||
        !oracleEqual(expectedRow, got.value)
      ) {
        result.found.push(
          found(listReader, `arr.at(lines, ${index})`, state.label, value(expectedRow), got),
        )
      }
    })
  }

  const optRowsEnv = {
    rows: Keyed.make(OptRows, [
      { id: 1, note: Option.some(10) },
      { id: 2, note: Option.none() },
    ]),
  }
  const optRowsRead = referenceEval(typedRead(KeyedOptState, ['rows']), optRowsEnv)
  const expOptRows = expectedLogical(optRowsEnv.rows, Place.keyed(OptRowPlace))
  if (expOptRows.ok && Array.isArray(expOptRows.value)) {
    expOptRows.value.forEach((expectedRow, index) => {
      const gotRow = run(coreOps['arr.at'], [optRowsRead, index])
      bump(result.answers, listReader)
      if (
        gotRow.kind !== 'value' ||
        Node.isRefusal(gotRow.value) ||
        !isLogicalValue(gotRow.value) ||
        !oracleEqual(expectedRow, gotRow.value)
      ) {
        result.found.push(
          found(
            listReader,
            `arr.at(rows, ${index}) holds logical row`,
            `optRows[${index}]`,
            value(expectedRow),
            gotRow,
          ),
        )
      }
    })
  }
}

// ---------------------------------------------------------------------------
// Law 4: an index changes no answer (H2)

type ListOp = Extract<
  Node.CoreOpId,
  `arr.${string}` | `set.${string}` | `eq.${string}` | 'rec.make'
>

const first = { id: 1 }
const second = { id: 2 }
const rows = [first, second]
const records = { rows, held: Keyed.make(Lines, rows) }
const numbers = {
  rows: [3, 1],
  held: Kept.tableFromEntries('position', [
    [0, 3],
    [1, 1],
  ]),
}

/** A pair of identical refusals cannot stand in for a successful operation. */
const witnesses: Record<
  ListOp,
  readonly [
    fixture: { readonly rows: ReadonlyArray<unknown>; readonly held: Keyed.KeyedTable },
    args: (list: unknown) => ReadonlyArray<unknown>,
    expected: unknown,
  ]
> = {
  'arr.count': [records, list => [list], 2],
  'arr.isEmpty': [records, list => [list], false],
  'arr.has': [numbers, list => [list, 1], true],
  'arr.at': [records, list => [list, 1], second],
  'arr.append': [records, list => [list, first], [first, second, first]],
  'arr.with': [records, list => [list, 1, first], [first, first]],
  'arr.move': [records, list => [list, 'id', 1, 1], [second, first]],
  'arr.include': [numbers, list => [list, 2], [1, 2, 3]],
  'arr.exclude': [numbers, list => [list, 1], [3]],
  'eq.in': [numbers, list => [1, list], true],
  'eq.among': [numbers, list => [1, list], true],
  'eq.is': [records, list => [list, rows], true],
  'eq.equals': [records, list => [rows, list], true],
  'set.union': [numbers, list => [list, [2, 3]], [1, 2, 3]],
  'set.intersect': [numbers, list => [[2, 3], list], [3]],
  'set.difference': [numbers, list => [list, [2, 3]], [1]],
  'rec.make': [{ rows: [], held: Keyed.empty(Lines) }, list => [list], {}],
}

const isListOp = (id: Node.CoreOpId): id is ListOp => Object.hasOwn(witnesses, id)
const listOps = operators.map(op => op.id).filter(isListOp)

const indexTransparent = (result: Tally): void => {
  const reader = 'an index changes no answer'
  const keyedFixtures: ReadonlyArray<{
    readonly label: string
    readonly list: Keyed.Keyed<unknown>
  }> = [
    { label: 'empty keyed', list: Keyed.empty(Lines) },
    { label: 'single row keyed', list: Keyed.make(Lines, [{ id: 1 }]) },
    { label: 'two row keyed', list: records.held },
  ]
  const partials = [[], rows].map(known => ({ lines: Keyed.partial(Lines, known) }))
  const expectPartial = (label: string, env: unknown, answer: unknown) => {
    bump(result.answers, reader)
    if (!Node.isRefusal(answer) || answer.reason !== 'unsupported' || answer.at !== 'path')
      result.found.push(found(reader, label, env, value('unsupported at path'), value(answer)))
  }
  // The public evaluator snapshots its input first. Also exercise the path
  // reader without that earlier rejection, as a trusted caller can.
  const segments = ['lines']
  for (const env of partials)
    expectPartial(
      'direct partial read',
      env,
      readSegments(env, segments, undefined, { positions: [], terminal: 'declared' }),
    )
  const path = typedRead(Held, segments)
  for (const id of listOps) {
    const [fixture, args, expected] = witnesses[id]
    for (const list of [fixture.held, fixture.rows]) {
      const inputs = args(list)
      if (inputs.length !== coreArity[id]) throw new Error(`wrong arity for ${id}`)
      const answer = run(coreOps[id], inputs)
      bump(result.answers, reader)
      if (!compare1(value(expected), answer))
        result.found.push(found(reader, `${id} success`, inputs, value(expected), answer))
    }
    // Completeness is checked at the path, before a primitive sees its arguments.
    const term = call(
      id,
      ...args(path).map(arg => (arg === path ? path : Node.Lit({ value: arg }))),
    )
    for (const env of partials) expectPartial(`${id} partial`, env, referenceEval(term, env))
  }
  const argPool: ReadonlyArray<unknown> = [1, null, { id: 1 }, { id: 99 }, 0, [{ id: 1 }]]
  const seen = new Set<string>()

  for (const fixture of keyedFixtures) {
    const k = fixture.list
    const rows = Keyed.toArray(k)
    for (const opId of listOps) {
      const op = coreOps[opId]
      const argPairs: Array<{
        readonly label: string
        readonly keyedArgs: ReadonlyArray<unknown>
        readonly rowsArgs: ReadonlyArray<unknown>
      }> = [{ label: `${opId}(list)`, keyedArgs: [k], rowsArgs: [rows] }]

      for (const arg of argPool) {
        argPairs.push(
          {
            label: `${opId}(list, ${JSON.stringify(arg)})`,
            keyedArgs: [k, arg],
            rowsArgs: [rows, arg],
          },
          {
            label: `${opId}(${JSON.stringify(arg)}, list)`,
            keyedArgs: [arg, k],
            rowsArgs: [arg, rows],
          },
        )
      }
      argPairs.push(
        {
          label: `${opId}(list, 0, { id: 1 })`,
          keyedArgs: [k, 0, { id: 1 }],
          rowsArgs: [rows, 0, { id: 1 }],
        },
        { label: `${opId}(list, 0, 1)`, keyedArgs: [k, 0, 1], rowsArgs: [rows, 0, 1] },
        { label: `${opId}(list, 0, null)`, keyedArgs: [k, 0, null], rowsArgs: [rows, 0, null] },
        {
          label: `${opId}(list, id, 1, 1)`,
          keyedArgs: [k, 'id', 1, 1],
          rowsArgs: [rows, 'id', 1, 1],
        },
      )

      const need = coreArity[opId]
      for (const pair of argPairs) {
        if (pair.keyedArgs.length < need) continue
        bump(result.answers, reader)
        const key = `${opId} | ${fixture.label} | ${pair.label}`
        if (seen.has(key)) continue
        const gotKeyed = run(op, pair.keyedArgs)
        const gotRows = run(op, pair.rowsArgs)
        if (!compare1(gotRows, gotKeyed)) {
          seen.add(key)
          result.found.push(found(reader, key, fixture.label, gotRows, gotKeyed))
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Law 5: stored equality is finer than logical equality (qualified)

const storedVariants = (state: State): ReadonlyArray<Env> => {
  const p = state.held['p']
  if (!isPlainObject(p)) return [state.held]
  const reorderedSet = swapForms(p, each =>
    each instanceof Set ? Option.some(new Set([...each].reverse())) : Option.none(),
  ).value
  const entries = Object.entries(p).reverse()
  const reorderedKeys = Object.fromEntries(entries)
  return [state.held, { ...state.held, p: reorderedSet }, { ...state.held, p: reorderedKeys }]
}

const storedFiner = (result: Tally, all: ReadonlyArray<State>): void => {
  const stored = all.flatMap(storedVariants)
  const nodes = heldReads.map(each => typedRead(Held, each.segments))
  const readsOf = stored.map(env => nodes.map(node => referenceEval(node, env)))
  for (let left = 0; left < stored.length; left++)
    for (let right = left + 1; right < stored.length; right++) {
      if (!sameStored(stored[left], stored[right])) continue
      heldReads.forEach((each, at) => {
        const a = readsOf[left]![at]
        const b = readsOf[right]![at]
        if (Node.isRefusal(a) || Node.isRefusal(b)) return
        bump(result.answers, 'stored equality is finer')
        if (!same(a, b))
          result.found.push(
            found(
              'stored equality is finer',
              `a read of ${each.path}`,
              [left, right],
              value(true),
              value(false),
            ),
          )
      })
    }
}

// ---------------------------------------------------------------------------

export const equalityReaders: ReadonlyArray<string> = [
  'congruence',
  ...readerNames.map(name => `answers are logical: ${name}`),
  'answers are logical: operators',
  'answers are logical: ingress',
  ...partReaderNames.map(name => `a whole value reads as its parts: ${name}`),
  'a whole value reads as its parts: list positions',
  'an index changes no answer',
  'stored equality is finer',
]

/** Asks all five laws over the enumerated states and H1–H5 fixtures, checking the verdict against `known`. */
export const sweepEquality = async (
  row: string,
  scope: Scope,
  known: ReadonlyArray<Known>,
): Promise<void> => {
  const started = performance.now()
  const result = tally()
  const all = states(scope.schemaSize)
  result.steps = all.length
  congruence(result, all)
  await logicalAnswers(result, all)
  await partsOfValue(result, all)
  indexTransparent(result)
  storedFiner(result, all)
  expectAgreement(row, scope, result, performance.now() - started, known, equalityReaders)
}
