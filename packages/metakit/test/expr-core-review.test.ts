/**
 * Regression tests for the 2026-12-06 independent core review of MetaKit's
 * expression core (`docs/design/metakit/probes/core-review-expr-2026-12-06.md`),
 * plus seeded agreement tests verifying that `Keyed` lists and declared sets
 * stay held and agree with reference list semantics across every list-returning
 * and element-reading operator.
 */
import { Equal, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  For,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Time,
  Transition,
} from '../src/index.js'
import { NothingStood } from '../src/placeBefore.js'
import * as Address from '../src/address.js'
import * as Build from '../src/build.js'
import { Text } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Operation from '../src/operation.js'
import { canonicalSetFrom } from '../src/nodeText.js'
import { includeOp } from '../src/ops/arrOps.js'
import { patchFold } from '../src/ops/folds.js'
import { holdPlanOf } from '../src/writeHoldsOf.js'

const UNSAFE = Number.MAX_SAFE_INTEGER + 1

const expectRefusal = (
  result: Result.Result<unknown, Node.Refusal>,
  reason: Node.Refusal['reason'],
) => {
  expect(Result.isFailure(result)).toBe(true)
  if (Result.isFailure(result)) {
    expect(result.failure.reason).toBe(reason)
  }
}

const expectNodeRefusal = (value: unknown, reason: Node.Refusal['reason']) => {
  expect(Node.isRefusal(value)).toBe(true)
  if (Node.isRefusal(value)) {
    expect(value.reason).toBe(reason)
  }
}

const makeRng = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------------------
// H1: Keyed (HeldList) through the held-value boundary in nodeText / Eq.*
// ---------------------------------------------------------------------------
describe('H1: Keyed (HeldList) equality, NUL, NaN and text normalization', () => {
  const Line = Schema.Struct({
    id: Schema.String,
    note: Schema.String,
    score: Schema.Number,
  })
  const Lines = Arr.keyed(Line, e => e.id)
  const KeyedEnv = Schema.Struct({ a: Lines, b: Lines })
  const $k = Path.from(KeyedEnv)

  it('compares Keyed equal to a matching plain array literal', () => {
    expect(Expr.evaluate(Eq.is($k.a, []), { a: Keyed.empty(Lines), b: Keyed.empty(Lines) })).toBe(
      true,
    )
    const rows = [{ id: '1', note: 'hi', score: 3 }]
    expect(
      Expr.evaluate(Eq.is($k.a, rows), { a: Keyed.make(Lines, rows), b: Keyed.empty(Lines) }),
    ).toBe(true)
    expect(
      Expr.evaluate(Eq.equals($k.a, rows), { a: Keyed.make(Lines, rows), b: Keyed.empty(Lines) }),
    ).toBe(true)
  })

  it('refuses NUL and NaN inside non-key fields of Keyed in Eq.is and Eq.equals', () => {
    const nulRows = [{ id: '1', note: 'a\u0000b', score: 1 }]
    const nulEnv = { a: Keyed.make(Lines, nulRows), b: Keyed.make(Lines, nulRows) }
    expectNodeRefusal(Node.refusedForEquality('eq.is', nulEnv.a), 'unportable')
    expectRefusal(Expr.evalResult(Eq.is($k.a, $k.b), nulEnv), 'unportable')
    expectRefusal(Expr.evalResult(Eq.equals($k.a, $k.b), nulEnv), 'unportable')

    const nanRows = [{ id: '1', note: 'ok', score: Number.NaN }]
    const nanEnv = { a: Keyed.make(Lines, nanRows), b: Keyed.make(Lines, nanRows) }
    expectNodeRefusal(Node.refusedForEquality('eq.equals', nanEnv.a), 'non-finite')
    expectRefusal(Expr.evalResult(Eq.is($k.a, $k.b), nanEnv), 'non-finite')
    expectRefusal(Expr.evalResult(Eq.equals($k.a, $k.b), nanEnv), 'non-finite')
  })

  it('normalizes lone surrogates inside Keyed rows in Eq.is and Eq.equals', () => {
    const sur1 = [{ id: '1', note: '\uD800', score: 1 }]
    const sur2 = [{ id: '1', note: '\uFFFD', score: 1 }]
    const env = { a: Keyed.make(Lines, sur1), b: Keyed.make(Lines, sur2) }
    expect(Expr.evaluate(Eq.is($k.a, $k.b), env)).toBe(true)
    expect(Expr.evaluate(Eq.equals($k.a, $k.b), env)).toBe(true)
  })

  it('normalizes HeldList rows when text identity is read directly', () => {
    const held = Keyed.make(Lines, [{ id: '1', note: '\uD800', score: 1 }])
    expect(Node.textIdentity(held)).toStrictEqual([{ id: '1', note: '\uFFFD', score: 1 }])
  })
})

// ---------------------------------------------------------------------------
// H2: a prefixed read of a declared set reads its list, and Node.prefix unwraps Option.some for Opaque
// ---------------------------------------------------------------------------
describe('H2: a prefixed read of a declared set, and Option for Opaque', () => {
  const TagSet = Sets.of(Schema.String)
  const InnerWithSet = Schema.Struct({ n: Schema.Int, tags: TagSet })
  const SetEnv = Schema.Struct({ inner: InnerWithSet })
  const $s = Path.from(SetEnv)

  it('preserves Sets.of reading through Expr.lift and nested Expr.rulesOf', () => {
    const $inner = Path.from(InnerWithSet)
    const lifted = Expr.lift($s.inner, Sets.has($inner.tags, 'a'))
    const env = { inner: { n: 1, tags: new Set(['b', 'a']) } }
    expect(Expr.evaluate(lifted, env)).toBe(true)

    const RefinedInner = InnerWithSet.pipe(Expr.refine(r => Sets.has(r.tags, 'a')))
    const OuterRefined = Schema.Struct({ inner: RefinedInner })
    const rules = Expr.rulesOf(OuterRefined)
    expect(rules).toHaveLength(1)
    expect(Expr.holds(rules[0]!.expr, env)).toBe(true)
  })

  it('unwraps Option.some when lifting an Opaque term along an Option segment', () => {
    const SubS = Schema.Struct({ x: Schema.Int })
    const WrapOptS = Schema.Struct({ sub: Schema.Option(SubS) })
    const $wo = Path.from(WrapOptS)
    const opSub = Expr.opaque({ name: 'readX', reads: [Path.from(SubS).x] }, env => env.x + 1)
    const subPath = Path.make<typeof WrapOptS.Type, typeof SubS.Type>(['sub'], Path.astOf($wo.sub))
    const lifted = Expr.lift(subPath, opSub)
    expect(Expr.evaluate(lifted, { sub: Option.some({ x: 10 }) })).toBe(11)
    expect(Expr.evaluate(lifted, { sub: Option.none() })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// H3: Sets.of, Option, and Arr.keyed survive Rec.get, Arr.at, Arr.find, folds
// ---------------------------------------------------------------------------
describe('H3: held-value hooks survive Rec.get, Arr.at, Arr.find, Option(Array) and derived lists', () => {
  const TagSet = Sets.of(Schema.String)
  const InnerWithSet = Schema.Struct({ n: Schema.Int, tags: TagSet })
  const Env = Schema.Struct({
    inner: InnerWithSet,
    arrSets: Schema.Array(TagSet),
    arrOpts: Schema.Array(Schema.Option(Schema.Int)),
    optList: Schema.Option(Schema.Array(InnerWithSet)),
    rows: Schema.Array(InnerWithSet),
  })
  const $ = Path.from(Env)
  const base: typeof Env.Type = {
    inner: { n: 1, tags: new Set(['b', 'a']) },
    arrSets: [new Set(['b', 'a'])],
    arrOpts: [Option.some(5), Option.none()],
    optList: Option.some([{ n: 1, tags: new Set(['b', 'a']) }]),
    rows: [{ n: 1, tags: new Set(['a', 'b']) }],
  }

  it('reads declared sets canonically through Rec.get, Arr.at, and Arr.find', () => {
    expect(
      Expr.evaluate(
        Rec.get($.inner, r => r.tags),
        base,
      ),
    ).toEqual(['a', 'b'])
    expect(
      Expr.evaluate(
        Sets.has(
          Rec.get($.inner, r => r.tags),
          'a',
        ),
        base,
      ),
    ).toBe(true)
    expect(
      Expr.evaluate(
        Sets.has(
          Rec.get(Rec.with($.inner, { n: 99 }), r => r.tags),
          'a',
        ),
        base,
      ),
    ).toBe(true)
    expect(Expr.evaluate(Arr.at($.arrSets, 0), base)).toEqual(['a', 'b'])
    expect(
      Expr.evaluate(
        Arr.find($.arrSets, () => true),
        base,
      ),
    ).toEqual(['a', 'b'])
  })

  it('unwraps Option elements in Arr.find to match Arr.at', () => {
    expect(
      Expr.evaluate(
        Arr.find($.arrOpts, () => true),
        base,
      ),
    ).toBe(5)
    expect(
      Expr.evaluate(
        Arr.find($.arrOpts, e => Opt.isNone(e)),
        base,
      ),
    ).toBeNull()
  })

  it('reads a declared set as a list over Option(Array) and Arr.keep', () => {
    const overOpt = Arr.any($.optList, each => {
      expect(Option.isSome(Path.astOf(each.tags))).toBe(true)
      return Sets.has(each.tags, 'a')
    })
    expect(Expr.evaluate(overOpt, base)).toBe(true)
    const overKeep = Arr.any(
      Arr.keep($.rows, e => Ord.gt(e.n, 0)),
      each => {
        expect(Option.isSome(Path.astOf(each.tags))).toBe(true)
        return Sets.has(each.tags, 'a')
      },
    )
    expect(Expr.evaluate(overKeep, base)).toBe(true)
  })

  it('preserves Arr.keyed declaration across Arr.keep for Arr.byKey', () => {
    const Line = Schema.Struct({ id: Schema.String, score: Schema.Int })
    const Lines = Arr.keyed(Line, e => e.id)
    const KEnv = Schema.Struct({ a: Lines })
    const $k = Path.from(KEnv)
    const kept = Arr.keep($k.a, e => Ord.gt(e.score, 0))
    const found = Arr.byKey(kept, 'b')
    const data = Keyed.make(Lines, [
      { id: 'a', score: 0 },
      { id: 'b', score: 20 },
    ])
    expect(Expr.evaluate(found, { a: data })).toEqual({ id: 'b', score: 20 })
    expect(Expr.evaluate(Arr.byKey(kept, 'a'), { a: data })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// H9: Unified Set canonicalization and the writer's plan of a nested set
// ---------------------------------------------------------------------------
describe("H9: Set canonicalization (surrogates, structs) and the writer's plan of a nested set", () => {
  const TagSet = Sets.of(Schema.String)
  const StructItem = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const StructSet = Sets.of(StructItem)
  const InnerSetStruct = Schema.Struct({ tags: TagSet })
  const Env = Schema.Struct({
    tags: TagSet,
    s1: StructSet,
    s2: StructSet,
    optInner: Schema.Option(InnerSetStruct),
    rows: Schema.Array(InnerSetStruct),
    box: Schema.Struct({ opt: Schema.Option(InnerSetStruct) }),
  })
  const $ = Path.from(Env)

  it('normalizes and deduplicates lone surrogates to match Sets.union', () => {
    const env = {
      tags: new Set(['\uD800', '\uE000']),
      s1: new Set<typeof StructItem.Type>(),
      s2: new Set<typeof StructItem.Type>(),
      optInner: Option.none<typeof InnerSetStruct.Type>(),
      rows: [],
      box: { opt: Option.none<typeof InnerSetStruct.Type>() },
    }
    expect(Expr.evaluate($.tags, env)).toEqual(['\uE000', '\uFFFD'])
    expect(Expr.evaluate(Eq.is($.tags, Sets.union($.tags, [])), env)).toBe(true)

    const dupEnv = { ...env, tags: new Set(['\uD800', '\uFFFD']) }
    expect(canonicalSetFrom(dupEnv.tags)).toEqual(['\uFFFD'])
    expect(Expr.evaluate($.tags, dupEnv)).toEqual(['\uFFFD'])
    expect(Expr.evaluate(Sets.count($.tags), dupEnv)).toBe(1)
    expect(Expr.evaluate(Sets.union($.tags, []), dupEnv)).toEqual(['\uFFFD'])
  })

  it('orders Sets.of(Struct) canonically independent of JS Set insertion order', () => {
    const env = {
      tags: new Set<string>(),
      s1: new Set([
        { a: 1, b: 1 },
        { a: 2, b: 2 },
      ]),
      s2: new Set([
        { a: 2, b: 2 },
        { a: 1, b: 1 },
      ]),
      optInner: Option.none<typeof InnerSetStruct.Type>(),
      rows: [],
      box: { opt: Option.none<typeof InnerSetStruct.Type>() },
    }
    expect(Expr.evaluate(Eq.is($.s1, $.s2), env)).toBe(true)
    expect(Expr.evaluate($.s1, env)).toEqual([
      { a: 1, b: 1 },
      { a: 2, b: 2 },
    ])
  })

  it('preserves distinct schema values when a set element is a class instance', () => {
    const $dates = Path.from(Schema.Struct({ dates: Sets.of(Schema.Date) }))
    const dates = new Set([new Date(1), new Date(2)])
    expect(Expr.evaluate($dates.dates, { dates })).toEqual([new Date(1), new Date(2)])
  })

  it('holds declared sets under Option(StructWithSet), nested Option, and Array(StructWithSet)', () => {
    const optHold = holdPlanOf(Env.ast, ['optInner'])
    expect(Option.isSome(optHold)).toBe(true)
    if (Option.isSome(optHold)) {
      const held = optHold.value.hold({ tags: ['b', 'a', 'b'] }, NothingStood)
      expect(
        Option.isOption(held) &&
          Option.isSome(held) &&
          typeof held.value === 'object' &&
          held.value !== null &&
          'tags' in held.value &&
          held.value.tags instanceof Set,
      ).toBe(true)
    }

    const nestedHold = holdPlanOf(Env.ast, ['box'])
    expect(Option.isSome(nestedHold)).toBe(true)
    if (Option.isSome(nestedHold)) {
      const held = nestedHold.value.hold({ opt: Option.some({ tags: ['b', 'a'] }) }, NothingStood)
      expect(
        typeof held === 'object' &&
          held !== null &&
          'opt' in held &&
          Option.isOption(held.opt) &&
          Option.isSome(held.opt) &&
          typeof held.opt.value === 'object' &&
          held.opt.value !== null &&
          'tags' in held.opt.value &&
          held.opt.value.tags instanceof Set,
      ).toBe(true)
    }

    const arrHold = holdPlanOf(Env.ast, ['rows'])
    expect(Option.isSome(arrHold)).toBe(true)
    if (Option.isSome(arrHold)) {
      const held = arrHold.value.hold([{ tags: ['b', 'a'] }], NothingStood)
      expect(
        Array.isArray(held) &&
          typeof held[0] === 'object' &&
          held[0] !== null &&
          'tags' in held[0] &&
          held[0].tags instanceof Set,
      ).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// H4: ops/reads.ts read footprints of folds over conditional or derived lists
// ---------------------------------------------------------------------------
describe('H4: Expr.reads on folds over conditional and derived lists', () => {
  const Env = Schema.Struct({
    flag: Schema.Boolean,
    limit: Schema.Int,
    xs: Schema.Array(Schema.Struct({ a: Schema.Int, b: Schema.Int })),
    ys: Schema.Array(Schema.Struct({ a: Schema.Int, b: Schema.Int })),
  })
  const $ = Path.from(Env)

  it('emits condition reads at top level and attaches element reads only to list bases', () => {
    const condFold = Arr.any(Expr.when($.flag, { then: $.xs, else: $.ys }), e => Ord.gt(e.b, 0))
    const condReads = Option.getOrThrow(Expr.reads(condFold)).map(Path.format)
    expect(condReads).toContain('flag')
    expect(condReads).toContain('xs.*.b')
    expect(condReads).toContain('ys.*.b')
    expect(condReads).not.toContain('flag.*.b')
  })

  it('preserves Path.meets overlap for folds over Arr.keep', () => {
    const nestedFold = Arr.any(
      Arr.keep($.xs, x => Ord.gt(x.a, $.limit)),
      e => Ord.gt(e.b, 0),
    )
    const reads = Option.getOrThrow(Expr.reads(nestedFold))
    const formatted = reads.map(Path.format)
    expect(formatted).toContain('xs.*.a')
    expect(formatted).toContain('limit')
    expect(formatted).toContain('xs.*.b')
    expect(formatted).not.toContain('limit.*.b')
    expect(formatted).not.toContain('xs.*.a.*.b')
    expect(reads.some(r => Path.meets(r, ['xs', '*', 'b']))).toBe(true)
    expect(reads.some(r => Path.meets(r, ['limit']))).toBe(true)
  })

  it('keeps whole input dependencies when a foreign operation produces the list', () => {
    const chooseRows = Operation.define({
      id: 'review.chooseRows',
      version: 1,
      args: [Schema.Int],
      returns: Env.fields.xs,
    })
    const expr = Arr.any(chooseRows($.limit), each => Ord.gt(each.b, 0))
    expect(Option.getOrThrow(Expr.reads(expr))).toEqual([['limit']])
  })
})

// ---------------------------------------------------------------------------
// H5, H12, H13, M1, M4, M5, M6, M7, M10, L1, L3, L5: Core operator semantics
// ---------------------------------------------------------------------------
describe('H5: refusal-before-null across time.*, set.*, arr.has, arr.include/exclude, arr.move', () => {
  const Env = Schema.Struct({
    n1: Schema.NullOr(Schema.Number),
    n2: Schema.NullOr(Schema.Number),
    s1: Schema.NullOr(Schema.String),
    s2: Schema.NullOr(Schema.String),
    arrN1: Schema.NullOr(Schema.Array(Schema.Number)),
    arrN2: Schema.NullOr(Schema.Array(Schema.Number)),
    arrS1: Schema.NullOr(Schema.Array(Schema.String)),
    arrS2: Schema.NullOr(Schema.Array(Schema.String)),
  })
  const $ = Path.from(Env)
  const base: typeof Env.Type = {
    n1: null,
    n2: null,
    s1: null,
    s2: null,
    arrN1: null,
    arrN2: null,
    arrS1: null,
    arrS2: null,
  }

  it('refuses non-finite before null in all time.* operators', () => {
    const cases: ReadonlyArray<readonly [Expr.Expr<typeof Env.Type, unknown>, typeof Env.Type]> = [
      [Time.addDays($.n1, $.n2), { ...base, n1: null, n2: Number.NaN }],
      [Time.addDays($.n1, $.n2), { ...base, n1: Number.NaN, n2: null }],
      [Time.addDays($.n1, $.n2), { ...base, n1: null, n2: Number.POSITIVE_INFINITY }],
      [Time.addMonths($.n1, $.n2), { ...base, n1: null, n2: Number.NaN }],
      [Time.addMonths($.n1, $.n2), { ...base, n1: Number.NaN, n2: null }],
      [Time.daysBetween($.n1, $.n2), { ...base, n1: null, n2: Number.NaN }],
      [Time.daysBetween($.n1, $.n2), { ...base, n1: Number.NaN, n2: null }],
      [Time.overlaps($.n1, 1, 2, $.n2), { ...base, n1: null, n2: Number.NaN }],
      [Time.overlaps($.n1, $.n2, 2, 3), { ...base, n1: Number.NaN, n2: null }],
    ]
    for (const [expr, env] of cases) {
      expectRefusal(Expr.evalResult(expr, env), 'non-finite')
    }
  })

  it('refuses unsafe integers with unsafe-integer (not ill-typed) in all time.* operators', () => {
    const cases: ReadonlyArray<readonly [Expr.Expr<typeof Env.Type, unknown>, typeof Env.Type]> = [
      [Time.addDays($.n1, 0), { ...base, n1: UNSAFE }],
      [Time.addDays(0, $.n1), { ...base, n1: UNSAFE }],
      [Time.addMonths(0, $.n1), { ...base, n1: UNSAFE }],
      [Time.addMonths($.n1, 0), { ...base, n1: UNSAFE }],
      [Time.daysBetween($.n1, 0), { ...base, n1: UNSAFE }],
      [Time.startOfMonth($.n1), { ...base, n1: UNSAFE }],
      [Time.overlaps($.n1, 0, 0, 1), { ...base, n1: UNSAFE }],
    ]
    for (const [expr, env] of cases) {
      expectRefusal(Expr.evalResult(expr, env), 'unsafe-integer')
    }
  })

  it('refuses non-finite and NUL before null in set.*, arr.has, arr.include/exclude, arr.move', () => {
    expectRefusal(
      Expr.evalResult(Sets.union($.arrN1, $.arrN2), { ...base, arrN1: null, arrN2: [Number.NaN] }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.union($.arrN1, $.arrN2), {
        ...base,
        arrN1: null,
        arrN2: [Number.POSITIVE_INFINITY],
      }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.intersect($.arrN1, $.arrN2), {
        ...base,
        arrN1: null,
        arrN2: [Number.NaN],
      }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.difference($.arrN1, $.arrN2), {
        ...base,
        arrN1: null,
        arrN2: [Number.NaN],
      }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Arr.has($.arrN1, $.n1), { ...base, arrN1: null, n1: Number.NaN }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Arr.has($.arrN1, $.n1), { ...base, arrN1: [Number.NaN], n1: null }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.include($.arrN1, $.n1), { ...base, arrN1: null, n1: Number.NaN }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.include($.arrS1, $.s1), { ...base, arrS1: null, s1: 'a\u0000' }),
      'unportable',
    )
    expectRefusal(
      Expr.evalResult(Sets.include($.arrN1, $.n1), { ...base, arrN1: [Number.NaN], n1: null }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.include($.arrS1, $.s1), { ...base, arrS1: ['a\u0000'], s1: null }),
      'unportable',
    )
    expectRefusal(
      Expr.evalResult(Sets.exclude($.arrN1, $.n1), { ...base, arrN1: null, n1: Number.NaN }),
      'non-finite',
    )
    expectRefusal(
      Expr.evalResult(Sets.exclude($.arrS1, $.s1), { ...base, arrS1: null, s1: 'a\u0000' }),
      'unportable',
    )
    expectRefusal(
      Expr.evalResult(Sets.exclude($.arrN1, $.n1), { ...base, arrN1: [Number.NaN], n1: null }),
      'non-finite',
    )

    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: null }),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: Number.NaN }),
            Node.Lit({ value: 0 }),
          ],
        }),
        {},
      ),
      'non-finite',
    )
    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: null }),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: 'a\u0000' }),
            Node.Lit({ value: 0 }),
          ],
        }),
        {},
      ),
      'unportable',
    )
  })
})

describe('H6 & M8 (Path.get): Option path reads and writes', () => {
  const InnerOpt = Schema.Struct({
    inner: Schema.Option(Schema.Int),
    plain: Schema.Int,
  })
  const OuterOpt = Schema.Struct({
    outer: Schema.Option(InnerOpt),
    nullable: Schema.NullOr(InnerOpt),
  })
  const $o = Path.from(OuterOpt)

  it('H6: throws when Path.set writes an Option leaf inside an ancestor Option', () => {
    expect(() =>
      Path.set(
        $o.outer.inner,
        { outer: Option.some({ inner: Option.none(), plain: 1 }), nullable: null },
        5,
      ),
    ).toThrow(/inside the Option at "outer"/)
  })

  it('M8: Path.get agrees when traversing Option.none() vs null on logical paths', () => {
    const env = { outer: Option.none<typeof InnerOpt.Type>(), nullable: null }
    expect(Path.get($o.outer.plain, env)).toEqual(Path.get($o.nullable.plain, env))
    expect(Path.get($o.nullable.plain, env)).toEqual(Option.some(null))
  })
})

describe('H7 & M8 (Rec): optionalKey preservation and derived record expressions', () => {
  const WithOptKey = Schema.Struct({
    a: Schema.Int,
    b: Schema.optionalKey(Schema.Int),
  })
  const Env = Schema.Struct({
    row: WithOptKey,
    other: Schema.Struct({ c: Schema.Int }),
    rows: Schema.Array(WithOptKey),
    flag: Schema.Boolean,
  })
  const $r = Path.from(Env)
  const base: typeof Env.Type = {
    row: { a: 1 },
    other: { c: 10 },
    rows: [{ a: 1 }],
    flag: true,
  }

  it('H7: Rec.with, Rec.pick, and Rec.merge give null for an absent optionalKey field and keep a present one', () => {
    const w = Expr.evaluate(Rec.with($r.row, { a: 2 }), base)
    expect(w).toEqual({ a: 2, b: null })
    // A write leaves the key out again.
    expect(Path.set($r.row, base, w).row).toStrictEqual({ a: 2 })

    const p = Expr.evaluate(
      Rec.pick($r.row, r => [r.a, r.b]),
      base,
    )
    expect(p).toEqual({ a: 1, b: null })

    const m = Expr.evaluate(Rec.merge($r.row, $r.other), base)
    expect(m).toEqual({ a: 1, b: null, c: 10 })

    // Present optionalKey stays present
    const present = { ...base, row: { a: 1, b: 7 } }
    expect(Expr.evaluate(Rec.with($r.row, { a: 2 }), present)).toEqual({ a: 2, b: 7 })
    expect(
      Expr.evaluate(
        Rec.pick($r.row, r => [r.a, r.b]),
        present,
      ),
    ).toEqual({ a: 1, b: 7 })
  })

  it('M8: Rec.with works on Arr.at and Expr.when record expressions', () => {
    const firstRow = Arr.at($r.rows, 0)
    const missingRow = Arr.at($r.rows, 5)
    expect(Expr.evaluate(Rec.with(firstRow, { a: 9 }), base)).toEqual({ a: 9, b: null })
    expect(Expr.evaluate(Rec.with(missingRow, { a: 9 }), base)).toBeNull()
    expect(
      Expr.evaluate(Rec.with(Expr.when($r.flag, { then: $r.row, else: { a: 0 } }), { a: 4 }), base),
    ).toEqual({ a: 4, b: null })
  })
})

describe('H10, M2 & L2: Key admission, Key.by, __proto__ segments, Address -0', () => {
  it('H10: Key.decodeSegments round-trips structs with a "__proto__" field', () => {
    const ProtoOnly = Schema.Struct({ ['__proto__']: Text.wellFormed })
    const protoVal = { ['__proto__']: 'hello' }
    const segs = Key.encodeSegments(ProtoOnly)(protoVal)
    expect(segs).toEqual(['hello'])
    const decoded = Key.decodeSegments(ProtoOnly)(segs)
    expect(Result.isSuccess(decoded)).toBe(true)
    if (Result.isSuccess(decoded)) {
      expect(Object.hasOwn(decoded.success, '__proto__')).toBe(true)
      expect(decoded.success['__proto__']).toBe('hello')
    }
  })

  it('M2: Key.admit accepts nested same-kind unions and Suspend inside unions', () => {
    const NestedLitUnion = Schema.Union([Schema.Literals(['a', 'b']), Schema.Literals(['c', 'd'])])
    const SuspendedUnion = Schema.Union([
      Schema.suspend(() => Text.wellFormed),
      Schema.Literal('x'),
    ])
    expect(Result.isSuccess(Key.admit(NestedLitUnion))).toBe(true)
    expect(Result.isSuccess(Key.admit(SuspendedUnion))).toBe(true)

    const MixedNested = Schema.Union([Schema.Literals(['a', 'b']), Schema.Literals([1, 2])])
    expect(Result.isFailure(Key.admit(MixedNested))).toBe(true)
  })

  it('M2: Key.by rejects duplicate fields and refuses NUL/NaN with unportable/non-finite', () => {
    const CompRow = Schema.Struct({ a: Text.wellFormed, b: Schema.Int, val: Schema.Int })
    expect(() =>
      Arr.keyed(
        CompRow,
        Key.by(e => [e.a, e.a] as const),
      ),
    ).toThrow(/duplicate/i)
    expect(() =>
      Arr.keyed(
        CompRow,
        Key.by(e => ({ k1: e.a, k2: e.a })),
      ),
    ).toThrow(/duplicate/i)

    const TupleKeyed = Arr.keyed(
      CompRow,
      Key.by(e => [e.a, e.b] as const),
    )
    const tk = Keyed.empty(TupleKeyed)
    expectNodeRefusal(tk.append({ a: 'bad\u0000', b: 1, val: 0 }), 'unportable')
    expectNodeRefusal(tk.append({ a: 'ok', b: Number.NaN, val: 0 }), 'non-finite')
  })

  it('L2: Address.make normalizes -0 in stored keys', () => {
    const IntAddr = Address.define('items', Schema.Int)
    const addr = Address.make(IntAddr, -0)
    expect(Object.is(addr.keys[0], 0)).toBe(true)
  })
})

describe('H11: For.* over nullable tuples agrees with Arr.*', () => {
  const TupleEnv = Schema.Struct({
    t: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.Int])),
  })
  const $t = Path.from(TupleEnv)

  it('returns null when the tuple is null across any, every, count, sum, first', () => {
    const env = { t: null }
    expect(
      Expr.evaluate(
        For.any($t.t, ({ each }) => Opt.isNone(each)),
        env,
      ),
    ).toBeNull()
    expect(
      Expr.evaluate(
        For.every($t.t, ({ each }) => Opt.isSome(each)),
        env,
      ),
    ).toBeNull()
    expect(
      Expr.evaluate(
        For.count($t.t, ({ each }) => Eq.is(each, 1)),
        env,
      ),
    ).toBeNull()
    expect(
      Expr.evaluate(
        For.sum($t.t, ({ each }) => each),
        env,
      ),
    ).toBeNull()
    expect(
      Expr.evaluate(
        For.first($t.t, ({ each }) => each),
        env,
      ),
    ).toBeNull()

    const present = { t: [1, 2] as const }
    expect(
      Expr.evaluate(
        For.any($t.t, ({ each }) => Eq.is(each, 2)),
        present,
      ),
    ).toBe(true)
    expect(
      Expr.evaluate(
        For.count($t.t, ({ each }) => Ord.gt(each, 0)),
        present,
      ),
    ).toBe(2)
    expect(
      Expr.evaluate(
        For.sum($t.t, ({ each }) => each),
        present,
      ),
    ).toBe(3)
  })

  it('preserves Data.TaggedEnum prototype and Equal.equals on 1-element For expansion', () => {
    const single = For.sum(For.range(1, 1), ({ each }) => Expr.lit(each))
    const lit = Expr.lit(1)
    const singleNode = Path.nodeOf(single)
    const litNode = Path.nodeOf(lit)
    expect(Object.getPrototypeOf(singleNode)).toBe(Object.getPrototypeOf(litNode))
    expect(Equal.equals(singleNode, litNode)).toBe(true)
  })
})

describe('H12: Num.toInt/toDecimal/round(0) and Num.abs symmetry', () => {
  const Env = Schema.Struct({ n: Schema.Number })
  const $ = Path.from(Env)

  it('H12: enforces refusals at scale 0 / diff 0 and keeps Num.abs symmetric on ±Inf, ±2^53, -0', () => {
    expectRefusal(
      Expr.evalResult(Num.toInt($.n, { scale: 0, rounding: 'floor' }), { n: 1.5 }),
      'ill-typed',
    )
    expectRefusal(
      Expr.evalResult(Num.toInt($.n, { scale: 0, rounding: 'floor' }), { n: Number.NaN }),
      'non-finite',
    )
    expectRefusal(Expr.evalResult(Num.toDecimal($.n, 0), { n: Number.NaN }), 'non-finite')
    expectRefusal(
      Expr.evalResult(Num.round($.n, { fromScale: 2, toScale: 2, rounding: 'floor' }), {
        n: Number.NaN,
      }),
      'non-finite',
    )

    expectRefusal(Expr.evalResult(Num.abs($.n), { n: Number.POSITIVE_INFINITY }), 'non-finite')
    expectRefusal(Expr.evalResult(Num.abs($.n), { n: Number.NEGATIVE_INFINITY }), 'non-finite')
    expectRefusal(Expr.evalResult(Num.abs($.n), { n: UNSAFE }), 'unsafe-integer')
    expectRefusal(Expr.evalResult(Num.abs($.n), { n: -UNSAFE }), 'unsafe-integer')
    expect(Object.is(Expr.evaluate(Num.abs(Expr.lit(-0)), {}), 0)).toBe(true)
  })
})

describe('H13, M1, M3, M4, M5, M6, M7, M9, M10, L3, L5', () => {
  it('H13: Build.call accepts rec.make and arr.append record forms and rejects mismatched lengths', () => {
    const made = Build.call(Rec.makeOp, [['a'], 1])
    expect(Expr.evaluate(made, {})).toEqual({ a: 1 })
    expect(() => Build.call(Rec.makeOp, [['a']])).toThrow(/rec\.make/)

    const appended = Build.call(Arr.appendOp, [[], ['a'], 1])
    expect(Expr.evaluate(appended, {})).toEqual([{ a: 1 }])
    expect(() => Build.call(Arr.appendOp, [[]])).toThrow(/arr\.append/)
    expectRefusal(Expr.evalResult(Build.call(Arr.appendOp, [[], [null], 1]), {}), 'ill-typed')
  })

  it('M1: Bool.and(false, nonBool) and Bool.or(true, nonBool) refuse ill-typed', () => {
    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Bool.andOp,
          args: [Node.Lit({ value: false }), Node.Lit({ value: 42 })],
        }),
        {},
      ),
      'ill-typed',
    )
    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Bool.orOp,
          args: [Node.Lit({ value: true }), Node.Lit({ value: 42 })],
        }),
        {},
      ),
      'ill-typed',
    )
  })

  it('M3: Expr.matchOrElse rejects colliding lone-surrogate case labels', () => {
    const $ = Path.from(Schema.Struct({ s: Schema.String }))
    expect(() => Expr.matchOrElse($.s, { '\uD800': 1, '\uFFFD': 2 }, 0)).toThrow(/given twice/)
  })

  it('M4: Expr.lit refuses sparse arrays with holes', () => {
    const sparse: Array<number> = []
    sparse.length = 2
    sparse[1] = 5
    expect(() => Expr.lit(sparse)).toThrow(/literal must be/)
  })

  it('M5: normalizes -0 and lone surrogates in Lit, Arr.at, Arr.find, Arr.min/max, Sets.include, applyForeign', () => {
    expect(Object.is(Expr.evaluate(Expr.lit(-0), {}), 0)).toBe(true)
    const $ = Path.from(
      Schema.Struct({ arrN: Schema.Array(Schema.Number), arrS: Schema.Array(Schema.String) }),
    )
    expect(Object.is(Expr.evaluate(Arr.at($.arrN, 0), { arrN: [-0], arrS: [] }), 0)).toBe(true)
    expect(
      Object.is(
        Expr.evaluate(
          Arr.find($.arrN, () => true),
          { arrN: [-0], arrS: [] },
        ),
        0,
      ),
    ).toBe(true)
    expect(
      Object.is(
        Expr.evaluate(
          Arr.min([1], () => Expr.lit(-0)),
          {},
        ),
        0,
      ),
    ).toBe(true)
    expect(
      Object.is(
        Expr.evaluate(
          Arr.max([1], () => Expr.lit(-0)),
          {},
        ),
        0,
      ),
    ).toBe(true)

    const incNum = Expr.evaluate(Sets.include($.arrN, 2), { arrN: [-0, 1], arrS: [] })
    expect(Object.is(incNum[0], 0)).toBe(true)
    expect(incNum).toEqual([0, 1, 2])

    const incSur = Expr.evaluate(Sets.include($.arrS, 'a'), { arrN: [], arrS: ['\uD800'] })
    expect(incSur).toEqual(['a', '\uFFFD'])
    // A Schema read already normalized the list. Exercise the operator on held values too.
    expect(Node.apply(includeOp, [[-0, 1], 0])).toEqual([0, 1])
    expect(Node.apply(includeOp, [['\uD800'], 'a'])).toEqual(['a', '\uFFFD'])

    const fOp = Operation.define({
      id: 'review.negzero',
      version: 1,
      args: [Schema.Number],
      returns: Schema.Number,
    })
    const fOut = Expr.evaluate(
      fOp(0),
      {},
      {
        foreign: Operation.implementations(
          'expr-core-review',
          Operation.implement(fOp, () => -0),
        ),
      },
    )
    expect(Object.is(fOut, 0)).toBe(true)
  })

  it('M6: arr.at/arr.with screen only index; arr.move refuses unsafe toIndex and structured NUL on empty list', () => {
    const atBadList = Build.evalNode(
      Node.Call({ op: Arr.atOp, args: [Node.Lit({ value: 1.5 }), Node.Lit({ value: 0 })] }),
      {},
    )
    expectNodeRefusal(atBadList, 'ill-typed')
    if (Node.isRefusal(atBadList)) expect(atBadList.detail).toContain('array')

    const atNanList = Build.evalNode(
      Node.Call({
        op: Arr.atOp,
        args: [Node.Lit({ value: Number.NaN }), Node.Lit({ value: null })],
      }),
      {},
    )
    expect(atNanList).toBeNull()

    const withNanList = Build.evalNode(
      Node.Call({
        op: Arr.withOp,
        args: [Node.Lit({ value: Number.NaN }), Node.Lit({ value: null }), Node.Lit({ value: 1 })],
      }),
      {},
    )
    expect(withNanList).toBeNull()

    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: [{ id: 'a' }] }),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: 'a' }),
            Node.Lit({ value: UNSAFE }),
          ],
        }),
        {},
      ),
      'unsafe-integer',
    )

    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: null }),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: 'a' }),
            Node.Lit({ value: UNSAFE }),
          ],
        }),
        {},
      ),
      'unsafe-integer',
    )

    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: [] }),
            Node.Lit({ value: { tuple: ['a', 'b'] } }),
            Node.Lit({ value: ['x\u0000', 1] }),
            Node.Lit({ value: 0 }),
          ],
        }),
        {},
      ),
      'unportable',
    )
  })

  it('M7: applyForeign propagates argument refusal before reporting unsupported', () => {
    const fOp = Operation.define({
      id: 'review.missing',
      version: 1,
      args: [Schema.Number],
      returns: Schema.Number,
    })
    expectRefusal(Expr.evalResult(fOp(Num.add(Number.MAX_SAFE_INTEGER, 1)), {}), 'unsafe-integer')
  })

  it('M9: Facts.isIntegerTerm and isAlwaysInteger unwrap Schema.Option(Schema.Int)', () => {
    const $ = Path.from(Schema.Struct({ x: Schema.Option(Schema.Int) }))
    const xNode = Path.nodeOf($.x)
    expect(Build.Facts.isIntegerTerm(xNode)).toBe(true)
    expect(Build.Facts.isAlwaysInteger(xNode)).toBe(true)
  })

  it('M10: str.endsWithOp, str.upperAsciiOp, str.concatOp declare total: { over: "text" }', () => {
    const $ = Path.from(Schema.Struct({ text: Text.wellFormed }))
    expect(Build.Facts.cannotRefuse(Path.nodeOf(Str.endsWith($.text, 'x')))).toBe(true)
    expect(Build.Facts.cannotRefuse(Path.nodeOf(Str.upperAscii($.text)))).toBe(true)
    expect(Build.Facts.cannotRefuse(Path.nodeOf(Str.concat($.text, 'x')))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Seeded agreement: keyed lists and declared sets across operators and writes
// ---------------------------------------------------------------------------
describe('Seeded agreement: keyed lists and declared sets read as their elements, and writes store them again', () => {
  it('every operator gives over a keyed list the array it gives over a plain one', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      tag: Schema.String,
      score: Schema.Int,
    })
    const Rows = Arr.keyed(Row, e => e.id)
    const KEnv = Schema.Struct({ rows: Rows, needle: Schema.String, cutoff: Schema.Int })
    const AEnv = Schema.Struct({
      rows: Schema.Array(Row),
      needle: Schema.String,
      cutoff: Schema.Int,
    })
    const $k = Path.from(KEnv)
    const $a = Path.from(AEnv)
    const rng = makeRng(20261206)

    for (let trial = 0; trial < 40; trial++) {
      const len = Math.floor(rng() * 7)
      const plain: Array<typeof Row.Type> = []
      for (let i = 0; i < len; i++) {
        const id = `k${i}`
        const tag = rng() < 0.2 ? '\uD800' : `t${Math.floor(rng() * 3)}`
        const score = Math.floor(rng() * 20) - 5
        plain.push({ id, tag, score })
      }
      const keyed = Keyed.make(Rows, plain)
      const needle = len > 0 && rng() < 0.7 ? `k${Math.floor(rng() * len)}` : 'missing'
      const cutoff = Math.floor(rng() * 15) - 3
      const kEnv = { rows: keyed, needle, cutoff }
      const aEnv = { rows: plain, needle, cutoff }

      // Keep (unpinned, pinned, negated-pin)
      const keepUnpinnedK = Expr.evaluate(
        Arr.keep($k.rows, r => Ord.gt(r.score, $k.cutoff)),
        kEnv,
      )
      const keepUnpinnedA = Expr.evaluate(
        Arr.keep($a.rows, r => Ord.gt(r.score, $a.cutoff)),
        aEnv,
      )
      expect(keepUnpinnedK).toEqual(keepUnpinnedA)

      const keepPinnedK = Expr.evaluate(
        Arr.keep($k.rows, r => Eq.is(r.id, $k.needle)),
        kEnv,
      )
      const keepPinnedA = Expr.evaluate(
        Arr.keep($a.rows, r => Eq.is(r.id, $a.needle)),
        aEnv,
      )
      expect(keepPinnedK).toEqual(keepPinnedA)

      const keepNegK = Expr.evaluate(
        Arr.keep($k.rows, r => Eq.isNot(r.id, $k.needle)),
        kEnv,
      )
      const keepNegA = Expr.evaluate(
        Arr.keep($a.rows, r => Eq.isNot(r.id, $a.needle)),
        aEnv,
      )
      expect(keepNegK).toEqual(keepNegA)

      // Patch fold
      const binderK = Node.binder()
      const binderA = Node.binder()
      const patchedK = Build.evalNode(
        Node.Rows({
          fold: patchFold,
          over: Node.RowsOver.List({ list: Path.nodeOf($k.rows) }),
          where: Option.some(
            Node.Call({
              op: Eq.isOp,
              args: [
                Node.Path({ segments: ['id'], ast: Option.none(), bound: binderK }),
                Node.Lit({ value: needle }),
              ],
            }),
          ),
          value: Option.none(),
          set: [['score', Node.Lit({ value: 42 })]],
          binder: binderK,
        }),
        kEnv,
      )
      const patchedA = Build.evalNode(
        Node.Rows({
          fold: patchFold,
          over: Node.RowsOver.List({ list: Path.nodeOf($a.rows) }),
          where: Option.some(
            Node.Call({
              op: Eq.isOp,
              args: [
                Node.Path({ segments: ['id'], ast: Option.none(), bound: binderA }),
                Node.Lit({ value: needle }),
              ],
            }),
          ),
          value: Option.none(),
          set: [['score', Node.Lit({ value: 42 })]],
          binder: binderA,
        }),
        aEnv,
      )
      expect(patchedK).toEqual(patchedA)

      // Append
      const fresh = { id: `new_${trial}`, tag: 'fresh', score: 99 }
      const appendedK = Build.evalNode(
        Node.Call({ op: Arr.appendOp, args: [Path.nodeOf($k.rows), Node.Lit({ value: fresh })] }),
        kEnv,
      )
      const appendedA = Build.evalNode(
        Node.Call({ op: Arr.appendOp, args: [Path.nodeOf($a.rows), Node.Lit({ value: fresh })] }),
        aEnv,
      )
      expect(appendedK).toEqual(appendedA)

      // Move
      const toIdx = Math.floor(rng() * (len + 1))
      const movedK = Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Path.nodeOf($k.rows),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: needle }),
            Node.Lit({ value: toIdx }),
          ],
        }),
        kEnv,
      )
      const movedA = Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Path.nodeOf($a.rows),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: needle }),
            Node.Lit({ value: toIdx }),
          ],
        }),
        aEnv,
      )
      expect(movedK).toEqual(movedA)

      // Arr.with (when non-empty)
      if (len > 0) {
        const idx = Math.floor(rng() * len)
        const replacement = { id: plain[idx]!.id, tag: 'upd', score: 77 }
        const withK = Expr.evaluate(Arr.with($k.rows, idx, replacement), kEnv)
        const withA = Expr.evaluate(Arr.with($a.rows, idx, replacement), aEnv)
        expect(withK).toEqual(withA)
      }

      // Element-reading: at, find, byKey (including chained after keep), Eq.is against plain array
      const atIdx = len > 0 ? Math.floor(rng() * len) : 0
      expect(Expr.evaluate(Arr.at($k.rows, atIdx), kEnv)).toEqual(
        Expr.evaluate(Arr.at($a.rows, atIdx), aEnv),
      )
      expect(
        Expr.evaluate(
          Arr.find($k.rows, r => Eq.is(r.id, $k.needle)),
          kEnv,
        ),
      ).toEqual(
        Expr.evaluate(
          Arr.find($a.rows, r => Eq.is(r.id, $a.needle)),
          aEnv,
        ),
      )
      const keptK = Arr.keep($k.rows, r => Ord.gt(r.score, $k.cutoff))
      const keptA = Arr.keep($a.rows, r => Ord.gt(r.score, $a.cutoff))
      expect(Expr.evaluate(Arr.byKey(keptK, $k.needle), kEnv)).toEqual(
        Expr.evaluate(
          Arr.find(keptA, r => Eq.is(r.id, $a.needle)),
          aEnv,
        ),
      )
      // A record holds the rows as an array too: only a write makes a keyed list of them
      const rebuiltEnv = Expr.evaluate(Rec.make(KEnv, { rows: plain, needle, cutoff }), {})
      expect(rebuiltEnv.rows).toEqual(Expr.evaluate($a.rows, aEnv))
      const updatedEnv = Expr.evaluate(Rec.with($k, { cutoff: cutoff + 1 }), kEnv)
      expect(updatedEnv.rows).toEqual(Expr.evaluate($a.rows, aEnv))

      // Arr.has over Option elements agrees with Arr.any
      const optIds = plain.map((row, idx) => (idx % 2 === 0 ? Option.some(row.id) : Option.none()))
      expect(
        Build.evalNode(
          Node.Call({
            op: Arr.hasOp,
            args: [Path.nodeOf(Path.make(['opts'])), Node.Lit({ value: needle })],
          }),
          { opts: optIds },
        ),
      ).toBe(optIds.some(o => Option.isSome(o) && o.value === needle))

      // A sparse array is refused where it is read, as the literal domain refuses one
      const sparse: Array<string> = []
      if (plain.length > 0) sparse[1] = plain[0]!.id
      else sparse.length = 1
      expect(
        Build.evalNode(
          Node.Call({
            op: Eq.inOp,
            args: [Node.Lit({ value: null }), Path.nodeOf(Path.make(['xs']))],
          }),
          { xs: sparse },
        ),
      ).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'path' })

      // arr.move screens fractional toIndex before null list / null key
      expectNodeRefusal(
        Build.evalNode(
          Node.Call({
            op: Arr.moveOp,
            args: [
              Node.Lit({ value: null }),
              Node.Lit({ value: 'id' }),
              Node.Lit({ value: needle }),
              Node.Lit({ value: toIdx + 0.5 }),
            ],
          }),
          {},
        ),
        'ill-typed',
      )

      expect(Expr.evaluate(Eq.is($k.rows, plain), kEnv)).toBe(true)
    }
  })

  it('declared sets stay held across writes and agree canonically across every read path', () => {
    const TagSet = Sets.of(Schema.String)
    const Item = Schema.Struct({ id: Schema.String, tags: TagSet })
    const State = Schema.Struct({
      item: Item,
      items: Schema.Array(Item),
      optItem: Schema.Option(Item),
      sets: Schema.Array(TagSet),
    })
    const $ = Path.from(State)
    const pool = ['alpha', 'beta', 'gamma', '\uD800', '\uFFFD', '\uE000', '😀']
    const rng = makeRng(20261207)

    const WriteSet = Transition.make({
      state: State,
      input: Schema.Struct({ add: Schema.String }),
      apply: ({ state, input }) => [
        Transition.set(state.item.tags, Sets.include(state.item.tags, input.add)),
      ],
    })

    for (let trial = 0; trial < 30; trial++) {
      const pick = () => {
        const len = Math.floor(rng() * 5)
        const out: Array<string> = []
        for (let i = 0; i < len; i++) out.push(pool[Math.floor(rng() * pool.length)]!)
        return out
      }
      const rawA = pick()
      const rawB = pick()
      const setA = new Set(rawA)
      const setB = new Set(rawB)
      const state: typeof State.Type = {
        item: { id: 'i1', tags: setA },
        items: [
          { id: 'i1', tags: setA },
          { id: 'i2', tags: setB },
        ],
        optItem: Option.some({ id: 'i1', tags: setA }),
        sets: [setA, setB],
      }

      const canonical = Expr.evaluate(Sets.union($.item.tags, []), state)
      expect(Expr.evaluate($.item.tags, state)).toEqual(canonical)
      expect(
        Expr.evaluate(
          Rec.get($.item, r => r.tags),
          state,
        ),
      ).toEqual(canonical)
      expect(Expr.evaluate(Arr.at($.sets, 0), state)).toEqual(canonical)
      expect(
        Expr.evaluate(
          Arr.find($.sets, () => true),
          state,
        ),
      ).toEqual(canonical)
      expect(Expr.evaluate(Expr.lift($.item, Path.from(Item).tags), state)).toEqual(canonical)
      expect(Expr.evaluate(Eq.is($.item.tags, canonical), state)).toBe(true)
      expect(Path.get($.item.tags, state)).toEqual(Option.some(canonical))

      // Rec.with, Rec.pick, Rec.omit and Rec.make give a declared set as its list, and a write a set
      const recUpdated = Expr.evaluate(Rec.with($.item, { id: 'i2' }), state)
      expect(recUpdated).toEqual({ id: 'i2', tags: canonical })
      expect(Path.set($.item, state, recUpdated).item.tags).toBeInstanceOf(Set)
      const recPicked = Expr.evaluate(
        Rec.pick($.item, r => [r.tags]),
        state,
      )
      expect(recPicked).toEqual({ tags: canonical })
      const recOmitted = Expr.evaluate(
        Rec.omit($.item, r => [r.id]),
        state,
      )
      expect(recOmitted).toEqual({ tags: canonical })
      const recMade = Expr.evaluate(Rec.make(Item, { id: 'i3', tags: rawA }), {})
      expect(recMade).toEqual({ id: 'i3', tags: Expr.evaluate(Sets.union(rawA, []), {}) })
      expect(Schema.is(Item)(Path.set($.item, state, recMade).item)).toBe(true)

      const stepped = Result.getOrThrow(Transition.step(WriteSet, state, { add: 'omega' })).state
      expect(stepped.item.tags).toBeInstanceOf(Set)
      expect(Schema.is(State)(stepped)).toBe(true)
      expect(Expr.evaluate(Sets.has($.item.tags, 'omega'), stepped)).toBe(true)
    }
  })
})
