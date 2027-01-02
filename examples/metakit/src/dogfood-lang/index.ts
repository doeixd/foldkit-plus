import { Function, Option, Result, Schema, pipe } from 'effect'
import { Expr, Num, Ord, Path } from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as LanguageSql from '@doeixd/metakit/language/sql'
import * as Node from '@doeixd/metakit/node'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import { LowerUnsupportedError, Pass, Pipeline } from '@doeixd/metakit/pass'
import * as Syntax from '@doeixd/metakit/syntax'
import * as Tooling from '@doeixd/metakit/tooling'

// ---------------------------------------------------------------------------
// 1. Domain Schemas (Parcel shipping & risk scoring)
// ---------------------------------------------------------------------------

export const WeightGrams = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50_000 }))
export const ZoneTier = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
export const RateCents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500_000 }))
export const RiskScore = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
export const HandlingFlags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }))

export const ParcelBase = Schema.Struct({
  id: Schema.String,
  weightGrams: WeightGrams,
  zone: ZoneTier,
  baseRateCents: RateCents,
  surchargeCents: RateCents,
  riskScore: RiskScore,
  handlingFlags: HandlingFlags,
}).annotate({
  title: 'Parcel',
  description: 'Parcel shipping rate and handling record',
})

export const Parcel = ParcelBase.pipe(
  Expr.refine($ =>
    Expr.all(Ord.gte($.baseRateCents, 0), Ord.lte($.surchargeCents, $.baseRateCents)),
  ),
)

export type Parcel = typeof Parcel.Type

export const $parcel = Path.from(Parcel)

// ---------------------------------------------------------------------------
// 2. Custom Primitive, Generic & Derived Operations
// ---------------------------------------------------------------------------

export const capRate = Operation.validate(
  Operation.define({
    id: 'shipping.capRate',
    args: [RateCents, RateCents],
    returns: RateCents,
    claims: {
      commutative: true,
      associative: true,
      identity: { value: 0, side: 'both' },
      absorbing: { value: 500_000, result: 500_000, side: 'both' },
      monotone: ['up', 'up'],
      total: true,
    },
  }),
)

export const mergeFlags = Operation.validate(
  Operation.define({
    id: 'shipping.mergeFlags',
    args: [HandlingFlags, HandlingFlags],
    returns: HandlingFlags,
    claims: {
      commutative: true,
      associative: true,
      idempotent: true,
      identity: { value: 0, side: 'both' },
      absorbing: { value: 15, result: 15, side: 'both' },
      total: true,
    },
  }),
)

export const zoneMultiplier = Operation.validate(
  Operation.define({
    id: 'shipping.zoneMultiplier',
    args: [RateCents, ZoneTier],
    returns: RateCents,
    claims: {
      monotone: ['up', 'up'],
      total: true,
    },
  }),
)

export const higher = Operation.define({
  id: 'shipping.higher',
  over: <S extends Schema.Codec<number>>(of: S) => ({
    args: [of, of],
    returns: of,
    claims: {
      commutative: true,
      associative: true,
      idempotent: true,
      total: true,
    },
  }),
})

export const higherRate = Operation.validate(higher(RateCents))
export const higherScore = Operation.validate(higher(RiskScore))

export const expressFeeFn = Fn.params({ base: RateCents, surcharge: RateCents })
  .where(({ base, surcharge }) => Ord.lte(surcharge, base))
  .returns(RateCents)
  .body(({ base, surcharge }) =>
    Expr.when(Ord.gt(Num.add(base, surcharge), 500_000), {
      then: 500_000,
      else: Num.add(base, surcharge),
    }),
  )

export const expressFee = Operation.validate(
  Operation.derived({
    id: 'shipping.expressFee',
    definition: expressFeeFn,
    args: p => [p.base, p.surcharge],
  }),
)

// ---------------------------------------------------------------------------
// 3. Language Composition, Completeness & Restriction
// ---------------------------------------------------------------------------

export const RateLanguage = Language.make({
  rate: {
    capRate,
    zoneMultiplier,
    higherRate,
    expressFee,
  },
})

export const HandlingLanguage = Language.make({
  handling: {
    mergeFlags,
    higherScore,
  },
})

export const ShippingLanguage = Language.compose(RateLanguage, HandlingLanguage)

export const BrowserShippingLanguage = Language.restrict(ShippingLanguage, {
  rate: { capRate: ShippingLanguage.families.rate.capRate },
  handling: { mergeFlags: ShippingLanguage.families.handling.mergeFlags },
})

export const rawShippingImpls = Operation.implementations(
  'shipping-js',
  Operation.implement(capRate, (a, b) => Math.min(500_000, a + b)),
  Operation.implement(mergeFlags, (a, b) => a | b),
  Operation.implement(zoneMultiplier, (rate, zone) => Math.min(500_000, rate * zone)),
  Operation.implement(higher, (a, b) => (a >= b ? a : b)),
  expressFee.implementation,
)

export const shippingImpls = Language.complete(ShippingLanguage, rawShippingImpls)

// ---------------------------------------------------------------------------
// 4. Pipeable Syntax Combinators
// ---------------------------------------------------------------------------

export const Shipping = Syntax.dualLanguage(ShippingLanguage)
export const multiplyRateByZone = Syntax.dual(zoneMultiplier, { self: 1 })

export const clampRate: {
  <const Cap extends Kit.TermInput<number | null>>(
    cap: Cap,
  ): <const Val extends Kit.TermInput<number | null>>(
    value: Val,
  ) => Kit.StrictExpr<readonly [Val, Cap], number>
  <const Val extends Kit.TermInput<number | null>, const Cap extends Kit.TermInput<number | null>>(
    value: Val,
    cap: Cap,
  ): Kit.StrictExpr<readonly [Val, Cap], number>
} = Function.dual(2, (value: Kit.TermInput<number | null>, cap: Kit.TermInput<number | null>) =>
  Expr.when(Ord.gt(value, cap), { then: cap, else: value }),
)

// ---------------------------------------------------------------------------
// 5. Low-Level Build & Node Construction
// ---------------------------------------------------------------------------

/** Builds `capRate(a, b) >= threshold` directly via Build.call & Node.Lit. */
export const buildRateFloorExpr = (threshold: number) => {
  const sumExpr = Build.call(capRate.descriptor, [$parcel.baseRateCents, $parcel.surchargeCents])
  const checkNode = Node.Call({
    op: Ord.gteOp,
    args: [Build.toNode(sumExpr), Node.Lit({ value: threshold })],
  })
  return Build.wrap<Parcel, boolean>(checkNode)
}

// ---------------------------------------------------------------------------
// 6. SQL Lowerings (/operation/sql + /language/sql)
// ---------------------------------------------------------------------------

export const shippingSqlLowerings = lowerings(
  lowering(capRate, {
    sqlite: (a, b) => piece`MIN(500000, (${a} + ${b}))`,
    postgres: (a, b) => piece`LEAST(500000, (${a} + ${b}))`,
  }),
  lowering(mergeFlags, {
    sqlite: (a, b) => piece`(${a} | ${b})`,
    postgres: (a, b) => piece`(${a} | ${b})`,
  }),
  lowering(zoneMultiplier, {
    sqlite: (rate, zone) => piece`MIN(500000, (${rate} * ${zone}))`,
    postgres: (rate, zone) => piece`LEAST(500000, (${rate} * ${zone}))`,
  }),
  lowering(higher, {
    sqlite: (a, b) => piece`MAX(${a}, ${b})`,
    postgres: (a, b) => piece`GREATEST(${a}, ${b})`,
  }),
  lowering(expressFee, {
    sqlite: (...args) => {
      const [base, surcharge] = args
      return piece`CASE WHEN (${surcharge} <= ${base}) THEN MIN(500000, (${base} + ${surcharge})) ELSE NULL END`
    },
    postgres: (...args) => {
      const [base, surcharge] = args
      return piece`CASE WHEN (${surcharge} <= ${base}) THEN LEAST(500000, (${base} + ${surcharge})) ELSE NULL END`
    },
  }),
)

export const shippingPgLowerings = LanguageSql.sql(
  ShippingLanguage,
  'postgres',
  shippingSqlLowerings,
)

export const shippingSqliteLowerings = LanguageSql.sql(
  ShippingLanguage,
  'sqlite',
  shippingSqlLowerings,
)

// ---------------------------------------------------------------------------
// 7. Custom Lowering Passes (/pass)
// ---------------------------------------------------------------------------

const isRateCents = Schema.is(RateCents)
const isHandlingFlags = Schema.is(HandlingFlags)

export const foldCapRate = Pass.rewrite({
  id: 'shipping.foldCapRate',
  version: 1,
  rewrite: Kit.Front.bottomUp(node => {
    if (!Node.$is('Call')(node) || node.op !== capRate.descriptor) return node
    const [a, b] = node.args
    return a !== undefined &&
      b !== undefined &&
      Node.$is('Lit')(a) &&
      Node.$is('Lit')(b) &&
      isRateCents(a.value) &&
      isRateCents(b.value)
      ? Node.Lit({ value: Math.min(500_000, a.value + b.value) })
      : node
  }),
})

export const foldMergeFlags = Pass.rewrite({
  id: 'shipping.foldMergeFlags',
  version: 1,
  rewrite: Kit.Front.bottomUp(node => {
    if (!Node.$is('Call')(node) || node.op !== mergeFlags.descriptor) return node
    const [a, b] = node.args
    return a !== undefined &&
      b !== undefined &&
      Node.$is('Lit')(a) &&
      Node.$is('Lit')(b) &&
      isHandlingFlags(a.value) &&
      isHandlingFlags(b.value)
      ? Node.Lit({ value: a.value | b.value })
      : node
  }),
})

export const shippingFront = Kit.Front.standard.pipe(
  Pipeline.after(Kit.Normalize.pass, foldCapRate),
  Pipeline.after(foldCapRate, foldMergeFlags),
)

// Mini 4-phase custom pipeline (rewrite -> annotate -> lower -> emit) for Pass + Law.* probing

const nodeHasForeignCall = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Opaque: () => false,
    Call: c => Node.isForeign(c.op) || c.args.some(nodeHasForeignCall),
    If: i =>
      nodeHasForeignCall(i.cond) || nodeHasForeignCall(i.then) || nodeHasForeignCall(i.otherwise),
    Match: m =>
      nodeHasForeignCall(m.on) ||
      m.cases.some(([, branch]) => nodeHasForeignCall(branch)) ||
      (Option.isSome(m.otherwise) && nodeHasForeignCall(m.otherwise.value)),
    Rows: r =>
      nodeHasForeignCall(Node.rowsSource(r.over)) || Node.rowsBody(r).some(nodeHasForeignCall),
  })

export const hasForeignCallFact = Pass.fact<Node.Node, boolean>({
  id: 'shipping.hasForeignCall',
  version: 1,
  of: nodeHasForeignCall,
})

export const annotateNodePass = Pass.sync({
  id: 'shipping.annotate',
  version: 1,
  kind: 'annotate',
  facts: [hasForeignCallFact.meta],
  run: (node: Node.Node) => Result.succeed(Pass.annotate(node)),
})

export type RateIr =
  | { readonly kind: 'lit'; readonly value: number }
  | { readonly kind: 'field'; readonly name: string }
  | { readonly kind: 'cap'; readonly left: RateIr; readonly right: RateIr }
  | { readonly kind: 'gte'; readonly left: RateIr; readonly right: RateIr }

const lowerNodeToIr = (node: Node.Node): Result.Result<RateIr, LowerUnsupportedError> => {
  const unsupported = (detail: string) =>
    Result.fail(
      new LowerUnsupportedError({
        target: 'js',
        pass: { id: 'shipping.lowerRateIr', version: 1 },
        parts: [{ at: [], node: Option.some(node), detail }],
      }),
    )

  return Node.$match(node, {
    Lit: l =>
      typeof l.value === 'number' && Number.isInteger(l.value)
        ? Result.succeed<RateIr>({ kind: 'lit', value: l.value })
        : unsupported('only integer literals are lowered by shipping.lowerRateIr'),
    Path: p =>
      p.segments.length === 1 && typeof p.segments[0] === 'string'
        ? Result.succeed<RateIr>({ kind: 'field', name: p.segments[0] })
        : unsupported('only top-level field paths are lowered by shipping.lowerRateIr'),
    Call: c => {
      const [a, b] = c.args
      if (a === undefined || b === undefined) {
        return unsupported('expected binary call')
      }
      if (c.op !== capRate.descriptor && c.op !== Ord.gteOp) {
        return unsupported(`unsupported op ${c.op.id}`)
      }
      const left = lowerNodeToIr(a)
      if (Result.isFailure(left)) return left
      const right = lowerNodeToIr(b)
      if (Result.isFailure(right)) return right
      return Result.succeed<RateIr>({
        kind: c.op === capRate.descriptor ? 'cap' : 'gte',
        left: left.success,
        right: right.success,
      })
    },
    If: () => unsupported('If not supported'),
    Match: () => unsupported('Match not supported'),
    Rows: () => unsupported('Rows not supported'),
    Opaque: () => unsupported('Opaque not supported'),
  })
}

export const evalRateIr = (ir: RateIr, env: Readonly<Record<string, number>>): number | boolean => {
  switch (ir.kind) {
    case 'lit':
      return ir.value
    case 'field':
      return env[ir.name] ?? 0
    case 'cap': {
      const l = evalRateIr(ir.left, env)
      const r = evalRateIr(ir.right, env)
      return typeof l === 'number' && typeof r === 'number' ? Math.min(500_000, l + r) : 0
    }
    case 'gte': {
      const l = evalRateIr(ir.left, env)
      const r = evalRateIr(ir.right, env)
      return typeof l === 'number' && typeof r === 'number' ? l >= r : false
    }
  }
}

export const printRateIr = (ir: RateIr): string => {
  switch (ir.kind) {
    case 'lit':
      return String(ir.value)
    case 'field':
      return `env[${JSON.stringify(ir.name)}]`
    case 'cap':
      return `Math.min(500000, (${printRateIr(ir.left)} + ${printRateIr(ir.right)}))`
    case 'gte':
      return `(${printRateIr(ir.left)} >= ${printRateIr(ir.right)})`
  }
}

export const lowerToRateIrPass = Pass.sync({
  id: 'shipping.lowerRateIr',
  version: 1,
  kind: 'lower',
  run: (annotated: Pass.Annotated<Node.Node>) => lowerNodeToIr(annotated.definition),
})

export const emitRateJsPass = Pass.sync({
  id: 'shipping.emitRateJs',
  version: 1,
  kind: 'emit',
  run: (ir: RateIr) => Result.succeed(printRateIr(ir)),
})

export const shippingEvalPipeline = Pipeline.start(foldCapRate).pipe(
  Pipeline.andThen(annotateNodePass),
  Pipeline.andThen(lowerToRateIrPass),
  Pipeline.andThen(emitRateJsPass),
)

// ---------------------------------------------------------------------------
// 8. Domain Expressions Using the Custom Language
// ---------------------------------------------------------------------------

export const totalRateExpr = pipe(
  $parcel.baseRateCents,
  Shipping.rate.capRate($parcel.surchargeCents),
  clampRate(250_000),
)

export const zonedRateExpr = pipe($parcel.zone, multiplyRateByZone($parcel.baseRateCents))

export const combinedFlagsExpr = pipe($parcel.handlingFlags, Shipping.handling.mergeFlags(1))

export const expressTotalExpr = expressFee($parcel.baseRateCents, $parcel.surchargeCents)

export const expandedExpressTotalExpr = Operation.expandDerived(expressTotalExpr, [expressFee])

/** Constant-foldable expression: lowers to Compile & Prove when shippingFront is supplied. */
export const meetsStandardFloorExpr = Ord.gte(
  $parcel.baseRateCents,
  Shipping.rate.capRate(1_000, 500),
)

/** Constant-foldable flag check: lowers to Compile & Prove when shippingFront is supplied. */
export const hasFragileOrSigExpr = Ord.gte(
  $parcel.handlingFlags,
  Shipping.handling.mergeFlags(1, 8),
)

/** Invariant provable with shippingFront: baseRateCents <= capRate(400_000, 100_000) (= 500_000). */
export const rateWithinCapInvariant = Ord.lte(
  $parcel.baseRateCents,
  Shipping.rate.capRate(400_000, 100_000),
)

export const highPriorityParcelExpr = Expr.all(
  Ord.gte(pipe($parcel.baseRateCents, Shipping.rate.capRate($parcel.surchargeCents)), 5_000),
  Ord.gte(Shipping.handling.higherScore($parcel.riskScore, 50), 70),
)

// ---------------------------------------------------------------------------
// 9. Tooling Definitions (Kit.refs + SemanticIndex)
// ---------------------------------------------------------------------------

export const ShippingRefs = Kit.refs('shipping', {
  capRate,
  mergeFlags,
  zoneMultiplier,
  higherRate,
  higherScore,
  expressFee,
  expressFeeFn,
  language: ShippingLanguage,
  totalRate: totalRateExpr,
  highPriority: highPriorityParcelExpr,
  meetsStandardFloor: meetsStandardFloorExpr,
  rateWithinCap: rateWithinCapInvariant,
})

export const ShippingDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.operation(ShippingRefs.capRate),
  Tooling.Definition.operation(ShippingRefs.mergeFlags),
  Tooling.Definition.operation(ShippingRefs.zoneMultiplier),
  Tooling.Definition.operation(ShippingRefs.higherRate),
  Tooling.Definition.operation(ShippingRefs.higherScore),
  Tooling.Definition.operation(ShippingRefs.expressFee),
  Tooling.Definition.fn(ShippingRefs.expressFeeFn),
  Tooling.Definition.language(ShippingRefs.language),
  Tooling.Definition.expr(ShippingRefs.totalRate),
  Tooling.Definition.expr(ShippingRefs.highPriority),
  Tooling.Definition.expr(ShippingRefs.meetsStandardFloor),
  Tooling.Definition.expr(ShippingRefs.rateWithinCap),
]
