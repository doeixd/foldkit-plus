/**
 * Regression tests and seeded nested-Schema property for the third fresh
 * soundness pass over the expression core (`H1`–`H6`, `H9`–`H15`,
 * `docs/design/metakit/probes/soundness-expr3-2026-12-06.md`).
 *
 * Mutations: `pnpm mutate packages/metakit/test/soundness-expr3.mutations.ts`.
 */
import { Effect, Equal, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Ord, Path, Rec, Sets } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Build from '../src/build.js'
import { Text } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Operation from '../src/operation.js'
import { countFold, maxFold, minFold, patchFold } from '../src/ops/folds.js'
import { canonicalizeSet, compareCanonical } from '../src/nodeOrder.js'
import { readHeld } from '../src/nodeText.js'
import * as Verdict from '../src/verdict.js'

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

// ---------------------------------------------------------------------------
// H1: Total canonical order for Option in compareCanonical / canonicalizeSet
// ---------------------------------------------------------------------------
describe('H1: Option total canonical order in compareCanonical, canonicalizeSet, readHeld, and Path.set', () => {
  it('orders Option.none before Option.some and compares Option.some payloads recursively', () => {
    expect(compareCanonical(Option.none(), Option.none())).toBe(0)
    expect(compareCanonical(Option.none(), Option.some(1))).toBeLessThan(0)
    expect(compareCanonical(Option.some(1), Option.none())).toBeGreaterThan(0)
    expect(compareCanonical(Option.some(1), Option.some(2))).toBeLessThan(0)
    expect(compareCanonical(Option.some(2), Option.some(1))).toBeGreaterThan(0)
    expect(compareCanonical(Option.some(1), Option.some(1))).toBe(0)
    expect(compareCanonical(Option.some(-0), Option.some(0))).toBe(0)
    expect(compareCanonical(Option.some('a'), Option.some('b'))).toBeLessThan(0)
    expect(compareCanonical(Option.none(), null)).toBeGreaterThan(0)
  })

  it('preserves all distinct Option-bearing elements in Sets.of and canonicalizes order-independently', () => {
    const a = readHeld(
      new Set([{ a: Option.some(1) }, { a: Option.some(2) }, { a: Option.none() }]),
    )
    expect(a).toEqual([{ a: Option.none() }, { a: Option.some(1) }, { a: Option.some(2) }])

    const b = readHeld(
      new Set([{ a: Option.some(2) }, { a: Option.none() }, { a: Option.some(1) }]),
    )
    expect(b).toEqual(a)

    const nestedArr = readHeld(new Set([[Option.some(2)], [Option.some(1)], [Option.none()]]))
    expect(nestedArr).toEqual([[Option.none()], [Option.some(1)], [Option.some(2)]])

    const topA = readHeld(new Set([Option.some(2), Option.some(1), Option.none()]))
    const topB = readHeld(new Set([Option.some(1), Option.none(), Option.some(2)]))
    expect(topA).toEqual([Option.none(), Option.some(1), Option.some(2)])
    expect(topB).toEqual(topA)

    const dedup = readHeld(new Set([Option.some(1), Option.some(1), Option.none(), Option.none()]))
    expect(dedup).toEqual([Option.none(), Option.some(1)])
  })

  it('does not deduplicate distinct non-plain-object values nested inside structs or arrays', () => {
    class Tag {
      constructor(readonly label: string) {}
    }
    const t1 = new Tag('a')
    const t2 = new Tag('b')
    const noneApart = () => expect.unreachable('no member holds related rows')
    const kept = canonicalizeSet([{ tag: t1 }, { tag: t2 }], noneApart)
    expect(kept).toHaveLength(2)
    const keptSame = canonicalizeSet([{ tag: t1 }, { tag: t1 }], noneApart)
    expect(keptSame).toHaveLength(1)
  })

  it('Path.set stores additions of distinct Option-bearing struct members into Sets.of', () => {
    const S = Sets.of(Schema.Struct({ a: Schema.Option(Schema.Int) }))
    const Env = Schema.Struct({ s: S })
    const E = Path.from(Env)
    const env = { s: new Set([{ a: Option.some(1) }]) }
    const next = Path.set(E.s, env, [{ a: Option.some(1) }, { a: Option.some(2) }])
    expect(next).not.toBe(env)
    expect(next.s).toBeInstanceOf(Set)
    expect(next.s.size).toBe(2)
    expect(Schema.is(Env)(next)).toBe(true)

    // No-op with same logical members in reversed order keeps identity
    const same = Path.set(E.s, next, [{ a: Option.some(2) }, { a: Option.some(1) }])
    expect(same).toBe(next)
  })
})

// ---------------------------------------------------------------------------
// H2: Rec.* preserves Option on Schema.optional(Schema.Option(T))
// ---------------------------------------------------------------------------
describe('H2: Rec.make, Rec.with, Rec.pick, Rec.omit, Rec.merge preserve Schema.optional(Schema.Option(T))', () => {
  const Item = Schema.Struct({ id: Text.wellFormed })
  const Items = Arr.keyed(Item, e => e.id)
  const Row = Schema.Struct({
    a: Schema.Int,
    opt: Schema.optional(Schema.Option(Schema.Int)),
    optSet: Schema.optional(Schema.Option(Sets.of(Schema.Int))),
    optKeyed: Schema.optional(Schema.Option(Items)),
  })
  const Env = Schema.Struct({ row: Row, extra: Schema.Struct({ b: Schema.Int }) })
  const E = Path.from(Env)

  it('preserves Option.some, Option.none, and nested Set/Keyed across all Rec.* operations', () => {
    const start: typeof Env.Type = {
      row: {
        a: 1,
        opt: Option.some(42),
        optSet: Option.some(new Set([3, 1])),
        optKeyed: Option.some(Keyed.make(Items, [{ id: 'k1' }])),
      },
      extra: { b: 9 },
    }

    const withOut = Expr.evaluate(Rec.with(E.row, { a: 2 }), start)
    expect(Schema.is(Row)(withOut)).toBe(true)
    expect(withOut.opt).toEqual(Option.some(42))
    expect(Option.isSome(withOut.optSet!)).toBe(true)
    if (withOut.optSet !== undefined && Option.isSome(withOut.optSet)) {
      expect(withOut.optSet.value).toBeInstanceOf(Set)
      expect([...withOut.optSet.value].sort()).toEqual([1, 3])
    }
    expect(Option.isSome(withOut.optKeyed!)).toBe(true)
    if (withOut.optKeyed !== undefined && Option.isSome(withOut.optKeyed)) {
      expect(Keyed.isKeyed(withOut.optKeyed.value)).toBe(true)
    }

    const made = Expr.evaluate(
      Rec.make(Row, { a: 2, opt: 42, optSet: [3, 1], optKeyed: [{ id: 'k2' }] }),
      {},
    )
    expect(Schema.is(Row)(made)).toBe(true)
    expect(made.opt).toEqual(Option.some(42))
    if (made.optSet !== undefined && Option.isSome(made.optSet)) {
      expect(made.optSet.value).toBeInstanceOf(Set)
    }
    if (made.optKeyed !== undefined && Option.isSome(made.optKeyed)) {
      expect(Keyed.isKeyed(made.optKeyed.value)).toBe(true)
    }

    const picked = Expr.evaluate(
      Rec.pick(E.row, r => [r.opt, r.optSet, r.optKeyed]),
      start,
    )
    expect(picked.opt).toEqual(Option.some(42))
    if (picked.optSet !== undefined && Option.isSome(picked.optSet)) {
      expect(picked.optSet.value).toBeInstanceOf(Set)
    }
    if (picked.optKeyed !== undefined && Option.isSome(picked.optKeyed)) {
      expect(Keyed.isKeyed(picked.optKeyed.value)).toBe(true)
    }

    const omitted = Expr.evaluate(
      Rec.omit(E.row, r => [r.a]),
      start,
    )
    expect(omitted.opt).toEqual(Option.some(42))

    const merged = Expr.evaluate(Rec.merge(E.row, E.extra), start)
    expect(merged.opt).toEqual(Option.some(42))
    expect(merged.b).toBe(9)
    if (merged.optSet !== undefined && Option.isSome(merged.optSet)) {
      expect(merged.optSet.value).toBeInstanceOf(Set)
    }
  })
})

// ---------------------------------------------------------------------------
// H3: Rec.* preserves Sets.of and Arr.keyed inside multi-member unions
// ---------------------------------------------------------------------------
describe('H3: Rec.* preserves Sets.of and Arr.keyed inside multi-member unions', () => {
  const Item = Schema.Struct({ id: Text.wellFormed })
  const Items = Arr.keyed(Item, e => e.id)
  const RowSet = Schema.Struct({
    a: Schema.Int,
    u: Schema.Union([Sets.of(Schema.Int), Schema.String]),
  })
  const RowKeyed = Schema.Struct({
    a: Schema.Int,
    u: Schema.Union([Items, Schema.String]),
  })

  it('rebuilds Sets.of and keeps String untouched in Schema.Union([Sets.of(Int), String])', () => {
    const Env = Schema.Struct({ row: RowSet })
    const E = Path.from(Env)
    const outSet = Expr.evaluate(Rec.with(E.row, { a: 2 }), {
      row: { a: 1, u: new Set([3, 1]) },
    })
    expect(Schema.is(RowSet)(outSet)).toBe(true)
    expect(outSet.u).toBeInstanceOf(Set)
    if (outSet.u instanceof Set) {
      expect([...outSet.u].sort()).toEqual([1, 3])
    }

    const outStr = Expr.evaluate(Rec.with(E.row, { a: 2 }), {
      row: { a: 1, u: 'hello' },
    })
    expect(Schema.is(RowSet)(outStr)).toBe(true)
    expect(outStr.u).toBe('hello')
  })

  it('rebuilds Arr.keyed, keeps duplicates as rows, and keeps String untouched in multi-member union', () => {
    const Env = Schema.Struct({ row: RowKeyed, raw: Schema.Array(Item) })
    const E = Path.from(Env)
    const madeKeyed = Expr.evaluate(Rec.make(RowKeyed, { a: 1, u: [{ id: 'a' }] }), {})
    expect(Schema.is(RowKeyed)(madeKeyed)).toBe(true)
    expect(Keyed.isKeyed(madeKeyed.u)).toBe(true)

    const dup = Expr.evalResult(Rec.make(RowKeyed, { a: 1, u: [{ id: 'a' }, { id: 'a' }] }), {})
    expect(dup).toMatchObject({ success: { u: [{ id: 'a' }, { id: 'a' }] } })

    const withStr = Expr.evaluate(Rec.with(E.row, { a: 2 }), {
      row: { a: 1, u: 'keep' },
      raw: [],
    })
    expect(Schema.is(RowKeyed)(withStr)).toBe(true)
    expect(withStr.u).toBe('keep')
  })
})

// ---------------------------------------------------------------------------
// H4: Arr.with, arr.append, and patchFold rebuild held forms from Schema
// ---------------------------------------------------------------------------
describe('H4: Arr.with, arr.append, and patchFold preserve Sets.of and Keyed in containers and Option.none fields', () => {
  it('Arr.with and arr.append rebuild Sets.of and Keyed elements', () => {
    const Sub = Schema.Struct({ id: Text.wellFormed })
    const Subs = Arr.keyed(Sub, s => s.id)
    const Env = Schema.Struct({
      list: Schema.Array(Sets.of(Schema.Int)),
      s: Sets.of(Schema.Int),
      klist: Schema.Array(Subs),
      raw: Schema.Array(Sub),
    })
    const E = Path.from(Env)

    const outWith = Expr.evaluate(Arr.with(E.list, 0, E.s), {
      list: [new Set([1])],
      s: new Set([4, 5]),
      klist: [],
      raw: [],
    })
    expect(Schema.is(Schema.Array(Sets.of(Schema.Int)))(outWith)).toBe(true)
    expect(outWith[0]).toBeInstanceOf(Set)
    expect([...outWith[0]!].sort()).toEqual([4, 5])

    const appendNode = Node.Call({ op: Arr.appendOp, args: [E.list.node, E.s.node] })
    const outAppend = Build.evalNode(appendNode, {
      list: [new Set([1])],
      s: new Set([4, 5]),
      klist: [],
      raw: [],
    })
    expect(Schema.is(Schema.Array(Sets.of(Schema.Int)))(outAppend)).toBe(true)
    expect(Array.isArray(outAppend) && outAppend[1] instanceof Set).toBe(true)

    const appendKeyed = Node.Call({ op: Arr.appendOp, args: [E.klist.node, E.raw.node] })
    const outKeyed = Build.evalNode(appendKeyed, {
      list: [],
      s: new Set(),
      klist: [],
      raw: [{ id: 'a' }],
    })
    expect(Schema.is(Schema.Array(Subs))(outKeyed)).toBe(true)
    expect(Array.isArray(outKeyed) && Keyed.isKeyed(outKeyed[0])).toBe(true)

    const dupKeyed = Build.evalNode(appendKeyed, {
      list: [],
      s: new Set(),
      klist: [],
      raw: [{ id: 'a' }, { id: 'a' }],
    })
    expect(dupKeyed).toEqual([[{ id: 'a' }, { id: 'a' }]])
  })

  it('patchFold rebuilds Sets.of and Keyed when target Option field currently holds Option.none()', () => {
    const Sub = Schema.Struct({ id: Text.wellFormed })
    const Subs = Arr.keyed(Sub, s => s.id)
    const Row = Schema.Struct({
      id: Text.wellFormed,
      optTags: Schema.Option(Sets.of(Text.wellFormed)),
      optSub: Schema.Option(Subs),
    })
    const Env = Schema.Struct({ rows: Schema.Array(Row) })
    const E = Path.from(Env)
    const binder = Node.binder()
    const patchNode = Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: E.rows.node }),
      where: Option.none(),
      value: Option.none(),
      set: [
        ['optTags', Node.Lit({ value: ['a', 'b'] })],
        ['optSub', Node.Lit({ value: [{ id: 's1' }] })],
      ],
      binder,
    })

    const out = Build.evalNode(patchNode, {
      rows: [{ id: 'r1', optTags: Option.none(), optSub: Option.none() }],
    })
    expect(Schema.is(Schema.Array(Row))(out)).toBe(true)
    if (Array.isArray(out)) {
      const first: unknown = out[0]
      expect(typeof first === 'object' && first !== null).toBe(true)
      if (typeof first === 'object' && first !== null) {
        const optTags: unknown = Reflect.get(first, 'optTags')
        const optSub: unknown = Reflect.get(first, 'optSub')
        expect(Option.isOption(optTags) && Option.isSome(optTags)).toBe(true)
        if (Option.isOption(optTags) && Option.isSome(optTags)) {
          expect(optTags.value).toBeInstanceOf(Set)
          expect([...(optTags.value instanceof Set ? optTags.value : [])].sort()).toEqual([
            'a',
            'b',
          ])
        }
        expect(Option.isOption(optSub) && Option.isSome(optSub)).toBe(true)
        if (Option.isOption(optSub) && Option.isSome(optSub)) {
          expect(Keyed.isKeyed(optSub.value)).toBe(true)
        }
      }
    }
  })
})

// ---------------------------------------------------------------------------
// H5: Node.key, Equal.equals, Artifact.fingerprint, Artifact codec on rec.make
// ---------------------------------------------------------------------------
describe('H5: rec.make hold metadata participates in Node.key, Equal.equals, Artifact.fingerprint, and codec round-trip', () => {
  const Item = Schema.Struct({ id: Text.wellFormed })
  const Items = Arr.keyed(Item, e => e.id)
  const RKeyed = Schema.Struct({ items: Items })
  const RPlain = Schema.Struct({ items: Schema.Array(Item) })
  const Env = Schema.Struct({ raw: Schema.Array(Item) })
  const E = Path.from(Env)

  it('distinguishes keyed vs plain Rec.make in Node.key, Equal.equals, and Artifact.fingerprint, and preserves keyed on decode', () => {
    const r1 = Rec.make(RKeyed, {
      items: Build.wrap<typeof Env.Type, Path.Read<typeof Items.Type>>(E.raw.node),
    })
    const r2 = Rec.make(RPlain, { items: E.raw })

    expect(Node.key(r1.node)).not.toBe(Node.key(r2.node))
    expect(Equal.equals(r1, r2)).toBe(false)
    const fp1 = Effect.runSync(Artifact.fingerprint(r1))
    const fp2 = Effect.runSync(Artifact.fingerprint(r2))
    expect(fp1).not.toBe(fp2)

    const encoded = Effect.runSync(Artifact.encodeExpr(r1))
    expect(Effect.runSync(Artifact.fingerprint(encoded))).toBe(fp1)
    const decoded = Effect.runSync(
      Artifact.decodeForSchema(encoded, { schema: Env, result: RKeyed }),
    )
    expect(Node.key(decoded.node)).toBe(Node.key(r1.node))
    expect(Equal.equals(decoded, r1)).toBe(true)
    expect(Effect.runSync(Artifact.fingerprint(decoded))).toBe(fp1)

    const raw = [{ id: 'a' }, { id: 'a' }]
    expect(Expr.evaluate(decoded, { raw })).toEqual({ items: raw })
    const ok = Expr.evaluate(decoded, { raw: [{ id: 'a' }] })
    expect(Keyed.isKeyed(ok.items)).toBe(true)
    expect(Schema.is(RKeyed)(ok)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H6: isWhole / elementAsts treat Unknown, Any, and Object union members as open
// ---------------------------------------------------------------------------
describe('H6: isWhole and elementAsts treat Unknown, Any, and Object union members as not whole', () => {
  const openMembers = [
    ['Schema.Unknown', Schema.Unknown],
    ['Schema.Any', Schema.Any],
    ['Schema.ObjectKeyword', Schema.ObjectKeyword],
  ] as const

  it.each(openMembers)(
    'does not fold struct union with %s in residualize or judge',
    (_label, openMember) => {
      const Env = Schema.Struct({
        u: Schema.Union([Schema.Struct({ _tag: Schema.Literal('a'), x: Schema.Int }), openMember]),
      })
      const E = Path.from(Env)
      const partial = { u: { _tag: 'a', x: 1 } }
      const full = { u: { _tag: 'a', x: 1, extra: 99 } }
      expect(Schema.is(Env)(full)).toBe(true)

      const resid = Expr.residualize(E.u, partial)
      expect(Node.$is('Lit')(resid.node)).toBe(false)
      expect(Expr.evaluate(resid, full)).toEqual(full.u)

      const verdict = Expr.judge(Eq.is(E.u, { _tag: 'a', x: 1 }), partial)
      expect(Verdict.isUnknown(verdict)).toBe(true)
      expect(Expr.evaluate(Eq.is(E.u, { _tag: 'a', x: 1 }), full)).toBe(false)
    },
  )

  it.each(openMembers)(
    'does not fold array-of-struct union with %s via elementAsts',
    (_label, openMember) => {
      const Env = Schema.Struct({
        xs: Schema.Union([Schema.Array(Schema.Struct({ a: Schema.Int })), openMember]),
      })
      const E = Path.from(Env)
      const partial = { xs: [{ a: 1 }] }
      const full = { xs: [{ a: 1, extra: 2 }] }
      expect(Schema.is(Env)(full)).toBe(true)

      const resid = Expr.residualize(E.xs, partial)
      expect(Node.$is('Lit')(resid.node)).toBe(false)
      expect(Expr.evaluate(resid, full)).toEqual(full.xs)
    },
  )
})

// ---------------------------------------------------------------------------
// H9: Arr.sum agrees with Num.add on every mixed intermediate sum
// ---------------------------------------------------------------------------
describe('H9: Arr.sum refuses intermediate mixed float+integer overflow past ±(2^53-1)', () => {
  const Env = Schema.Struct({ xs: Schema.Array(Schema.Finite) })
  const E = Path.from(Env)
  const sumExpr = Arr.sum(E.xs, x => x)

  it('refuses unsafe-integer on intermediate overflow matching Num.add', () => {
    expectRefusal(
      Expr.evalResult(sumExpr, { xs: [Number.MAX_SAFE_INTEGER, 0.5, -1] }),
      'unsafe-integer',
    )
    expectRefusal(
      Expr.evalResult(sumExpr, { xs: [Number.MAX_SAFE_INTEGER, 0.5, -Number.MAX_SAFE_INTEGER] }),
      'unsafe-integer',
    )
    expectRefusal(
      Expr.evalResult(sumExpr, { xs: [-Number.MAX_SAFE_INTEGER, -0.5, 1] }),
      'unsafe-integer',
    )
    // All-integer sums remain exact via BigInt
    expect(Expr.evaluate(sumExpr, { xs: [Number.MAX_SAFE_INTEGER, 1, -1] })).toBe(
      Number.MAX_SAFE_INTEGER,
    )
  })
})

// ---------------------------------------------------------------------------
// H10: -0 from min, max, and Opaque normalizes to 0
// ---------------------------------------------------------------------------
describe('H10: -0 from Arr.min, Arr.max, and Opaque normalizes to 0', () => {
  it('normalizes -0 to 0 across Opaque, minFold, maxFold, residualize, and judge', () => {
    const opq = Node.Opaque({
      gives: Node.termResult,
      name: 'negZero',
      reads: Option.some([]),
      run: () => -0,
    })
    expect(Object.is(Build.evalNode(opq, {}), 0)).toBe(true)

    const resid = Build.residualizeNode(opq, {})
    expect(Node.$is('Lit')(resid) && Object.is(resid.value, 0)).toBe(true)

    const minNode = Node.Rows({
      fold: minFold,
      over: Node.RowsOver.List({ list: Node.Lit({ value: [1] }) }),
      where: Option.none(),
      value: Option.some(Node.Lit({ value: -0 })),
      set: [],
      binder: Node.binder(),
    })
    expect(Object.is(Build.evalNode(minNode, {}), 0)).toBe(true)
    expect(
      Object.is(
        minFold.evaluate(minNode, [1], {}, () => -0),
        0,
      ),
    ).toBe(true)

    const maxNode = Node.Rows({
      fold: maxFold,
      over: Node.RowsOver.List({ list: Node.Lit({ value: [1] }) }),
      where: Option.none(),
      value: Option.some(Node.Lit({ value: -0 })),
      set: [],
      binder: Node.binder(),
    })
    expect(Object.is(Build.evalNode(maxNode, {}), 0)).toBe(true)
    expect(
      Object.is(
        maxFold.evaluate(maxNode, [1], {}, () => -0),
        0,
      ),
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H11: Related-rows source evaluating to Option.none() gives null
// ---------------------------------------------------------------------------
const itemsOf = Node.relationRef('items')

describe('H11: RowsOver.Related returns null when its source evaluates to Option.none()', () => {
  it('returns null instead of ill-typed for Option.none() related source', () => {
    const noneSource = Node.Opaque({
      gives: Node.termResult,
      name: 'noneRow',
      reads: Option.none(),
      run: () => Option.none(),
    })
    const countRel = Node.Rows({
      fold: countFold,
      over: Node.RowsOver.Related({ of: noneSource, relation: itemsOf }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    })
    expect(Build.evalNode(countRel, {})).toBeNull()

    const someSource = Node.Opaque({
      gives: Node.termResult,
      name: 'someRow',
      reads: Option.none(),
      run: () =>
        Option.some({
          [itemsOf.slot]: { rows: [{ id: 1 }, { id: 2 }], whole: true },
        }),
    })
    const countSome = Node.Rows({
      fold: countFold,
      over: Node.RowsOver.Related({ of: someSource, relation: itemsOf }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    })
    expect(Build.evalNode(countSome, {})).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// H12: arr.move selector keys with Option fields and screening bad toIndex
// ---------------------------------------------------------------------------
describe('H12: arr.move unwraps Option fields for SelectorShape keys and screens non-number toIndex before null', () => {
  it('matches Option-wrapped keys identically for string and SelectorShape keyField', () => {
    const rows = [{ id: Option.some('a') }, { id: Option.some('b') }]
    const byStr = Node.apply(Arr.moveOp, [rows, 'id', 'a', 1])
    const byShape = Node.apply(Arr.moveOp, [rows, { field: 'id' }, 'a', 1])
    expect(byStr).toEqual([{ id: Option.some('b') }, { id: Option.some('a') }])
    expect(byShape).toEqual(byStr)

    const tupleRows = [
      { k1: Option.some('a'), k2: Option.some(1) },
      { k1: Option.some('b'), k2: Option.some(2) },
    ]
    const byTuple = Node.apply(Arr.moveOp, [tupleRows, { tuple: ['k1', 'k2'] }, ['a', 1], 1])
    expect(byTuple).toEqual([
      { k1: Option.some('b'), k2: Option.some(2) },
      { k1: Option.some('a'), k2: Option.some(1) },
    ])
  })

  it('screens bad non-number toIndex and invalid keyField before null list or null keyValue', () => {
    expectNodeRefusal(Node.apply(Arr.moveOp, [null, 'id', 'a', 'bad']), 'ill-typed')
    expectNodeRefusal(Node.apply(Arr.moveOp, [[{ id: 'a' }], 'id', null, 'bad']), 'ill-typed')
    expectNodeRefusal(Node.apply(Arr.moveOp, [null, 123, 'a', 0]), 'ill-typed')
    expect(Node.apply(Arr.moveOp, [null, 'id', 'a', 0])).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// H13: applyForeign's firstNonFinite traverses Set and HeldList
// ---------------------------------------------------------------------------
describe('H13: applyForeign refuses non-finite numbers inside Set and Keyed return values', () => {
  it('refuses NaN and Infinity inside Sets.of and Arr.keyed fields of foreign return objects', () => {
    const Item = Schema.Struct({ id: Text.wellFormed, score: Schema.Number })
    const Items = Arr.keyed(Item, e => e.id)
    const RetSet = Schema.Struct({ s: Sets.of(Schema.Number) })
    const RetKeyed = Schema.Struct({ items: Items })

    const opSet = Operation.define({
      id: 'test.badSet',
      version: 1,
      args: [],
      returns: RetSet,
    })
    const opKeyed = Operation.define({
      id: 'test.badKeyed',
      version: 1,
      args: [],
      returns: RetKeyed,
    })
    const foreign = Operation.implementations(
      'test',
      Operation.implement(opSet, () => ({ s: new Set([Number.NaN]) })),
      Operation.implement(opKeyed, () => ({
        items: Keyed.make(Items, [{ id: 'a', score: Number.POSITIVE_INFINITY }]),
      })),
    )

    expectRefusal(Expr.evalResult(opSet(), {}, { foreign }), 'non-finite')
    expectRefusal(Expr.evalResult(opKeyed(), {}, { foreign }), 'non-finite')
  })
})

// ---------------------------------------------------------------------------
// H14: eq.in screens needle before checking !Array.isArray(haystack)
// ---------------------------------------------------------------------------
describe('H14: eq.in screens needle for NaN/NUL before checking haystack type', () => {
  it('refuses non-finite / unportable needle before ill-typed haystack', () => {
    expectNodeRefusal(Node.apply(Eq.inOp, [Number.NaN, null]), 'non-finite')
    expectNodeRefusal(Node.apply(Eq.inOp, ['a\u0000b', null]), 'unportable')
    expectNodeRefusal(Node.apply(Eq.inOp, [Number.NaN, 123]), 'non-finite')
    expectNodeRefusal(Node.apply(Eq.inOp, [1, null]), 'ill-typed')
    expectNodeRefusal(Node.apply(Eq.inOp, [1, [1, Number.NaN]]), 'non-finite')
  })
})

// ---------------------------------------------------------------------------
// H15: Ord.order handles every union Key.admit admits, Schema.suspend included
// ---------------------------------------------------------------------------
describe('H15: Ord.order handles Schema.suspend inside unions admitted by Key.admit', () => {
  it('orders unions containing Schema.suspend identically to Key.order', () => {
    const NumUnion = Schema.Union([Schema.suspend(() => Schema.Int), Schema.Literal(1)])
    expect(Result.isSuccess(Key.admit(NumUnion))).toBe(true)
    const ordNum = Ord.order(NumUnion)
    const keyOrdNum = Key.order(NumUnion)
    for (const [a, b] of [
      [-1, 1],
      [1, 1],
      [2, 1],
    ] as const) {
      expect(ordNum(a, b)).toBe(keyOrdNum(a, b))
    }

    const StrUnion = Schema.Union([Schema.suspend(() => Text.wellFormed), Schema.Literal('a')])
    expect(Result.isSuccess(Key.admit(StrUnion))).toBe(true)
    const ordStr = Ord.order(StrUnion)
    const keyOrdStr = Key.order(StrUnion)
    expect(ordStr('a', 'b')).toBe(keyOrdStr('a', 'b'))
    expect(ordStr('b', 'a')).toBe(keyOrdStr('b', 'a'))
    expect(ordStr('a', 'a')).toBe(0)

    // Cyclic Suspend inside a union still throws clearly
    const Cyclic: Schema.Top = Schema.suspend(() => Schema.Union([Cyclic, Schema.Literal(1)]))
    expect(() => Ord.order(Cyclic)).toThrow(/cyclic Suspend/i)
  })
})

// ---------------------------------------------------------------------------
// Seeded property: nested Schemas across every value-building operation
// ---------------------------------------------------------------------------
describe('Seeded property: nested Schemas preserve Schema.is and all held forms across Rec.*, Arr.with, append, patch, and Path.set', () => {
  const mulberry32 = (seed: number) => {
    let s = seed >>> 0
    return () => {
      s = (s + 0x6d2b79f5) >>> 0
      let t = Math.imul(s ^ (s >>> 15), 1 | s)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  type Desc =
    | { readonly kind: 'int' }
    | { readonly kind: 'str' }
    | { readonly kind: 'set'; readonly elem: Desc }
    | {
        readonly kind: 'keyed'
        readonly field: 'id'
        readonly row: Desc
        readonly structured: boolean
      }
    | { readonly kind: 'option'; readonly inner: Desc }
    | { readonly kind: 'nullable'; readonly inner: Desc }
    | { readonly kind: 'tuple'; readonly left: Desc; readonly right: Desc }
    | { readonly kind: 'array'; readonly elem: Desc }
    | {
        readonly kind: 'struct'
        readonly inner: Desc
        readonly optMode:
          | 'none'
          | 'optional'
          | 'optionalKey'
          | 'optionalOption'
          | 'optionalKeyOption'
        readonly optInner: Desc
      }
    | { readonly kind: 'record'; readonly value: Desc }
    | { readonly kind: 'unionStr'; readonly inner: Desc }
    | { readonly kind: 'unionOpen'; readonly inner: Desc; readonly openKind: 'unknown' | 'any' }
    | { readonly kind: 'tagged'; readonly left: Desc; readonly right: Desc }

  const schemaOfDesc = (d: Desc): Schema.Top => {
    switch (d.kind) {
      case 'int':
        return Schema.Int
      case 'str':
        return Text.wellFormed
      case 'set':
        return Sets.of(schemaOfDesc(d.elem))
      case 'keyed': {
        if (d.structured) {
          const Row = Schema.Struct({ id: Text.wellFormed, k2: Schema.Int, v: schemaOfDesc(d.row) })
          return Arr.keyed(
            Row,
            Key.by(e => [e.id, e.k2]),
          )
        }
        const Row = Schema.Struct({ id: Text.wellFormed, v: schemaOfDesc(d.row) })
        return Arr.keyed(Row, e => e.id)
      }
      case 'option':
        return Schema.Option(schemaOfDesc(d.inner))
      case 'nullable':
        return Schema.NullOr(schemaOfDesc(d.inner))
      case 'tuple':
        return Schema.Tuple([schemaOfDesc(d.left), schemaOfDesc(d.right)])
      case 'array':
        return Schema.Array(schemaOfDesc(d.elem))
      case 'struct': {
        const innerS = schemaOfDesc(d.inner)
        const optS = schemaOfDesc(d.optInner)
        if (d.optMode === 'none') return Schema.Struct({ a: Schema.Int, v: innerS })
        if (d.optMode === 'optional')
          return Schema.Struct({ a: Schema.Int, v: innerS, opt: Schema.optional(optS) })
        if (d.optMode === 'optionalKey')
          return Schema.Struct({ a: Schema.Int, v: innerS, opt: Schema.optionalKey(optS) })
        if (d.optMode === 'optionalOption')
          return Schema.Struct({
            a: Schema.Int,
            v: innerS,
            opt: Schema.optional(Schema.Option(optS)),
          })
        return Schema.Struct({
          a: Schema.Int,
          v: innerS,
          opt: Schema.optionalKey(Schema.Option(optS)),
        })
      }
      case 'record':
        return Schema.Record(Text.wellFormed, schemaOfDesc(d.value))
      case 'unionStr':
        return Schema.Union([schemaOfDesc(d.inner), Schema.String])
      case 'unionOpen':
        return Schema.Union([
          schemaOfDesc(d.inner),
          d.openKind === 'unknown' ? Schema.Unknown : Schema.Any,
        ])
      case 'tagged':
        return Schema.Union([
          Schema.TaggedStruct('A', { v: schemaOfDesc(d.left) }),
          Schema.TaggedStruct('B', { v: schemaOfDesc(d.right) }),
        ])
    }
  }

  const admitsNullishOrOption = (d: Desc): boolean =>
    d.kind === 'option' || d.kind === 'nullable' || d.kind === 'unionOpen'

  const genDesc = (rand: () => number, depth: number, allowOption = true): Desc => {
    if (depth <= 0) return rand() < 0.5 ? { kind: 'int' } : { kind: 'str' }
    const pick = Math.floor(rand() * 12)
    switch (pick) {
      case 0:
        return { kind: 'set', elem: genDesc(rand, depth - 1, true) }
      case 1:
        return {
          kind: 'keyed',
          field: 'id',
          row: genDesc(rand, depth - 1, true),
          structured: rand() < 0.35,
        }
      case 2: {
        if (!allowOption) return { kind: 'set', elem: { kind: 'int' } }
        let inner = genDesc(rand, depth - 1, false)
        while (admitsNullishOrOption(inner)) inner = genDesc(rand, depth - 1, false)
        return { kind: 'option', inner }
      }
      case 3: {
        let inner = genDesc(rand, depth - 1, false)
        while (admitsNullishOrOption(inner)) inner = genDesc(rand, depth - 1, false)
        return { kind: 'nullable', inner }
      }
      case 4:
        return {
          kind: 'tuple',
          left: genDesc(rand, depth - 1, true),
          right: genDesc(rand, depth - 1, true),
        }
      case 5:
        return { kind: 'array', elem: genDesc(rand, depth - 1, false) }
      case 6: {
        const modes = [
          'none',
          'optional',
          'optionalKey',
          'optionalOption',
          'optionalKeyOption',
        ] as const
        const optMode = modes[Math.floor(rand() * modes.length)]!
        let optInner = genDesc(rand, depth - 1, false)
        while (admitsNullishOrOption(optInner)) optInner = genDesc(rand, depth - 1, false)
        return {
          kind: 'struct',
          inner: genDesc(rand, depth - 1, true),
          optMode,
          optInner,
        }
      }
      case 7:
        return { kind: 'record', value: genDesc(rand, depth - 1, true) }
      case 8: {
        let inner = genDesc(rand, depth - 1, false)
        while (inner.kind === 'str' || inner.kind === 'unionStr' || admitsNullishOrOption(inner)) {
          inner = genDesc(rand, depth - 1, false)
        }
        return { kind: 'unionStr', inner }
      }
      case 9: {
        let inner = genDesc(rand, depth - 1, false)
        while (admitsNullishOrOption(inner)) inner = genDesc(rand, depth - 1, false)
        return { kind: 'unionOpen', inner, openKind: rand() < 0.5 ? 'unknown' : 'any' }
      }
      case 10:
        return {
          kind: 'tagged',
          left: genDesc(rand, depth - 1, true),
          right: genDesc(rand, depth - 1, true),
        }
      default:
        return { kind: 'set', elem: { kind: 'int' } }
    }
  }

  const genValue = (
    d: Desc,
    rand: () => number,
    variant: number,
  ): { readonly held: unknown; readonly plain: unknown } => {
    switch (d.kind) {
      case 'int': {
        const n = variant * 10 + Math.floor(rand() * 9)
        return { held: n, plain: n }
      }
      case 'str': {
        const s = `s${variant}_${Math.floor(rand() * 9)}`
        return { held: s, plain: s }
      }
      case 'set': {
        const v1 = genValue(d.elem, rand, variant)
        const v2 = genValue(d.elem, rand, variant + 1)
        return { held: new Set([v1.held, v2.held]), plain: [v1.plain, v2.plain] }
      }
      case 'keyed': {
        const v1 = genValue(d.row, rand, variant)
        const v2 = genValue(d.row, rand, variant + 1)
        if (d.structured) {
          const Row = Schema.Struct({ id: Text.wellFormed, k2: Schema.Int, v: schemaOfDesc(d.row) })
          const KeyedS = Arr.keyed(
            Row,
            Key.by(e => [e.id, e.k2]),
          )
          const heldRows = [
            { id: `k${variant}a`, k2: 1, v: v1.held },
            { id: `k${variant}b`, k2: 2, v: v2.held },
          ]
          const plainRows = [
            { id: `k${variant}a`, k2: 1, v: v1.plain },
            { id: `k${variant}b`, k2: 2, v: v2.plain },
          ]
          return { held: Keyed.make(KeyedS, heldRows), plain: plainRows }
        }
        const Row = Schema.Struct({ id: Text.wellFormed, v: schemaOfDesc(d.row) })
        const KeyedS = Arr.keyed(Row, e => e.id)
        const heldRows = [
          { id: `k${variant}a`, v: v1.held },
          { id: `k${variant}b`, v: v2.held },
        ]
        const plainRows = [
          { id: `k${variant}a`, v: v1.plain },
          { id: `k${variant}b`, v: v2.plain },
        ]
        return { held: Keyed.make(KeyedS, heldRows), plain: plainRows }
      }
      case 'option': {
        if (variant % 3 === 0) return { held: Option.none(), plain: null }
        const inner = genValue(d.inner, rand, variant)
        return { held: Option.some(inner.held), plain: inner.plain }
      }
      case 'nullable': {
        if (variant % 3 === 0) return { held: null, plain: null }
        return genValue(d.inner, rand, variant)
      }
      case 'tuple': {
        const l = genValue(d.left, rand, variant)
        const r = genValue(d.right, rand, variant + 1)
        return { held: [l.held, r.held], plain: [l.plain, r.plain] }
      }
      case 'array': {
        const e = genValue(d.elem, rand, variant)
        return { held: [e.held], plain: [e.plain] }
      }
      case 'struct': {
        const v = genValue(d.inner, rand, variant)
        if (d.optMode === 'none') {
          return { held: { a: variant, v: v.held }, plain: { a: variant, v: v.plain } }
        }
        const opt = genValue(d.optInner, rand, variant + 1)
        if (d.optMode === 'optionalOption' || d.optMode === 'optionalKeyOption') {
          const isNone = variant % 3 === 0
          return {
            held: { a: variant, v: v.held, opt: isNone ? Option.none() : Option.some(opt.held) },
            plain: { a: variant, v: v.plain, opt: isNone ? null : opt.plain },
          }
        }
        return {
          held: { a: variant, v: v.held, opt: opt.held },
          plain: { a: variant, v: v.plain, opt: opt.plain },
        }
      }
      case 'record': {
        const v = genValue(d.value, rand, variant)
        return { held: { r1: v.held }, plain: { r1: v.plain } }
      }
      case 'unionStr': {
        if (variant % 3 === 0) return { held: `txt${variant}`, plain: `txt${variant}` }
        return genValue(d.inner, rand, variant)
      }
      case 'unionOpen': {
        if (variant % 4 === 0) return { held: `open${variant}`, plain: `open${variant}` }
        return genValue(d.inner, rand, variant)
      }
      case 'tagged': {
        if (variant % 2 === 0) {
          const l = genValue(d.left, rand, variant)
          return { held: { _tag: 'A', v: l.held }, plain: { _tag: 'A', v: l.plain } }
        }
        const r = genValue(d.right, rand, variant)
        return { held: { _tag: 'B', v: r.held }, plain: { _tag: 'B', v: r.plain } }
      }
    }
  }

  const propOf = (obj: unknown, key: string): unknown =>
    typeof obj === 'object' && obj !== null && Object.hasOwn(obj, key)
      ? Reflect.get(obj, key)
      : undefined

  const assertHeldForms = (d: Desc, value: unknown): void => {
    switch (d.kind) {
      case 'int':
      case 'str':
        return
      case 'set':
        expect(value).toBeInstanceOf(Set)
        if (value instanceof Set) {
          for (const item of value) assertHeldForms(d.elem, item)
        }
        return
      case 'keyed':
        expect(Keyed.isKeyed(value)).toBe(true)
        if (Keyed.isKeyed(value)) {
          for (const row of Keyed.toArray(value)) {
            assertHeldForms(d.row, propOf(row, 'v'))
          }
        }
        return
      case 'option':
        expect(Option.isOption(value)).toBe(true)
        if (Option.isOption(value) && Option.isSome(value)) {
          assertHeldForms(d.inner, value.value)
        }
        return
      case 'nullable':
        if (value !== null) assertHeldForms(d.inner, value)
        return
      case 'tuple':
        expect(Array.isArray(value)).toBe(true)
        if (Array.isArray(value)) {
          assertHeldForms(d.left, value[0])
          assertHeldForms(d.right, value[1])
        }
        return
      case 'array':
        expect(Array.isArray(value)).toBe(true)
        if (Array.isArray(value)) {
          for (const el of value) assertHeldForms(d.elem, el)
        }
        return
      case 'struct': {
        expect(typeof value === 'object' && value !== null).toBe(true)
        assertHeldForms(d.inner, propOf(value, 'v'))
        if (typeof value === 'object' && value !== null && Object.hasOwn(value, 'opt')) {
          const optVal = Reflect.get(value, 'opt')
          if (optVal !== undefined) {
            if (d.optMode === 'optionalOption' || d.optMode === 'optionalKeyOption') {
              expect(Option.isOption(optVal)).toBe(true)
              if (Option.isOption(optVal) && Option.isSome(optVal)) {
                assertHeldForms(d.optInner, optVal.value)
              }
            } else if (d.optMode !== 'none') {
              assertHeldForms(d.optInner, optVal)
            }
          }
        }
        return
      }
      case 'record': {
        expect(typeof value === 'object' && value !== null).toBe(true)
        if (typeof value === 'object' && value !== null) {
          for (const k of Object.keys(value)) assertHeldForms(d.value, Reflect.get(value, k))
        }
        return
      }
      case 'unionStr':
        if (typeof value !== 'string') assertHeldForms(d.inner, value)
        return
      case 'unionOpen':
        if (typeof value !== 'string') assertHeldForms(d.inner, value)
        return
      case 'tagged': {
        const tag = propOf(value, '_tag')
        if (tag === 'A') assertHeldForms(d.left, propOf(value, 'v'))
        else if (tag === 'B') assertHeldForms(d.right, propOf(value, 'v'))
        return
      }
    }
  }

  it('preserves Schema.is and all nested held forms across 600+ seeded generated cases', () => {
    const rand = mulberry32(0x20261206)
    let cases = 0

    for (let i = 0; i < 64; i++) {
      const desc = genDesc(rand, 2, true)
      const S = schemaOfDesc(desc)
      const val1 = genValue(desc, rand, 1)
      const val2 = genValue(desc, rand, 2)

      expect(Schema.is(S)(val1.held)).toBe(true)
      expect(Schema.is(S)(val2.held)).toBe(true)

      const WrapRow = Schema.Struct({ tag: Schema.Int, v: S })
      const ExtraRow = Schema.Struct({ extra: Schema.Int })
      const PatchRow = Schema.Struct({ id: Text.wellFormed, v: S })
      const Env = Schema.Struct({
        row: WrapRow,
        extra: ExtraRow,
        next: S,
        list: Schema.Array(S),
        patchRows: Schema.Array(PatchRow),
      })
      const E = Path.from(Env)
      const env = {
        row: { tag: 1, v: val1.held },
        extra: { extra: 7 },
        next: val2.held,
        list: [val1.held],
        patchRows: [{ id: 'p1', v: val1.held }],
      }

      // 1. Rec.make (from plain literal)
      const made = Expr.evaluate(
        Rec.make(WrapRow, { tag: 2, v: Build.wrap(Node.Lit({ value: val2.plain })) }),
        env,
      )
      expect(Schema.is(WrapRow)(made)).toBe(true)
      assertHeldForms(desc, propOf(made, 'v'))
      cases++

      // 2. Rec.with (untouched v field + updated v field)
      const withSibling = Expr.evaluate(Rec.with(E.row, { tag: 3 }), env)
      expect(Schema.is(WrapRow)(withSibling)).toBe(true)
      assertHeldForms(desc, propOf(withSibling, 'v'))
      cases++

      const withReplaced = Expr.evaluate(Rec.with(E.row, { v: Build.wrap(E.next.node) }), env)
      expect(Schema.is(WrapRow)(withReplaced)).toBe(true)
      assertHeldForms(desc, propOf(withReplaced, 'v'))
      cases++

      // 3. Rec.pick
      const picked = Expr.evaluate(
        Rec.pick(E.row, r => [r.v]),
        env,
      )
      assertHeldForms(desc, propOf(picked, 'v'))
      cases++

      // 4. Rec.omit
      const omitted = Expr.evaluate(
        Rec.omit(E.row, r => [r.tag]),
        env,
      )
      assertHeldForms(desc, propOf(omitted, 'v'))
      cases++

      // 5. Rec.merge
      const merged = Expr.evaluate(Rec.merge(E.row, E.extra), env)
      assertHeldForms(desc, propOf(merged, 'v'))
      cases++

      // 6. Arr.with (skip direct Option elements which Arr.with intentionally refuses at build time)
      if (desc.kind !== 'option') {
        const arrWith = Expr.evaluate(Arr.with(E.list, 0, Build.wrap(E.next.node)), env)
        expect(Schema.is(Schema.Array(S))(arrWith)).toBe(true)
        assertHeldForms(desc, Array.isArray(arrWith) ? arrWith[0] : undefined)
        cases++
      }

      // 7. arr.append
      const appended = Build.evalNode(
        Node.Call({ op: Arr.appendOp, args: [E.list.node, E.next.node] }),
        env,
      )
      expect(Schema.is(Schema.Array(S))(appended)).toBe(true)
      assertHeldForms(desc, Array.isArray(appended) ? appended[1] : undefined)
      cases++

      // 8. patchFold
      const patched = Build.evalNode(
        Node.Rows({
          fold: patchFold,
          over: Node.RowsOver.List({ list: E.patchRows.node }),
          where: Option.none(),
          value: Option.none(),
          set: [['v', E.next.node]],
          binder: Node.binder(),
        }),
        env,
      )
      expect(Schema.is(Schema.Array(PatchRow))(patched)).toBe(true)
      assertHeldForms(desc, propOf(Array.isArray(patched) ? patched[0] : undefined, 'v'))
      cases++

      // 9. Path.set (setting E.row.v from plain value)
      const setRes = Path.set(E.row.v, env, val2.plain)
      expect(Schema.is(WrapRow)(setRes.row)).toBe(true)
      assertHeldForms(desc, propOf(setRes.row, 'v'))
      cases++
    }

    expect(cases).toBeGreaterThanOrEqual(600)
  })
})
