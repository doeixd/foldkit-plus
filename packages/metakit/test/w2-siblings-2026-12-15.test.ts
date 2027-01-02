import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Path, Rec, Str } from '../src/index.js'
import * as Conformance from '../src/conformance.js'
import * as Domain from '../src/domain.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

type Open = Readonly<Record<string, unknown>>

describe('H1 (F reopened): ForeignRewriteEvidence cannot be forged via own symbols or prototype', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
  const $ = Path.from(Schema.Struct({ x: Small }))

  it('exposes no own symbol properties and rejects prototype-forged evidence', () => {
    const goodOp = Operation.define({
      id: 'w2.sib.good',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const badOp = Operation.define({
      id: 'w2.sib.bad',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' }, total: true },
    })
    const goodTable = Operation.implementations(
      'good',
      Operation.implement(goodOp, (a, b) => Math.min(100, a + b)),
    )
    const badTable = Operation.implementations(
      'bad',
      Operation.implement(badOp, () => 42),
    )

    const report = Conformance.checkOperation(goodOp, goodTable)
    expect(report.ok, report.failures.join('\n')).toBe(true)
    const genuine = report.evidence[0]!

    const syms = Object.getOwnPropertySymbols(genuine)
    expect(syms).toEqual([])

    const forged = Object.create(Object.getPrototypeOf(genuine)) as typeof genuine
    for (const sym of syms) {
      Object.defineProperty(forged, sym, {
        value: {
          descriptor: badOp.descriptor,
          implementation: badTable['w2.sib.bad@1']!,
          assurance: 'builtin',
          claimSnapshots: new Map<string, unknown>([
            ['identity', badOp.descriptor.claims.identity],
            ['total', true],
          ]),
          dependencies: new Map(),
        },
      })
    }

    const policy = Expr.RewritePolicy.verified([forged], { minAssurance: 'builtin' })
    expect(Expr.RewritePolicy.applies(policy, badOp.descriptor, 'identity', badTable)).toBe(false)
    expect(Expr.RewritePolicy.applies(policy, badOp.descriptor, 'total', badTable)).toBe(false)

    const call = badOp($.x, 0)
    const residualized = Expr.residualize(call, {}, { foreign: badTable, rewritePolicy: policy })
    expect(Node.$is('Call')(Path.nodeOf(residualized))).toBe(true)
    expect(Expr.evalResult(residualized, { x: 7 }, { foreign: badTable })).toEqual(
      Result.succeed(42),
    )

    // Genuine evidence still authorizes the operation it attested.
    const genuinePolicy = Expr.RewritePolicy.verified([genuine])
    expect(
      Expr.RewritePolicy.applies(genuinePolicy, goodOp.descriptor, 'identity', goodTable),
    ).toBe(true)
  })
})

describe('H2 (C siblings): explicit null is refused uniformly across non-null absence Schemas', () => {
  const nullOrIntPath = Path.from(Schema.Struct({ a: Schema.NullOr(Schema.Int) })).a
  const arrNullOrPath = Path.from(Schema.Struct({ a: Schema.Array(Schema.NullOr(Schema.Int)) })).a

  it('rejects symbolic calls for UndefinedOr, Undefined, Void, and Option parameters', () => {
    const undefOrInt = Fn.make({ a: Schema.UndefinedOr(Schema.Int) }, () => 1)
    expect(Result.isFailure(Fn.runChecked(undefOrInt, { a: null }))).toBe(true)
    expect(() => undefOrInt({ a: nullOrIntPath as unknown as number | undefined })).toThrow(
      Fn.UnstatedGuard,
    )

    const onlyUndef = Fn.make({ a: Schema.Undefined }, () => 1)
    expect(Result.isFailure(Fn.runChecked(onlyUndef, { a: null }))).toBe(true)
    expect(() => onlyUndef({ a: nullOrIntPath as unknown as undefined })).toThrow(Fn.UnstatedGuard)

    const voidFn = Fn.make({ a: Schema.Void }, () => 1)
    expect(Fn.runChecked(voidFn, { a: 1 })).toEqual(Result.succeed(1))
    expect(() => voidFn({ a: nullOrIntPath as unknown as void })).toThrow(Fn.UnstatedGuard)

    const optFn = Fn.make({ a: Schema.Option(Schema.Int) }, () => 1)
    expect(Result.isFailure(Fn.runChecked(optFn, { a: null }))).toBe(true)
    expect(() => optFn({ a: nullOrIntPath as unknown as Option.Option<number> })).toThrow(
      Fn.UnstatedGuard,
    )
  })

  it('gives a null result as the undefined its return Schema stores, and rejects symbolic calls for one, composed optional obligations, and array elements', () => {
    const retUndefOr = Fn.make({ a: Schema.NullOr(Schema.Int) }, ({ a }) => a).returns(
      Schema.UndefinedOr(Schema.Int) as unknown as Schema.Codec<number | null>,
    )
    expect(Fn.runChecked(retUndefOr, { a: null })).toEqual(Result.succeed(undefined))
    expect(() => retUndefOr({ a: nullOrIntPath })).toThrow(Fn.UnstatedGuard)

    const fNull = Fn.make({ x: Schema.NullOr(Schema.Int) }, ({ x }) => x)
    const gOpt = Fn.make({ a: Schema.optional(Schema.Int) }, () => 1)
    const comp = Fn.compose(
      fNull,
      gOpt as unknown as Fn.Fn<{ readonly a: Schema.Codec<number | null> }, number>,
    )
    expect(Result.isFailure(Fn.runChecked(comp, { x: null }))).toBe(true)
    const xPath = Path.from(Schema.Struct({ x: Schema.NullOr(Schema.Int) })).x
    expect(() => comp({ x: xPath })).toThrow(Fn.UnstatedGuard)

    const arrUndefOr = Fn.make({ a: Schema.Array(Schema.UndefinedOr(Schema.Int)) }, () => 1)
    expect(Result.isFailure(Fn.runChecked(arrUndefOr, { a: [null] }))).toBe(true)
    expect(() =>
      arrUndefOr({ a: arrNullOrPath as unknown as ReadonlyArray<number | undefined> }),
    ).toThrow(Fn.UnstatedGuard)
  })

  it('still accepts explicit-null Schemas (NullOr, NullishOr, optional(NullOr), Array(NullOr))', () => {
    const openNullable = Path.make<Open, number | null>(['a'])
    const nullishFn = Fn.make({ a: Schema.NullishOr(Schema.Int) }, () => 1)
    const nullishCall = nullishFn({ a: openNullable })
    expect(Expr.evalResult(nullishCall, { a: null })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(nullishCall, { a: 5 })).toEqual(Result.succeed(1))
    expect(Result.isFailure(Expr.evalResult(nullishCall, { a: 2.5 }))).toBe(true)

    const optNullOr = Fn.make({ a: Schema.optional(Schema.NullOr(Schema.Int)) }, () => 1)
    const optNullOrCall = optNullOr({ a: openNullable })
    expect(Expr.evalResult(optNullOrCall, {})).toEqual(Result.succeed(1))
    expect(Expr.evalResult(optNullOrCall, { a: null })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(optNullOrCall, { a: 5 })).toEqual(Result.succeed(1))
    expect(Result.isFailure(Expr.evalResult(optNullOrCall, { a: 2.5 }))).toBe(true)

    const arrOpen = Path.make<Open, ReadonlyArray<number | null>>(['a'])
    const arrNullOr = Fn.make({ a: Schema.Array(Schema.NullOr(Schema.Int)) }, () => 1)
    const arrCall = arrNullOr({ a: arrOpen })
    expect(Expr.evalResult(arrCall, { a: [null, 2] })).toEqual(Result.succeed(1))
    expect(Result.isFailure(Expr.evalResult(arrCall, { a: [2.5] }))).toBe(true)
  })
})

describe('H3 (D sibling): Schema.Struct({}) is not trusted as an object AST', () => {
  const Empty = Schema.Struct({})
  const OptStruct = Schema.Struct({ x: Schema.optionalKey(Schema.NullOr(Schema.Int)) })
  const shapeFn = Fn.make({ a: OptStruct }, () => 1)

  it('throws UnstatedGuard when an empty-Struct path is passed to a non-empty struct parameter', () => {
    const emptyPath = Path.from(Schema.Struct({ a: Empty })).a
    expect(Result.isFailure(Fn.runChecked(shapeFn, { a: 3 }))).toBe(true)
    expect(() => shapeFn({ a: emptyPath })).toThrow(/object type/)
  })

  it('still accepts a path whose Schema is a non-empty Struct', () => {
    const typedPath = Path.from(Schema.Struct({ a: OptStruct })).a
    const call = shapeFn({ a: typedPath })
    expect(Expr.evalResult(call, { a: {} })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(call, { a: { x: 2 } })).toEqual(Result.succeed(1))
  })
})

describe('H4 and H5 (E siblings): expandDerived preserves object non-finite and NUL refusals', () => {
  it('H4: keeps object-returning derived op unexpanded when body may hold non-finite numbers', () => {
    const Box = Schema.Struct({ x: Schema.Number })
    const echoBoxOp = Operation.derived({
      id: 'w2.sib.echoBox',
      version: 1,
      definition: Fn.make({ r: Box }, ({ r }) => r).returns(Box),
      args: p => [p.r],
    })
    const table = Operation.implementations('box', echoBoxOp.implementation)
    const expr = Expr.in({ row: Schema.Struct({ r: Box }) }, ({ row }) => echoBoxOp(row.r))
    const expanded = Operation.expandDerived(expr, [echoBoxOp])

    expect(Node.$is('Call')(Path.nodeOf(expanded))).toBe(true)
    for (const bad of [Infinity, -Infinity, Number.NaN]) {
      const ref = Expr.evalResult(expr, { row: { r: { x: bad } } }, { foreign: table })
      const exp = Expr.evalResult(expanded, { row: { r: { x: bad } } }, { foreign: table })
      expect(ref).toMatchObject({ failure: { reason: 'non-finite' } })
      expect(exp).toEqual(ref)
    }

    // A literal object result with only finite numbers IS guaranteed admitted and expands.
    const constBoxOp = Operation.derived({
      id: 'w2.sib.constFinBox',
      version: 1,
      definition: Fn.make({ x: Schema.Number }, () => ({ x: 7 })).returns(Box),
      args: p => [p.x],
    })
    const constExpr = Expr.in({ row: Schema.Struct({ x: Schema.Finite }) }, ({ row }) =>
      constBoxOp(row.x),
    )
    const constExpanded = Operation.expandDerived(constExpr, [constBoxOp])
    expect(Node.$is('Call')(Path.nodeOf(constExpanded))).toBe(false)
    expect(Expr.evalResult(constExpanded, { row: { x: 1 } })).toEqual(Result.succeed({ x: 7 }))

    // A literal object result holding Infinity stays unexpanded and refuses non-finite.
    const badLitBoxOp = Operation.derived({
      id: 'w2.sib.badLitBox',
      version: 1,
      definition: Fn.make({ x: Schema.Number }, () => ({ x: Infinity })).returns(Box),
      args: p => [p.x],
    })
    const badLitTable = Operation.implementations('badLitBox', badLitBoxOp.implementation)
    const badLitExpr = Expr.in({ row: Schema.Struct({ x: Schema.Finite }) }, ({ row }) =>
      badLitBoxOp(row.x),
    )
    const badLitExpanded = Operation.expandDerived(badLitExpr, [badLitBoxOp])
    expect(Node.$is('Call')(Path.nodeOf(badLitExpanded))).toBe(true)
    const badLitRef = Expr.evalResult(badLitExpr, { row: { x: 1 } }, { foreign: badLitTable })
    expect(badLitRef).toMatchObject({ failure: { reason: 'non-finite' } })
    expect(Expr.evalResult(badLitExpanded, { row: { x: 1 } }, { foreign: badLitTable })).toEqual(
      badLitRef,
    )
  })

  it('H5: keeps text and object derived ops unexpanded when body may hold a NUL character', () => {
    const echoStrOp = Operation.derived({
      id: 'w2.sib.echoStr',
      version: 1,
      definition: Fn.make({ s: Schema.String }, ({ s }) => s).returns(Schema.String),
      args: p => [p.s],
    })
    const strTable = Operation.implementations('str', echoStrOp.implementation)
    const strExpr = Expr.in({ row: Schema.Struct({ s: Schema.String }) }, ({ row }) =>
      echoStrOp(row.s),
    )
    const strExpanded = Operation.expandDerived(strExpr, [echoStrOp])
    expect(Node.$is('Call')(Path.nodeOf(strExpanded))).toBe(true)
    const strRef = Expr.evalResult(strExpr, { row: { s: 'a\u0000b' } }, { foreign: strTable })
    const strExp = Expr.evalResult(strExpanded, { row: { s: 'a\u0000b' } }, { foreign: strTable })
    expect(strRef).toMatchObject({ failure: { reason: 'unportable' } })
    expect(strExp).toEqual(strRef)

    const StrBox = Schema.Struct({ s: Schema.String })
    const echoStrBoxOp = Operation.derived({
      id: 'w2.sib.echoStrBox',
      version: 1,
      definition: Fn.make({ r: StrBox }, ({ r }) => r).returns(StrBox),
      args: p => [p.r],
    })
    const boxTable = Operation.implementations('strBox', echoStrBoxOp.implementation)
    const boxExpr = Expr.in({ row: Schema.Struct({ r: StrBox }) }, ({ row }) => echoStrBoxOp(row.r))
    const boxExpanded = Operation.expandDerived(boxExpr, [echoStrBoxOp])
    expect(Node.$is('Call')(Path.nodeOf(boxExpanded))).toBe(true)
    const boxRef = Expr.evalResult(
      boxExpr,
      { row: { r: { s: 'a\u0000b' } } },
      { foreign: boxTable },
    )
    const boxExp = Expr.evalResult(
      boxExpanded,
      { row: { r: { s: 'a\u0000b' } } },
      { foreign: boxTable },
    )
    expect(boxRef).toMatchObject({ failure: { reason: 'unportable' } })
    expect(boxExp).toEqual(boxRef)

    // Positive controls: Domain.Text path and core Str ops are guaranteed NUL-free and still expand.
    const textExpr = Expr.in({ row: Schema.Struct({ s: Domain.Text.schema }) }, ({ row }) =>
      echoStrOp(row.s),
    )
    const textExpanded = Operation.expandDerived(textExpr, [echoStrOp])
    expect(Node.$is('Call')(Path.nodeOf(textExpanded))).toBe(false)
    expect(Expr.evalResult(textExpanded, { row: { s: 'ok' } })).toEqual(Result.succeed('ok'))

    const lowerOp = Operation.derived({
      id: 'w2.sib.lower',
      version: 1,
      definition: Fn.make({ s: Schema.String }, ({ s }) => Str.lowerAscii(s)).returns(
        Schema.String,
      ),
      args: p => [p.s],
    })
    const lowerExpr = Expr.in({ row: Schema.Struct({ s: Schema.String }) }, ({ row }) =>
      lowerOp(row.s),
    )
    const lowerExpanded = Operation.expandDerived(lowerExpr, [lowerOp])
    expect(Node.$is('Call')(Path.nodeOf(lowerExpanded))).toBe(false)
    expect(Expr.evalResult(lowerExpanded, { row: { s: 'a\u0000b' } })).toMatchObject({
      failure: { reason: 'unportable' },
    })
    expect(Expr.evalResult(lowerExpanded, { row: { s: 'OK' } })).toEqual(Result.succeed('ok'))
  })
})

describe('L1 (B sibling): omitted parameter with decoding default in guarded Fn call', () => {
  it('decodes the default value when Schema.withDecodingDefaultKey is omitted', () => {
    const withDefaultKey = Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(42)))
    const fnDef = Fn.make({ a: withDefaultKey }, ({ a }) => a)
    expect(Fn.runChecked(fnDef, {})).toEqual(Result.succeed(42))
    expect(Expr.evalResult(fnDef({}), {})).toEqual(Result.succeed(42))
    expect(Expr.evalResult(fnDef({ a: 7 }), {})).toEqual(Result.succeed(7))
  })

  it('decodes the default value when Schema.optional + withDecodingDefault is omitted', () => {
    const withDefault = Schema.optional(Schema.Int).pipe(
      Schema.withDecodingDefault(Effect.succeed(42)),
    )
    const fnDef = Fn.make({ a: withDefault }, ({ a }) => a)
    expect(Fn.runChecked(fnDef, {})).toEqual(Result.succeed(42))
    expect(Expr.evalResult(fnDef({}), {})).toEqual(Result.succeed(42))
    expect(Expr.evalResult(fnDef({ a: 7 }), {})).toEqual(Result.succeed(7))
  })
})

describe('L2 (D sibling): tagged-union guard over Unknown rejects array with own _tag', () => {
  const Tagged = Schema.Union([
    Schema.TaggedStruct('A', { x: Schema.Int }),
    Schema.TaggedStruct('B', {}),
  ])
  const taggedFn = Fn.make({ a: Tagged }, () => 1)
  const unknownPath = Path.make<Open, typeof Tagged.Type>(['a'], Option.some(Schema.Unknown.ast))

  it('refuses arrays with or without an own _tag property', () => {
    const fakeArr = Object.assign([], { _tag: 'B' })
    expect(Result.isFailure(Fn.runChecked(taggedFn, { a: fakeArr }))).toBe(true)

    const call = taggedFn({ a: unknownPath })
    // An extra key can fail the path read before the guard sees the array.
    expect(Expr.evalResult(call, { a: [] })).toMatchObject({ failure: { at: Rec.getOp.id } })
    expect(Result.isFailure(Expr.evalResult(call, { a: fakeArr }))).toBe(true)
    expect(Expr.evalResult(call, { a: { _tag: 'B' } })).toEqual(Result.succeed(1))
    expect(Expr.evalResult(call, { a: { _tag: 'A', x: 5 } })).toEqual(Result.succeed(1))
  })
})
