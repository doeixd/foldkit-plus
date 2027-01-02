/**
 * W2 step 3: the composition table. Each row asks whether one contract a part
 * carries survives one combinator: the composed thing refuses (or does not
 * admit, rewrite or lower) an input that breaks the contract, and accepts one
 * that keeps it, exactly as the part did.
 *
 * Not applicable (left out of the tables, not skipped):
 * - `Operation.derived` SQL lowerings: an unexpanded derived call has no
 *   lowering of its own; it lowers through its expansion (expandDerived's row).
 * - `Operation.expandDerived` precondition, postcondition: `Operation.derived`
 *   refuses a definition carrying `where`, `ensures` or obligations (its rows
 *   assert that), so no expansion has one to keep.
 * - `Language.compose`, `Language.restrict` precondition, postcondition,
 *   rewrite policy: a Language holds operations, whose contracts are their
 *   argument and result Schemas; it builds no reader and changes no claim.
 * - `Machine.lift`, `Machine.each`, `Transition.lift` rewrite policy: a step
 *   evaluates and rewrites nothing (decision 23).
 * - `Machine.lift`, `Machine.each`, `Transition.lift` return Schema: a
 *   transition has no result Schema; the next state's Schema is the one the
 *   caller gives `Prove.transition`, which the postcondition rows use.
 * - `Machine.each` SQL lowerings: `Sql.toUpdate` writes columns of one row,
 *   and a keyed list element is not a row.
 * - `Fn.implies` is `or(not(f), g)`, covered by those rows.
 *
 * `Machine.each` postcondition is kept by refusal: `Machine.each` throws at
 * definition on a child transition with `ensures` rather than drop it.
 */
import { Effect, Exit, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Conformance from '../src/conformance.js'
import * as Fn from '../src/fn.js'
import * as Interpreter from '../src/interpreter.js'
import * as Language from '../src/language.js'
import * as LanguageSql from '../src/language/sql.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as OperationSql from '../src/operationSql.js'
import { Id } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Prove from '../src/prove.js'
import * as Sql from '../src/sql.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const NonNeg = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))

/** An operation no table holds, to name in an allowlist that excludes the others. */
const other = Operation.define({
  id: 'table.other',
  version: 1,
  args: [Flags],
  returns: Flags,
  nulls: 'strict',
})

/** An operation with an identity claim, an honest implementation and SQL lowerings. */
const add = Operation.define({
  id: 'table.add',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { identity: { value: 0, side: 'both' } },
})
const honest = Operation.implementations(
  'honest',
  Operation.implement(add, (a, b) => Math.min(1000, a + b)),
)
const addLowerings = OperationSql.lowerings(
  OperationSql.lowering(add, {
    sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
    postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
  }),
)

/** Does any node under `node` call `op`? */
const calls = (node: Node.Node, op: Operation.Top): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Rows: rows =>
      [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].some(child => calls(child, op)),
    Call: call =>
      (Node.isForeign(call.op) && Node.foreignName(call.op) === Node.foreignName(op.descriptor)) ||
      call.args.some(arg => calls(arg, op)),
    If: ({ cond, then, otherwise }) => calls(cond, op) || calls(then, op) || calls(otherwise, op),
    Match: ({ on, cases, otherwise }) =>
      calls(on, op) ||
      cases.some(([, arm]) => calls(arm, op)) ||
      Option.exists(otherwise, arm => calls(arm, op)),
  })

// ---------------------------------------------------------------------------
// Fn combinators
// ---------------------------------------------------------------------------

type Open = Readonly<Record<string, unknown>>
/** The argument a symbolic call is given: an open read of `x`. */
const xOpen = Path.make<Open, number>(['x'])
/** A read of `x` known to hold a `Flags`, which verified evidence needs before it rewrites. */
const xFlags = Path.make<Open, number>(['x'], Option.some(Flags.ast))

type IntFn = Fn.Fn<{ readonly x: typeof Schema.Int }, number>
type BoolFn = Fn.Fn<{ readonly x: typeof Schema.Int }, boolean>

/**
 * The readers of a composed `Fn`: its checked run, its guarded symbolic call
 * (and that call as a predicate, for SQL), and the interpreter's `runFn` at `x = 5`.
 */
interface Probe {
  readonly checked: (
    args: Open,
    options?: Expr.ReaderOptions,
  ) => Result.Result<unknown, Fn.FnContractError>
  readonly symbolic: Expr.Expr<Open, unknown>
  readonly predicate: Expr.Expr<Open, boolean | null>
  readonly runFive: Effect.Effect<unknown, Fn.FnContractError>
}

type X = typeof xOpen

const probeInt = (f: IntFn, x: X): Probe => ({
  checked: (args, options) => Fn.runChecked(f, args, options),
  symbolic: f({ x }),
  predicate: Ord.gte(f({ x }), 0),
  runFive: Interpreter.runFn(f, { x: 5 }),
})
const probeBool = (f: BoolFn, x: X): Probe => ({
  checked: (args, options) => Fn.runChecked(f, args, options),
  symbolic: f({ x }),
  predicate: f({ x }),
  runFive: Interpreter.runFn(f, { x: 5 }),
})

const idY = Fn.make({ y: Schema.Int }, ({ y }) => y)
const idX = Fn.make({ x: Schema.Int }, ({ x }) => x)
const yes = Fn.constant({}, true)
const no = Fn.constant({}, false)
const zero = Fn.constant({}, 0)

/** Where a numeric part sits in a combinator. `partial` needs a second parameter, fixed to 0. */
type IntWithK = Fn.Fn<{ readonly x: typeof Schema.Int; readonly k: typeof Schema.Int }, number>

const intPositions: ReadonlyArray<{
  readonly name: string
  readonly place: (f: IntFn, withK: IntWithK, x: X) => Probe
}> = [
  { name: 'Fn.compose (first)', place: (f, _, x) => probeInt(Fn.compose(f, idY), x) },
  { name: 'Fn.compose (second)', place: (f, _, x) => probeInt(Fn.compose(idX, f), x) },
  {
    name: 'Fn.map',
    place: (f, _, x) =>
      probeInt(
        Fn.map(f, result => result),
        x,
      ),
  },
  {
    name: 'Fn.contramap',
    place: (f, _, x) =>
      probeInt(
        Fn.contramap(f, { x: Schema.Int }, args => ({ x: args.x })),
        x,
      ),
  },
  { name: 'Fn.partial', place: (_, withK, x) => probeInt(Fn.partial(withK, { k: 0 }), x) },
  { name: 'Fn.iterate', place: (f, _, x) => probeInt(Fn.iterate(f, 2), x) },
  { name: 'Fn.ifElse (then)', place: (f, _, x) => probeInt(Fn.ifElse(yes, f, zero), x) },
  { name: 'Fn.ifElse (else)', place: (f, _, x) => probeInt(Fn.ifElse(no, zero, f), x) },
]

const boolPositions: ReadonlyArray<{
  readonly name: string
  readonly place: (f: BoolFn, x: X) => Probe
}> = [
  { name: 'Fn.and (left)', place: (f, x) => probeBool(Fn.and(f, yes), x) },
  { name: 'Fn.and (right)', place: (f, x) => probeBool(Fn.and(yes, f), x) },
  { name: 'Fn.or (left)', place: (f, x) => probeBool(Fn.or(f, no), x) },
  { name: 'Fn.or (right)', place: (f, x) => probeBool(Fn.or(no, f), x) },
  { name: 'Fn.not', place: (f, x) => probeBool(Fn.not(f), x) },
  { name: 'Fn.ifElse (cond)', place: (f, x) => probeBool(Fn.ifElse(f, yes, no), x) },
]

type Phase = Fn.FnContractError['phase']

/** One contract on a numeric and a boolean part, with an input that keeps it and one that breaks it. */
interface FnContract {
  readonly contract: 'precondition' | 'parameter Schema' | 'return Schema' | 'postcondition'
  readonly phase: Phase
  /** The word the symbolic guard's refusal names. */
  readonly names: string
  readonly int: IntFn
  readonly intWithK: IntWithK
  readonly intKeeps: number
  readonly intBreaks: number
  readonly bool: BoolFn
  readonly boolKeeps: number
  readonly boolBreaks: number
}

const fnContracts: ReadonlyArray<FnContract> = [
  {
    contract: 'precondition',
    phase: 'where',
    names: 'where',
    int: Fn.make({ x: Schema.Int }, ({ x }) => x).where(({ x }) => Ord.lte(x, 100)),
    intWithK: Fn.make({ x: Schema.Int, k: Schema.Int }, ({ x, k }) => Num.add(x, k)).where(
      ({ x }) => Ord.lte(x, 100),
    ),
    intKeeps: 5,
    intBreaks: 101,
    bool: Fn.make({ x: Schema.Int }, ({ x }) => Ord.gte(x, 0)).where(({ x }) => Ord.lte(x, 100)),
    boolKeeps: 5,
    boolBreaks: 101,
  },
  {
    contract: 'parameter Schema',
    phase: 'params',
    names: 'param',
    int: Fn.make({ x: NonNeg }, ({ x }) => x),
    intWithK: Fn.make({ x: NonNeg, k: Schema.Int }, ({ x, k }) => Num.add(x, k)),
    intKeeps: 4,
    intBreaks: -1,
    bool: Fn.make({ x: NonNeg }, ({ x }) => Ord.gte(x, 5)),
    boolKeeps: 4,
    boolBreaks: -1,
  },
  {
    contract: 'return Schema',
    phase: 'returns',
    names: 'returns',
    int: Fn.params({ x: Schema.Int })
      .returns(NonNeg)
      .body(({ x }) => Num.sub(x, 10)),
    intWithK: Fn.params({ x: Schema.Int, k: Schema.Int })
      .returns(NonNeg)
      .body(({ x, k }) => Num.sub(x, Num.add(k, 10))),
    intKeeps: 25,
    intBreaks: 5,
    // A rule written with `Expr.refine`; a literal return type is the guard's
    // own cell (`w2-cells-guard.test.ts`), not a combinator's.
    bool: Fn.params({ x: Schema.Int })
      .returns(Expr.refine<typeof Schema.Boolean>($ => Eq.is($, true))(Schema.Boolean))
      .body(({ x }) => Ord.gte(x, 0)),
    boolKeeps: 5,
    boolBreaks: -1,
  },
  {
    contract: 'postcondition',
    phase: 'ensures',
    names: 'ensures',
    int: Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).ensures(({ params, result }) =>
      Ord.gte(result, params.x),
    ),
    intWithK: Fn.make({ x: Schema.Int, k: Schema.Int }, ({ x, k }) =>
      Num.add(Num.mul(x, 2), k),
    ).ensures(({ params, result }) => Ord.gte(result, params.x)),
    intKeeps: 3,
    intBreaks: -3,
    bool: Fn.make({ x: Schema.Int }, ({ x }) => Ord.gte(x, 0)).ensures(({ params, result }) =>
      Bool.or(Bool.not(result), Ord.gt(params.x, 0)),
    ),
    boolKeeps: 5,
    boolBreaks: 0,
  },
]

interface FnCell {
  readonly name: string
  readonly probe: Probe
  readonly keeps: number
  readonly breaks: number
  readonly phase: Phase
  readonly names: string
}

const fnCells: ReadonlyArray<FnCell> = fnContracts.flatMap(c => [
  ...intPositions.map(p => ({
    name: `${p.name} keeps ${c.contract}`,
    probe: p.place(c.int, c.intWithK, xOpen),
    keeps: c.intKeeps,
    breaks: c.intBreaks,
    phase: c.phase,
    names: c.names,
  })),
  ...boolPositions.map(p => ({
    name: `${p.name} keeps ${c.contract}`,
    probe: p.place(c.bool, xOpen),
    keeps: c.boolKeeps,
    breaks: c.boolBreaks,
    phase: c.phase,
    names: c.names,
  })),
])

/** Parts that call `add`, so a table, a policy, an allowlist or a lowering decides them. */
const foreignInt: IntFn = Fn.make({ x: Flags }, ({ x }) => add(x, 0))
const foreignIntWithK = Fn.make({ x: Flags, k: Schema.Int }, ({ x, k }) => Num.add(add(x, 0), k))
const foreignBool: BoolFn = Fn.make({ x: Flags }, ({ x }) => Ord.gte(add(x, 0), 1))

const foreignCells: ReadonlyArray<{ readonly name: string; readonly probe: Probe }> = [
  ...intPositions.map(p => ({ name: p.name, probe: p.place(foreignInt, foreignIntWithK, xFlags) })),
  ...boolPositions.map(p => ({ name: p.name, probe: p.place(foreignBool, xFlags) })),
]

/** Run `effect` on an interpreter holding `foreign`, sandboxed to `allowed`. */
const sandboxed = <A, E>(
  allowed: ReadonlyArray<Node.ForeignOp>,
  foreign: Expr.ForeignImplementations,
  effect: Effect.Effect<A, E>,
) =>
  Effect.runPromiseExit(
    effect.pipe(
      Effect.provide(
        Interpreter.withAllowlist(allowed).pipe(Layer.provide(Interpreter.layer({ foreign }))),
      ),
    ),
  )

const runFnUnder = (allowed: ReadonlyArray<Node.ForeignOp>, probe: Probe) =>
  sandboxed(allowed, honest, probe.runFive)

const evidence = Conformance.checkOperation(add, honest).evidence

describe('composition table: Fn combinators', () => {
  it.each(fnCells)('$name', ({ probe, keeps, breaks, phase, names }) => {
    expect(Result.isSuccess(probe.checked({ x: keeps }))).toBe(true)
    expect(probe.checked({ x: breaks })).toMatchObject({ failure: { phase } })

    expect(Result.isSuccess(Expr.evalResult(probe.symbolic, { x: keeps }))).toBe(true)
    expect(Expr.evalResult(probe.symbolic, { x: breaks })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining(names) },
    })
  })

  it.each(foreignCells)('$name keeps implementations table', ({ probe }) => {
    expect(Result.isFailure(probe.checked({ x: 5 }))).toBe(true)
    expect(Result.isSuccess(probe.checked({ x: 5 }, { foreign: honest }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(probe.symbolic, { x: 5 }))).toBe(true)
    expect(Result.isSuccess(Expr.evalResult(probe.symbolic, { x: 5 }, { foreign: honest }))).toBe(
      true,
    )
  })

  it.each(foreignCells)('$name keeps allowlist', async ({ probe }) => {
    expect(Exit.isFailure(await runFnUnder([other.descriptor], probe))).toBe(true)
    expect(Exit.isSuccess(await runFnUnder([add.descriptor], probe))).toBe(true)
  })

  it.each(foreignCells)('$name keeps rewrite policy', ({ probe }) => {
    const residual = (options: Expr.ReaderOptions) =>
      Path.nodeOf(Expr.residualize(probe.symbolic, {}, options))
    expect(calls(Path.nodeOf(probe.symbolic), add)).toBe(true)
    expect(calls(residual({ foreign: honest }), add)).toBe(true)
    expect(
      calls(residual({ foreign: honest, rewritePolicy: Expr.RewritePolicy.verified([]) }), add),
    ).toBe(true)
    expect(
      calls(
        residual({ foreign: honest, rewritePolicy: Expr.RewritePolicy.verified(evidence) }),
        add,
      ),
    ).toBe(false)
    expect(
      calls(residual({ foreign: honest, rewritePolicy: Expr.RewritePolicy.trusted }), add),
    ).toBe(false)
  })

  it.each(foreignCells)('$name keeps SQL lowerings', ({ probe }) => {
    const lower = (foreign: OperationSql.ForeignLowerings) =>
      Sql.toWhere(probe.predicate, { dialect: 'sqlite', rowPrefix: Path.root(), foreign })
    expect(Result.isFailure(lower(OperationSql.lowerings()))).toBe(true)
    expect(Result.isSuccess(lower(addLowerings))).toBe(true)
  })

  // T21 (#702): a call is strict even where the second function ignores its
  // parameter and the parameter's Schema states no rule and admits null.
  const refusingFirst = Fn.params({ x: Schema.Int })
    .returns(Schema.NullOr(Schema.Boolean))
    .body(({ x }) => Ord.gt(Num.add(x, Number.MAX_SAFE_INTEGER), 0))
  const ignoresNullable = Fn.params({ flag: Schema.NullOr(Schema.Boolean) })
    .returns(Schema.Int)
    .body(() => 1)
  const ignoresUnknown = Fn.params({ flag: Schema.Unknown })
    .returns(Schema.Int)
    .body(() => 1)

  const strictRows = [
    {
      name: 'Fn.compose keeps refusal when second ignores NullOr(Boolean) param',
      fn: Fn.compose(refusingFirst, ignoresNullable),
      nested: ignoresNullable({ flag: refusingFirst({ x: xOpen }) }),
    },
    {
      name: 'Fn.compose keeps refusal when second ignores Unknown param',
      fn: Fn.compose(refusingFirst, ignoresUnknown),
      nested: ignoresUnknown({ flag: refusingFirst({ x: xOpen }) }),
    },
    {
      name: 'Fn.contramap keeps refusal when second ignores NullOr(Boolean) param',
      fn: Fn.contramap(ignoresNullable, { x: Schema.Int }, ({ x }) => ({
        flag: Ord.gt(Num.add(x, Number.MAX_SAFE_INTEGER), 0),
      })),
      nested: ignoresNullable({ flag: Ord.gt(Num.add(xOpen, Number.MAX_SAFE_INTEGER), 0) }),
    },
    {
      name: 'Fn.contramap keeps refusal when second ignores Unknown param',
      fn: Fn.contramap(ignoresUnknown, { x: Schema.Int }, ({ x }) => ({
        flag: Ord.gt(Num.add(x, Number.MAX_SAFE_INTEGER), 0),
      })),
      nested: ignoresUnknown({ flag: Ord.gt(Num.add(xOpen, Number.MAX_SAFE_INTEGER), 0) }),
    },
  ]

  it.each(strictRows)('$name', ({ fn, nested }) => {
    expect(Fn.runChecked(fn, { x: 0 })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(fn({ x: xOpen }), { x: 0 })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(nested, { x: 0 })).toEqual(Result.succeed(1))

    expect(Fn.runChecked(fn, { x: 1 })).toMatchObject({ failure: { phase: 'body' } })
    expect(Expr.evalResult(fn({ x: xOpen }), { x: 1 })).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
    expect(Expr.evalResult(nested, { x: 1 })).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
  })
})

// ---------------------------------------------------------------------------
// Operation.derived and Operation.expandDerived
// ---------------------------------------------------------------------------

const sumDefinition = Fn.make({ a: Flags, b: Flags }, ({ a, b }) => Num.add(a, b)).returns(Flags)
/** `a + b` over `Flags`: its argument and result Schemas are the contracts. */
const sum = Operation.derived({
  id: 'table.sum',
  version: 1,
  definition: sumDefinition,
  args: p => [p.a, p.b],
  claims: { identity: { value: 0, side: 'both' } },
})
/**
 * Bounds with no `isInt`: an expansion leaves a call unexpanded where a
 * check it cannot state (`isInt` of `add`'s result) would be lost.
 */
const Bounded = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const viaAddDefinition = Fn.make({ a: Bounded }, ({ a }) => add(a, 1)).returns(Bounded)
/** A derived operation whose body calls `add`, which a table must implement. */
const viaAdd = Operation.derived({
  id: 'table.viaAdd',
  version: 1,
  definition: viaAddDefinition,
  args: p => [p.a],
})
/** The same body, given `add`'s implementation when it is defined. */
const viaAddBundled = Operation.derived({
  id: 'table.viaAddBundled',
  version: 1,
  definition: viaAddDefinition,
  args: p => [p.a],
  foreign: honest,
})

const sumTable = Operation.implementations('sum', sum.implementation)
const viaAddTable = Operation.implementations('viaAdd', viaAdd.implementation)
const viaAddWithAdd = Operation.implementations(
  'viaAdd+add',
  viaAdd.implementation,
  Operation.implement(add, (a, b) => Math.min(1000, a + b)),
)
const bundledWithAdd = Operation.implementations(
  'bundled+add',
  viaAddBundled.implementation,
  Operation.implement(add, (a, b) => Math.min(1000, a + b)),
)
const bundledAlone = Operation.implementations('bundled', viaAddBundled.implementation)

const sumAt = sum(xFlags, 1)
const sumExpanded = Operation.expandDerived(sumAt, [sum])
const viaAddExpanded = Operation.expandDerived(viaAdd(xFlags), [viaAdd])

describe('composition table: Operation.derived', () => {
  const plain = Fn.make({ a: Flags }, ({ a }) => a).returns(Flags)
  it.each([
    { phase: 'where', contracted: plain.where(({ a }) => Ord.lte(a, 10)) },
    {
      phase: 'ensures',
      contracted: plain.ensures(({ result }) => Ord.lte(result, 10)),
    },
  ])('Operation.derived keeps $phase', ({ phase, contracted }) => {
    const op = Operation.derived({
      id: 'table.contracted',
      version: 1,
      definition: contracted,
      args: p => [p.a],
    })
    const foreign = Operation.implementations('contracted', op.implementation)
    expect(Expr.evalResult(op(11), {}, { foreign })).toMatchObject({
      failure: { reason: 'failed', detail: expect.stringContaining(`${phase} contract failed`) },
    })
    expect(Expr.evalResult(Operation.expandDerived(op(11), [op]), {})).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining(`fn: ${phase}`) },
    })
  })

  it('Operation.derived keeps parameter Schema', () => {
    expect(Expr.evalResult(sumAt, { x: 5 }, { foreign: sumTable })).toEqual(Result.succeed(6))
    expect(Expr.evalResult(sumAt, { x: -1 }, { foreign: sumTable })).toMatchObject({
      failure: { reason: 'ill-typed', detail: expect.stringContaining('argument 1') },
    })
  })

  it('Operation.derived keeps return Schema', () => {
    expect(Expr.evalResult(sumAt, { x: 999 }, { foreign: sumTable })).toEqual(Result.succeed(1000))
    expect(Expr.evalResult(sumAt, { x: 1000 }, { foreign: sumTable })).toMatchObject({
      failure: { reason: 'failed', detail: expect.stringContaining('returns contract failed') },
    })
  })

  it('Operation.derived keeps implementations table', () => {
    expect(Expr.evalResult(viaAdd(xFlags), { x: 5 }, { foreign: viaAddWithAdd })).toEqual(
      Result.succeed(6),
    )
    expect(
      Result.isFailure(Expr.evalResult(viaAdd(xFlags), { x: 5 }, { foreign: viaAddTable })),
    ).toBe(true)
  })

  it('Operation.derived keeps rewrite policy', () => {
    const call = sum(xFlags, 0)
    const sumEvidence = Conformance.checkOperation(sum, sumTable).evidence
    const residual = (options: Expr.ReaderOptions) =>
      Path.nodeOf(Expr.residualize(call, {}, options))
    expect(calls(residual({ foreign: sumTable }), sum)).toBe(true)
    expect(
      calls(residual({ foreign: sumTable, rewritePolicy: Expr.RewritePolicy.verified([]) }), sum),
    ).toBe(true)
    expect(
      calls(
        residual({ foreign: sumTable, rewritePolicy: Expr.RewritePolicy.verified(sumEvidence) }),
        sum,
      ),
    ).toBe(false)
    expect(
      calls(residual({ foreign: sumTable, rewritePolicy: Expr.RewritePolicy.trusted }), sum),
    ).toBe(false)
  })

  it('Operation.derived keeps allowlist', async () => {
    const run = (allowed: ReadonlyArray<Node.ForeignOp>) =>
      sandboxed(allowed, viaAddWithAdd, Interpreter.evalExpr(viaAdd(xFlags), { x: 5 }))
    expect(Exit.isFailure(await run([viaAdd.descriptor]))).toBe(true)
    expect(Exit.isSuccess(await run([viaAdd.descriptor, add.descriptor]))).toBe(true)
  })

  // The body runs only from the evaluating table; `Operation.implementations`
  // brings the definition-time `add` along under its own key, which the
  // allowlist filters like any other.
  it.each([
    { table: 'with add given', foreign: bundledWithAdd },
    { table: 'with add brought along', foreign: bundledAlone },
  ])(
    'Operation.derived keeps allowlist when its definition bundles an implementation ($table)',
    async ({ foreign }) => {
      const run = (allowed: ReadonlyArray<Node.ForeignOp>) =>
        sandboxed(allowed, foreign, Interpreter.evalExpr(viaAddBundled(xFlags), { x: 5 }))
      expect(Exit.isFailure(await run([viaAddBundled.descriptor]))).toBe(true)
      expect(Exit.isSuccess(await run([viaAddBundled.descriptor, add.descriptor]))).toBe(true)
    },
  )
})

describe('composition table: Operation.expandDerived', () => {
  it('Operation.expandDerived keeps parameter Schema', () => {
    expect(calls(Path.nodeOf(sumExpanded), sum)).toBe(false)
    expect(Expr.evalResult(sumExpanded, { x: 5 })).toEqual(Result.succeed(6))
    expect(Expr.evalResult(sumExpanded, { x: -1 })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining('fn: param a') },
    })
  })

  it('Operation.expandDerived keeps return Schema', () => {
    expect(Expr.evalResult(sumExpanded, { x: 999 })).toEqual(Result.succeed(1000))
    expect(Expr.evalResult(sumExpanded, { x: 1000 })).toMatchObject({
      failure: { reason: 'unmatched', detail: expect.stringContaining('fn: returns') },
    })
  })

  it('Operation.expandDerived keeps implementations table', () => {
    expect(calls(Path.nodeOf(viaAddExpanded), viaAdd)).toBe(false)
    expect(Expr.evalResult(viaAddExpanded, { x: 5 }, { foreign: honest })).toEqual(
      Result.succeed(6),
    )
    expect(Result.isFailure(Expr.evalResult(viaAddExpanded, { x: 5 }))).toBe(true)
  })

  it('Operation.expandDerived keeps rewrite policy', () => {
    const definition = Fn.make({ a: Bounded }, ({ a }) => add(a, 0)).returns(Bounded)
    const viaZero = Operation.derived({
      id: 'table.viaZero',
      version: 1,
      definition,
      args: p => [p.a],
    })
    const expanded = Operation.expandDerived(viaZero(xFlags), [viaZero])
    const residual = (options: Expr.ReaderOptions) =>
      Path.nodeOf(Expr.residualize(expanded, {}, options))
    expect(calls(Path.nodeOf(expanded), viaZero)).toBe(false)
    expect(calls(residual({ foreign: honest }), add)).toBe(true)
    expect(
      calls(residual({ foreign: honest, rewritePolicy: Expr.RewritePolicy.verified([]) }), add),
    ).toBe(true)
    expect(
      calls(
        residual({ foreign: honest, rewritePolicy: Expr.RewritePolicy.verified(evidence) }),
        add,
      ),
    ).toBe(false)
    expect(
      calls(residual({ foreign: honest, rewritePolicy: Expr.RewritePolicy.trusted }), add),
    ).toBe(false)
  })

  it('Operation.expandDerived keeps SQL lowerings', () => {
    const lower = (expr: Expr.Expr<Open, boolean | null>, foreign: OperationSql.ForeignLowerings) =>
      Sql.toWhere(expr, { dialect: 'sqlite', rowPrefix: Path.root(), foreign })
    expect(Result.isFailure(lower(Ord.gte(sumAt, 0), OperationSql.lowerings()))).toBe(true)
    expect(Result.isSuccess(lower(Ord.gte(sumExpanded, 0), OperationSql.lowerings()))).toBe(true)
    expect(Result.isFailure(lower(Ord.gte(viaAddExpanded, 0), OperationSql.lowerings()))).toBe(true)
    expect(Result.isSuccess(lower(Ord.gte(viaAddExpanded, 0), addLowerings))).toBe(true)
  })

  it('Operation.expandDerived keeps allowlist', async () => {
    const run = (allowed: ReadonlyArray<Node.ForeignOp>) =>
      sandboxed(allowed, honest, Interpreter.evalExpr(viaAddExpanded, { x: 5 }))
    expect(Exit.isFailure(await run([other.descriptor]))).toBe(true)
    expect(Exit.isSuccess(await run([add.descriptor]))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Language.compose and Language.restrict
// ---------------------------------------------------------------------------

const inc = Operation.define({
  id: 'table.inc',
  version: 1,
  args: [Flags],
  returns: Flags,
  nulls: 'strict',
})
const dbl = Operation.define({
  id: 'table.dbl',
  version: 1,
  args: [Flags],
  returns: Flags,
  nulls: 'strict',
})
const incLowering = OperationSql.lowering(inc, {
  sqlite: a => OperationSql.piece`(${a} + 1)`,
  postgres: a => OperationSql.piece`(${a} + 1)`,
})
const dblLowering = OperationSql.lowering(dbl, {
  sqlite: a => OperationSql.piece`(${a} * 2)`,
  postgres: a => OperationSql.piece`(${a} * 2)`,
})
const Counting = Language.make(
  { count: { inc } },
  { lowerings: OperationSql.lowerings(incLowering) },
)
const Doubling = Language.make(
  { scale: { dbl } },
  { lowerings: OperationSql.lowerings(dblLowering) },
)
const DoublingUnlowered = Language.make({ scale: { dbl } })
const Both = Language.compose(Counting, Doubling)
const CountingOnly = Language.restrict(Both, { count: Both.families.count })

const countBinding = Operation.implement(inc, a => a + 1)
const countingImpl = Language.complete(
  CountingOnly,
  Operation.implementations('counting', countBinding),
)
const bothImpl = Language.complete(
  Both,
  Operation.implementations(
    'both',
    countBinding,
    Operation.implement(dbl, a => a * 2),
  ),
)

const incAt = inc(xFlags)
const dblAt = dbl(xFlags)

describe('composition table: Language.compose', () => {
  it('Language.compose keeps parameter Schema', () => {
    expect(Expr.evalResult(incAt, { x: 5 }, { foreign: bothImpl })).toEqual(Result.succeed(6))
    expect(Expr.evalResult(incAt, { x: -1 }, { foreign: bothImpl })).toMatchObject({
      failure: { reason: 'ill-typed', detail: expect.stringContaining('argument 1') },
    })
  })

  it('Language.compose keeps return Schema', () => {
    expect(Expr.evalResult(dblAt, { x: 500 }, { foreign: bothImpl })).toEqual(Result.succeed(1000))
    expect(Expr.evalResult(dblAt, { x: 501 }, { foreign: bothImpl })).toMatchObject({
      failure: { reason: 'ill-typed', detail: expect.stringContaining('result Schema') },
    })
  })

  it('Language.compose keeps implementations table', () => {
    expect(Expr.evalResult(dbl(incAt), { x: 5 }, { foreign: bothImpl })).toEqual(Result.succeed(12))
    expect(() =>
      // @ts-expect-error: the composed language requires table.dbl@1
      Language.complete(Both, countingImpl),
    ).toThrow(/missing implementations for "table\.dbl@1"/)
  })

  it('Language.compose keeps SQL lowerings', () => {
    const lowered = LanguageSql.sql(Both, 'sqlite')
    expect(
      Result.isSuccess(
        Sql.toWhere(Ord.gte(dbl(incAt), 0), {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
          foreign: lowered,
        }),
      ),
    ).toBe(true)
    const partlyLowered = Language.compose(Counting, DoublingUnlowered)
    expect(() => LanguageSql.sql(partlyLowered, 'sqlite')).toThrow(
      /no sqlite lowering of "table\.dbl@1"/,
    )
  })

  it('Language.compose keeps allowlist', async () => {
    const run = (allowed: ReadonlyArray<Node.ForeignOp>) =>
      sandboxed(allowed, bothImpl, Interpreter.evalExpr(dbl(incAt), { x: 5 }))
    expect(Exit.isFailure(await run([inc.descriptor]))).toBe(true)
    expect(Exit.isSuccess(await run([inc.descriptor, dbl.descriptor]))).toBe(true)
  })
})

describe('composition table: Language.restrict', () => {
  it('Language.restrict keeps parameter Schema', () => {
    expect(Expr.evalResult(incAt, { x: 5 }, { foreign: countingImpl })).toEqual(Result.succeed(6))
    expect(Expr.evalResult(incAt, { x: -1 }, { foreign: countingImpl })).toMatchObject({
      failure: { reason: 'ill-typed', detail: expect.stringContaining('argument 1') },
    })
  })

  it('Language.restrict keeps return Schema', () => {
    expect(Expr.evalResult(incAt, { x: 999 }, { foreign: countingImpl })).toEqual(
      Result.succeed(1000),
    )
    expect(Expr.evalResult(incAt, { x: 1000 }, { foreign: countingImpl })).toMatchObject({
      failure: { reason: 'ill-typed', detail: expect.stringContaining('result Schema') },
    })
  })

  it('Language.restrict keeps implementations table', () => {
    expect(Result.isFailure(Expr.evalResult(dblAt, { x: 5 }, { foreign: countingImpl }))).toBe(true)
    expect(() =>
      // @ts-expect-error: the kept family must still be implemented
      Language.complete(CountingOnly, Operation.implementations('missing')),
    ).toThrow(/missing implementations for "table\.inc@1"/)
  })

  it('Language.restrict keeps SQL lowerings', () => {
    const lowered = LanguageSql.sql(CountingOnly, 'sqlite')
    const lower = (expr: Expr.Expr<Open, boolean | null>) =>
      Sql.toWhere(expr, { dialect: 'sqlite', rowPrefix: Path.root(), foreign: lowered })
    expect(Result.isSuccess(lower(Ord.gte(incAt, 0)))).toBe(true)
    expect(Result.isFailure(lower(Ord.gte(dblAt, 0)))).toBe(true)
  })

  it('Language.restrict keeps allowlist', async () => {
    const run = (allowed: ReadonlyArray<Node.ForeignOp>) =>
      sandboxed(allowed, countingImpl, Interpreter.evalExpr(incAt, { x: 5 }))
    expect(Exit.isFailure(await run([dbl.descriptor]))).toBe(true)
    expect(Exit.isSuccess(await run([inc.descriptor]))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Machine.lift, Machine.each, Transition.lift
// ---------------------------------------------------------------------------

const Small = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))
const Counter = Schema.Struct({ id: Schema.String, n: Flags })
const ByInput = Schema.Struct({ by: Small })

const Bump = Transition.make({
  state: Counter,
  input: ByInput,
  when: ({ state, input }) => Ord.lte(Num.add(state.n, input.by), 100),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
  ensures: ({ state, next }) => Ord.gt(next.n, state.n),
})
/** The same step without a postcondition, which every lift (`Machine.each` too) takes. */
const BumpPlain = Transition.make({
  state: Counter,
  input: ByInput,
  when: ({ state, input }) => Ord.lte(Num.add(state.n, input.by), 100),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})
/** The same step with a postcondition it breaks. */
const BumpLying = Transition.make({
  state: Counter,
  input: ByInput,
  when: ({ state, input }) => Ord.lte(Num.add(state.n, input.by), 100),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
  ensures: ({ state, next }) => Ord.lt(next.n, state.n),
})
/** A step whose guard and write call `add`. */
const BumpForeign = Transition.make({
  state: Counter,
  input: ByInput,
  when: ({ state, input }) => Ord.lte(add(state.n, input.by), 100),
  apply: ({ state, input }) => [Transition.set(state.n, add(state.n, input.by))],
})

/**
 * A custom operation's result written by an `UPDATE` is not lowered (its
 * refusal has no SQL test), so lowerings are carried through its guard.
 */
const SetUnderForeign = Transition.make({
  state: Counter,
  input: ByInput,
  when: ({ state, input }) => Ord.lte(add(state.n, input.by), 100),
  apply: ({ state, input }) => [Transition.set(state.n, input.by)],
})

type ChildStep = typeof BumpForeign

const Outer = Schema.Struct({ child: Counter })
const Counters = Arr.keyed(Counter, each => each.id)
const OuterList = Schema.Struct({ items: Counters })
const counters = (n: number) => ({ items: Keyed.make(Counters, [{ id: 'a', n }]) })

/** How one lift runs a child step on a child holding `n`, given `by`. */
interface Lift {
  readonly name: string
  readonly step: (
    tr: ChildStep,
    n: number,
    by: number,
    options?: Expr.ReaderOptions,
  ) => Result.Result<number, Transition.Refused>
  readonly sandboxStep: (
    tr: ChildStep,
    allowed: ReadonlyArray<Node.ForeignOp>,
  ) => Promise<Exit.Exit<unknown, Transition.Refused>>
  readonly prove: (tr: ChildStep) => Promise<Verdict.Verdict>
}

const once = (tr: ChildStep) => Machine.make({ state: Counter, transitions: { tr } })

const liftedAt = (tr: ChildStep) => Transition.lift(Path.from(Outer).child, tr)
const machineLiftedAt = (tr: ChildStep) =>
  Machine.lift(Path.from(Outer).child, once(tr)).transitions.tr
const eachAt = (tr: ChildStep) => Machine.each(Path.from(OuterList).items, once(tr)).transitions.tr

const outerLift = (
  name: string,
  at: (tr: ChildStep) => Transition.Transition<typeof Outer.Type, { readonly by: number }, unknown>,
): Lift => ({
  name,
  step: (tr, n, by, options) =>
    Result.map(
      Transition.step(at(tr), { child: { id: 'a', n } }, { by }, undefined, options),
      ({ state }) => state.child.n,
    ),
  sandboxStep: (tr, allowed) =>
    sandboxed(allowed, honest, Interpreter.step(at(tr), { child: { id: 'a', n: 5 } }, { by: 5 })),
  prove: tr => Effect.runPromise(Prove.transition(Outer, at(tr))),
})

const lifts: ReadonlyArray<Lift> = [
  outerLift('Transition.lift', liftedAt),
  outerLift('Machine.lift', machineLiftedAt),
  {
    name: 'Machine.each',
    step: (tr, n, by, options) =>
      Result.map(
        Transition.step(eachAt(tr), counters(n), { by, id: 'a' }, undefined, options),
        ({ state }) => Keyed.toArray(state.items)[0]!.n,
      ),
    sandboxStep: (tr, allowed) =>
      sandboxed(allowed, honest, Interpreter.step(eachAt(tr), counters(5), { by: 5, id: 'a' })),
    prove: tr => Effect.runPromise(Prove.transition(OuterList, eachAt(tr))),
  },
]

/**
 * A child writing a nested field, which `Machine.each` patches with the field
 * of the child's own step on the row: its guard and write call `add`.
 */
const Tally = Schema.Struct({ id: Schema.String, meta: Schema.Struct({ hits: Flags }) })
const TallyList = Arr.keyed(Tally, each => each.id)
const Tallies = Schema.Struct({ items: TallyList })
const Hit = Transition.make({
  state: Tally,
  input: ByInput,
  when: ({ state, input }) => Ord.lte(add(state.meta.hits, input.by), 100),
  apply: ({ state, input }) => [
    Transition.set(
      state.meta.hits,
      add(
        state.meta.hits,
        Expr.opaque({ name: 'by', reads: [input.by] }, env => env.input.by),
      ),
    ),
  ],
})
const hit = Machine.each(
  Path.from(Tallies).items,
  Machine.make({ state: Tally, transitions: { Hit } }),
).transitions.Hit
const tallies = { items: Keyed.make(TallyList, [{ id: 'a', meta: { hits: 5 } }]) }

describe('composition table: Machine.lift, Machine.each, Transition.lift', () => {
  it.each(lifts)('$name keeps precondition', ({ step }) => {
    expect(step(BumpPlain, 5, 5)).toEqual(Result.succeed(10))
    expect(step(BumpPlain, 95, 10)).toMatchObject({ failure: { why: { _tag: 'Guard' } } })
  })

  it.each(lifts)('$name keeps parameter Schema', ({ step }) => {
    expect(step(BumpPlain, 5, 10)).toEqual(Result.succeed(15))
    expect(step(BumpPlain, 5, 11)).toMatchObject({ failure: { why: { _tag: 'Input' } } })
  })

  it.each(lifts.filter(lift => lift.name !== 'Machine.each'))(
    '$name keeps postcondition',
    async ({ prove }) => {
      expect(Verdict.isTrue(await prove(Bump))).toBe(true)
      expect(Verdict.isFalse(await prove(BumpLying))).toBe(true)
    },
  )

  // `Machine.each` cannot lift a child's postcondition over the element it
  // touched yet, so it refuses the child rather than drop the postcondition.
  it('Machine.each keeps postcondition', () => {
    expect(() => eachAt(Bump)).toThrow(/Machine\.each: transition "tr" has a postcondition/)
    expect(() => eachAt(BumpLying)).toThrow(/cannot carry a postcondition yet/)
    expect(eachAt(BumpPlain).ensures).toEqual(Option.none())
    expect(
      Result.map(
        Transition.step(eachAt(BumpPlain), counters(5), { by: 5, id: 'a' }),
        ({ state }) => Keyed.toArray(state.items)[0]!.n,
      ),
    ).toEqual(Result.succeed(10))
  })

  it('Machine.each (nested write) keeps implementations table', () => {
    const step = (options?: Expr.ReaderOptions) =>
      Result.map(
        Transition.step(hit, tallies, { by: 5, id: 'a' }, undefined, options),
        ({ state }) => Keyed.toArray(state.items)[0]!.meta.hits,
      )
    expect(step({ foreign: honest })).toEqual(Result.succeed(10))
    expect(Result.isFailure(step())).toBe(true)
  })

  it('Machine.each (nested write) keeps allowlist', async () => {
    const sandboxStep = (allowed: ReadonlyArray<Node.ForeignOp>) =>
      sandboxed(allowed, honest, Interpreter.step(hit, tallies, { by: 5, id: 'a' }))
    expect(Exit.isFailure(await sandboxStep([other.descriptor]))).toBe(true)
    expect(Exit.isSuccess(await sandboxStep([add.descriptor]))).toBe(true)
  })

  it.each(lifts)('$name keeps implementations table', ({ step }) => {
    expect(step(BumpForeign, 5, 5, { foreign: honest })).toEqual(Result.succeed(10))
    expect(Result.isFailure(step(BumpForeign, 5, 5))).toBe(true)
  })

  it.each(lifts)('$name keeps allowlist', async ({ sandboxStep }) => {
    expect(Exit.isFailure(await sandboxStep(BumpForeign, [other.descriptor]))).toBe(true)
    expect(Exit.isSuccess(await sandboxStep(BumpForeign, [add.descriptor]))).toBe(true)
  })

  it.each([
    { name: 'Transition.lift', at: liftedAt },
    { name: 'Machine.lift', at: machineLiftedAt },
  ])('$name keeps SQL lowerings', ({ at }) => {
    const lower = (foreign: OperationSql.ForeignLowerings) =>
      Sql.toUpdate('outer', at(SetUnderForeign), { by: 5 }, { dialect: 'sqlite', foreign })
    expect(
      Result.isSuccess(
        Sql.toUpdate('child', SetUnderForeign, { by: 5 }, { foreign: addLowerings }),
      ),
    ).toBe(true)
    expect(Result.isFailure(lower(OperationSql.lowerings()))).toBe(true)
    expect(Result.isSuccess(lower(addLowerings))).toBe(true)
    const written = Sql.toUpdate('outer', at(BumpForeign), { by: 5 }, { foreign: addLowerings })
    expect(
      Result.isFailure(written) &&
        written.failure._tag === 'LowerUnsupportedError' &&
        written.failure.message,
    ).toContain('may refuse')
  })
})

// A key's contracts (identity laws 1, 2 and 4) under the two ways a key Schema is built from
// others: a tuple or struct of parts, and `Id.make`'s brand.
describe('composition table: a key built of parts, and Id.make', () => {
  const Part = Id.make('Part')
  const parts = [
    ['a tuple', Schema.Tuple([Part, Schema.Int])],
    ['a struct', Schema.Struct({ part: Part, n: Schema.Int })],
    ['Id.make of a tuple', Id.make('Whole', Schema.Tuple([Part, Schema.Int]))],
  ] as const

  it.each(parts)(
    '%s keeps admission: a refused part refuses the whole, by its path',
    (_label, key) => {
      expect(Result.isSuccess(Key.admit(key))).toBe(true)
      const broken = Key.admit(Id.make('Broken', Schema.Tuple([Part, Schema.Finite])))
      expect(
        Result.isFailure(broken) && broken.failure.refusals.map(r => [r.at, r.reason]),
      ).toEqual([[[1], 'not-safe-integer']])
    },
  )

  it('Id.make keeps its key’s equality and encoding: a branded key is written as its parts', () => {
    const Whole = Id.make('Whole', Schema.Tuple([Part, Schema.Int]))
    const plain = Schema.Tuple([Part, Schema.Int])
    const key = Id.value(Whole, ['p1', -0])
    expect(Key.encode(Whole)(key)).toBe(Key.encode(plain)([Id.value(Part, 'p1'), 0]))
    expect(Key.equivalence(Whole)(key, Id.value(Whole, ['p1', 0]))).toBe(true)
    expect(Result.isFailure(Key.decode(Whole)('["",1]'))).toBe(true)
  })
})
