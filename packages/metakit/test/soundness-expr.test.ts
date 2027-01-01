/**
 * Regression tests for Highs H5–H15 of the 2026-12-06 expression core
 * soundness pass (`docs/design/metakit/probes/soundness-expr-2026-12-06.md`).
 * (H1–H4 are covered in `soundness-expr-h1-4.test.ts`.)
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Path, Rec, Sets, Transition } from '../src/index.js'
import * as Build from '../src/build.js'
import { Text } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { evaluateWith } from '../src/ops/eval.js'
import { keepFold, patchFold } from '../src/ops/folds.js'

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
// H5: Set canonicalization does not depend on process-global hook registration
// ---------------------------------------------------------------------------
describe('H5: readHeld, readHeldPath, textIdentity and Eq.is canonicalize Sets without Sets.of()', () => {
  it('canonicalizes Sets identically in a fresh module graph before Sets.of is ever called', async () => {
    vi.resetModules()
    const freshText = await import('../src/nodeText.js')
    const freshEq = await import('../src/ops/eq.js')
    const freshEval = await import('../src/ops/eval.js')
    const freshNode = await import('../src/node.js')
    const freshPath = await import('../src/path.js')

    expect(freshText.readHeld(new Set([2, 1]))).toEqual([1, 2])
    expect(freshText.readHeldPath({ s: new Set([2, 1]) }, ['s'])).toEqual([1, 2])
    expect(freshText.readHeld(new Set(['\uD800', '\uFFFD']))).toEqual(['\uFFFD'])
    expect(freshText.textIdentity(new Set([2, 1]))).toEqual([1, 2])

    const eqNode = freshNode.Call({
      op: freshEq.isOp,
      args: [freshPath.nodeOf(freshPath.make(['a'])), freshPath.nodeOf(freshPath.make(['b']))],
    })
    expect(
      freshEval.evalNode(eqNode, {
        a: new Set([1, 2]),
        b: new Set([2, 1]),
      }),
    ).toBe(true)
    expect(
      freshEval.evalNode(eqNode, {
        a: new Set(['\uD800', '\uFFFD']),
        b: new Set(['\uFFFD']),
      }),
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H6: Rec.make, Rec.with, Rec.pick, Rec.omit, Rec.merge preserve Sets.of & Arr.keyed
// ---------------------------------------------------------------------------
describe('H6: Rec.* gives plain values, and their write holds sets, keyed lists and Options', () => {
  const Item = Schema.Struct({ id: Text.wellFormed })
  const Items = Arr.keyed(Item, e => e.id)
  const Row = Schema.Struct({
    name: Text.wellFormed,
    tags: Sets.of(Schema.Int),
    optTags: Schema.Option(Sets.of(Schema.Int)),
    nullTags: Schema.NullOr(Sets.of(Schema.Int)),
    optKeyTags: Schema.optionalKey(Sets.of(Schema.Int)),
    items: Items,
    optItems: Schema.Option(Items),
  })
  const Other = Schema.Struct({ extra: Schema.Int })
  const { name: _, ...unnamed } = Row.fields
  const targets = {
    row: Row,
    picked: Schema.Struct({
      tags: Row.fields.tags,
      optTags: Row.fields.optTags,
      items: Row.fields.items,
    }),
    omitted: Schema.Struct(unnamed),
    merged: Schema.Struct({ ...Row.fields, ...Other.fields }),
  }
  const State = Schema.Struct({
    row: Row,
    other: Other,
    picked: Schema.NullOr(targets.picked),
    omitted: Schema.NullOr(targets.omitted),
    merged: Schema.NullOr(targets.merged),
  })
  const row: typeof Row.Type = {
    name: 'a',
    tags: new Set([3, 1]),
    optTags: Option.some(new Set([5, 2])),
    nullTags: new Set([4, 2]),
    optKeyTags: new Set([9, 7]),
    items: Keyed.make(Items, [{ id: 'x' }]),
    optItems: Option.some(Keyed.make(Items, [{ id: 'y' }])),
  }
  const state = { row, other: { extra: 42 }, picked: null, omitted: null, merged: null }
  const $ = Path.from(State)
  const { name, ...rest } = {
    name: 'a',
    tags: [1, 3],
    optTags: [2, 5],
    nullTags: [2, 4],
    optKeyTags: [7, 9],
    items: [{ id: 'x' }],
    optItems: [{ id: 'y' }],
  }
  const { name: _name, ...unnamedRow } = row
  const NoInput = Schema.Struct({})

  it('Rec.with', () => {
    expect(Expr.evaluate(Rec.with($.row, { name: 'b' }), state)).toStrictEqual({
      name: 'b',
      ...rest,
    })
    const rename = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state: at }) => [Transition.set(at.row, Rec.with(at.row, { name: 'b' }))],
    })
    expect(Result.getOrThrow(Transition.step(rename, state, {})).state).toStrictEqual({
      ...state,
      row: { ...row, name: 'b' },
    })

    const given = {
      tags: [8, 4, 8],
      optTags: null,
      nullTags: null,
      optKeyTags: null,
      items: [{ id: 'z' }],
      optItems: [{ id: 'w' }],
    }
    expect(Expr.evaluate(Rec.with($.row, given), state)).toStrictEqual({
      name,
      ...given,
      tags: [4, 8],
    })
    const replace = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state: at }) => [Transition.set(at.row, Rec.with(at.row, given))],
    })
    expect(Result.getOrThrow(Transition.step(replace, state, {})).state.row).toStrictEqual({
      name,
      tags: new Set([4, 8]),
      optTags: Option.none(),
      nullTags: null,
      items: Keyed.make(Items, [{ id: 'z' }]),
      optItems: Option.some(Keyed.make(Items, [{ id: 'w' }])),
    })
  })

  it('Rec.pick, Rec.omit and Rec.merge', () => {
    const { tags, optTags, items } = rest
    expect(
      Expr.evaluate(
        Rec.pick($.row, r => [r.tags, r.optTags, r.items]),
        state,
      ),
    ).toStrictEqual({ tags, optTags, items })
    expect(
      Expr.evaluate(
        Rec.omit($.row, r => [r.name]),
        state,
      ),
    ).toStrictEqual(rest)
    expect(Expr.evaluate(Rec.merge($.row, $.other), state)).toStrictEqual({
      name,
      ...rest,
      extra: 42,
    })

    const write = Transition.make({
      state: State,
      input: NoInput,
      apply: ({ state: at }) => [
        Transition.set(
          at.picked,
          Rec.pick(at.row, r => [r.tags, r.optTags, r.items]),
        ),
        Transition.set(
          at.omitted,
          Rec.omit(at.row, r => [r.name]),
        ),
        Transition.set(at.merged, Rec.merge(at.row, at.other)),
      ],
    })
    const after = Result.getOrThrow(Transition.step(write, state, {})).state
    expect(after).toStrictEqual({
      ...state,
      picked: { tags: row.tags, optTags: row.optTags, items: row.items },
      omitted: unnamedRow,
      merged: { ...row, extra: 42 },
    })
    expect(Schema.is(State)(after)).toBe(true)
  })

  it('Rec.make, whose sets are their members in order and whose rows may repeat a key until they are written', () => {
    const fields = {
      name: 'b',
      tags: [3, 1, 3],
      optTags: [5, 2],
      nullTags: [6],
      optItems: [{ id: 'z' }],
    }
    const make = (items: ReadonlyArray<typeof Item.Type>) => Rec.make(Row, { ...fields, items })
    const write = (items: ReadonlyArray<typeof Item.Type>) =>
      Transition.step(
        Transition.make({
          state: State,
          input: NoInput,
          apply: ({ state: at }) => [Transition.set(at.row, make(items))],
        }),
        state,
        {},
      )
    const apart = [{ id: 'x' }, { id: 'y' }]
    expect(Expr.evaluate(make(apart), {})).toStrictEqual({
      ...fields,
      tags: [1, 3],
      optTags: [2, 5],
      items: apart,
      optKeyTags: null,
    })
    expect(Result.getOrThrow(write(apart)).state.row).toStrictEqual({
      name: 'b',
      tags: new Set([1, 3]),
      optTags: Option.some(new Set([2, 5])),
      nullTags: new Set([6]),
      items: Keyed.make(Items, apart),
      optItems: Option.some(Keyed.make(Items, [{ id: 'z' }])),
    })
    const twice = [{ id: 'x' }, { id: 'x' }]
    expect(Expr.evaluate(make(twice), {}).items).toStrictEqual(twice)
    expect(Result.isFailure(write(twice))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H7: patchFold gives plain rows; an own "__proto__" stays a field
// ---------------------------------------------------------------------------
describe('H7: patchFold gives plain rows, with an own "__proto__"', () => {
  it('gives the values it sets as they are, and "__proto__" as an own field', () => {
    const Sub = Schema.Struct({ id: Text.wellFormed })
    const SubK = Arr.keyed(Sub, e => e.id)
    const row = {
      id: 'r1',
      tags: new Set(['a']),
      optTags: Option.some(new Set(['x'])),
      optSub: Option.some(Keyed.make(SubK, [{ id: 's1' }])),
    }
    const pNode = Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: Path.nodeOf(Path.make(['rows'])) }),
      where: Option.some(Node.Lit({ value: true })),
      value: Option.none(),
      set: [
        ['tags', Node.Lit({ value: ['a', 'b'] })],
        ['optTags', Node.Lit({ value: ['x', 'y'] })],
        ['optSub', Node.Lit({ value: [{ id: 's1' }, { id: 's2' }] })],
        ['__proto__', Node.Lit({ value: { polluted: true } })],
      ],
      binder: Node.binder(),
    })
    const out = Build.evalNode(pNode, { rows: [row] })
    expect(Array.isArray(out)).toBe(true)
    if (Array.isArray(out)) {
      const r0: Record<string, unknown> = out[0]
      expect(r0['tags']).toStrictEqual(['a', 'b'])
      expect(r0['optTags']).toStrictEqual(['x', 'y'])
      expect(r0['optSub']).toStrictEqual([{ id: 's1' }, { id: 's2' }])
      expect(Object.hasOwn(r0, '__proto__')).toBe(true)
      expect(Object.getPrototypeOf(r0)).toBe(Object.prototype)
      expect(r0['polluted']).toBeUndefined()
    }
  })

  it('gives what is inside a set or an Option as it is read', () => {
    const Row = Schema.Struct({
      tags: Sets.of(Schema.Struct({ o: Schema.Option(Schema.Int) })),
      opt: Schema.Option(Schema.Struct({ t: Sets.of(Schema.Int) })),
    })
    const State = Schema.Struct({ rows: Schema.Array(Row) })
    const patched = Node.Rows({
      fold: patchFold,
      over: Node.RowsOver.List({ list: Path.nodeOf(Path.from(State).rows) }),
      where: Option.some(Node.Lit({ value: true })),
      value: Option.none(),
      set: [
        ['tags', Node.Lit({ value: [{ o: 1 }] })],
        ['opt', Node.Lit({ value: { t: [1] } })],
      ],
      binder: Node.binder(),
    })
    const rows = [{ tags: new Set(), opt: Option.some({ t: new Set() }) }]
    expect(Build.evalNode(patched, { rows })).toStrictEqual([{ tags: [{ o: 1 }], opt: { t: [1] } }])
    // A step takes the same patch as stored rows, before a term would open the fields.
    expect(evaluateWith()(patched, { rows }, 'state')).toStrictEqual([
      { tags: new Set([{ o: Option.some(1) }]), opt: Option.some({ t: new Set([1]) }) },
    ])
  })
})

// ---------------------------------------------------------------------------
// H8: pinOf / structuredPin rejects non-boolean cannotRefuse conjuncts
// ---------------------------------------------------------------------------
describe('H8: Keyed folds agree with plain arrays on non-boolean cannotRefuse conjuncts in bool.and', () => {
  it('scalar Keyed does not pin when a sibling conjunct has non-boolean kind', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
    const K = Arr.keyed(Row, e => e.id)
    const rows = [{ id: 'b', n: 2 }]
    const keyed = Keyed.make(K, rows)
    const binder = Node.binder()
    const each = Path.accessor<unknown, typeof Row.Type>([], Option.some(Row.ast), {
      binder,
      open: () => true,
      name: 't',
    })
    const where = Node.Call({
      op: Bool.andOp,
      args: [
        Node.Call({ op: Eq.isOp, args: [Path.nodeOf(each.id), Node.Lit({ value: 'a' })] }),
        Path.nodeOf(each.n),
      ],
    })
    const fold = Node.Rows({
      fold: keepFold,
      over: Node.RowsOver.List({ list: Path.nodeOf(Path.make(['rows'])) }),
      where: Option.some(where),
      value: Option.none(),
      set: [],
      binder,
    })

    const plainOut = Build.evalNode(fold, { rows })
    const keyedOut = Build.evalNode(fold, { rows: keyed })
    expectNodeRefusal(plainOut, 'ill-typed')
    expectNodeRefusal(keyedOut, 'ill-typed')
  })

  it('structured Keyed does not pin when an unpinned conjunct has non-boolean kind', () => {
    const Row = Schema.Struct({ a: Text.wellFormed, b: Schema.Int, n: Schema.Int })
    const K = Arr.keyed(
      Row,
      Key.by(e => [e.a, e.b]),
    )
    const rows = [{ a: 'x', b: 2, n: 9 }]
    const keyed = Keyed.make(K, rows)
    const binder = Node.binder()
    const each = Path.accessor<unknown, typeof Row.Type>([], Option.some(Row.ast), {
      binder,
      open: () => true,
      name: 't',
    })
    const where = Node.Call({
      op: Bool.andOp,
      args: [
        Node.Call({
          op: Bool.andOp,
          args: [
            Node.Call({ op: Eq.isOp, args: [Path.nodeOf(each.a), Node.Lit({ value: 'y' })] }),
            Node.Call({ op: Eq.isOp, args: [Path.nodeOf(each.b), Node.Lit({ value: 1 })] }),
          ],
        }),
        Path.nodeOf(each.n),
      ],
    })
    const fold = Node.Rows({
      fold: keepFold,
      over: Node.RowsOver.List({ list: Path.nodeOf(Path.make(['rows'])) }),
      where: Option.some(where),
      value: Option.none(),
      set: [],
      binder,
    })

    const plainOut = Build.evalNode(fold, { rows })
    const keyedOut = Build.evalNode(fold, { rows: keyed })
    expectNodeRefusal(plainOut, 'ill-typed')
    expectNodeRefusal(keyedOut, 'ill-typed')
  })
})

// ---------------------------------------------------------------------------
// H9: Key.order supports Schema.Union containing Schema.suspend
// ---------------------------------------------------------------------------
describe('H9: Key.order agrees with Key.admit on Schema.Union containing Schema.suspend', () => {
  it('orders a top-level union with Schema.suspend', () => {
    const S = Schema.Union([Schema.suspend(() => Schema.Int), Schema.Literal(1)])
    expect(Result.isSuccess(Key.admit(S))).toBe(true)
    const order = Key.order(S)
    expect(order(1, 2)).toBe(-1)
    expect(order(2, 1)).toBe(1)
    expect(order(1, 1)).toBe(0)
  })

  it('orders structs and tuples containing a suspended union', () => {
    const SuspendedText = Schema.Union([Schema.suspend(() => Text.wellFormed), Schema.Literal('a')])
    const StructKey = Schema.Struct({ s: SuspendedText, n: Schema.Int })
    expect(Result.isSuccess(Key.admit(StructKey))).toBe(true)
    const structOrder = Key.order(StructKey)
    expect(structOrder({ s: 'a', n: 2 }, { s: 'b', n: 1 })).toBe(-1)
    expect(structOrder({ s: 'a', n: 1 }, { s: 'a', n: 2 })).toBe(-1)
    expect(structOrder({ s: 'a', n: 1 }, { s: 'a', n: 1 })).toBe(0)

    const TupleKey = Schema.Tuple([SuspendedText, Schema.Boolean])
    expect(Result.isSuccess(Key.admit(TupleKey))).toBe(true)
    const tupleOrder = Key.order(TupleKey)
    expect(tupleOrder(['a', false], ['a', true])).toBe(-1)
    expect(tupleOrder(['\uE000', false], ['\u{1F600}', false])).toBe(-1)
  })
})

// ---------------------------------------------------------------------------
// H10: Key.encodeSegments rejects excess properties
// ---------------------------------------------------------------------------
describe('H10: Key.encodeSegments refuses excess properties like Key.encode and Key.encodeJson', () => {
  it('throws InvalidKey on top-level and nested excess properties', () => {
    const S = Schema.Struct({ a: Schema.Int, b: Text.wellFormed })
    const raw = { a: 1, b: 'x', extra: 2 }
    const withExtra: typeof S.Type = raw
    expect(() => Key.encode(S)(withExtra)).toThrow(Key.InvalidKey)
    expect(() => Key.encodeJson(S)(withExtra)).toThrow(Key.InvalidKey)
    expect(() => Key.encodeSegments(S)(withExtra)).toThrow(Key.InvalidKey)
    expect(Key.encodeSegments(S)({ a: 1, b: 'x' })).toEqual(['1', 'x'])

    const Nested = Schema.Struct({ inner: S, ok: Schema.Boolean })
    const nestedRaw = { inner: raw, ok: true }
    const nestedWithExtra: typeof Nested.Type = nestedRaw
    expect(() => Key.encodeSegments(Nested)(nestedWithExtra)).toThrow(Key.InvalidKey)
  })
})

// ---------------------------------------------------------------------------
// H11: arr.has unwraps Option elements through readHeld
// ---------------------------------------------------------------------------
describe('H11: arr.has unwraps Option elements through readHeld', () => {
  it('finds Option.some values, ignores Option.none, and refuses NUL/NaN inside Option.some', () => {
    const S = Schema.Struct({
      opts: Schema.Array(Schema.Option(Schema.Int)),
      strOpts: Schema.Array(Schema.Option(Schema.String)),
      numOpts: Schema.Array(Schema.Option(Schema.Number)),
    })
    const $ = Path.from(S)
    const env = {
      opts: [Option.some(5), Option.none()],
      strOpts: [Option.some('\uD800'), Option.none()],
      numOpts: [Option.some(-0), Option.none()],
    }

    expect(
      Build.evalNode(
        Node.Call({ op: Arr.hasOp, args: [Path.nodeOf($.opts), Node.Lit({ value: 5 })] }),
        env,
      ),
    ).toBe(true)
    expect(
      Build.evalNode(
        Node.Call({ op: Arr.hasOp, args: [Path.nodeOf($.opts), Node.Lit({ value: 9 })] }),
        env,
      ),
    ).toBe(false)
    expect(
      Build.evalNode(
        Node.Call({ op: Arr.hasOp, args: [Path.nodeOf($.strOpts), Node.Lit({ value: '\uFFFD' })] }),
        env,
      ),
    ).toBe(true)
    expect(
      Build.evalNode(
        Node.Call({ op: Arr.hasOp, args: [Path.nodeOf($.numOpts), Node.Lit({ value: 0 })] }),
        env,
      ),
    ).toBe(true)

    expectNodeRefusal(
      Build.evalNode(
        Node.Call({ op: Arr.hasOp, args: [Path.nodeOf($.strOpts), Node.Lit({ value: 'a' })] }),
        {
          ...env,
          strOpts: [Option.some('bad\u0000')],
        },
      ),
      'unportable',
    )
    expectNodeRefusal(
      Build.evalNode(
        Node.Call({ op: Arr.hasOp, args: [Path.nodeOf($.numOpts), Node.Lit({ value: 1 })] }),
        {
          ...env,
          numOpts: [Option.some(Number.NaN)],
        },
      ),
      'non-finite',
    )
  })
})

// ---------------------------------------------------------------------------
// H12: Path.get normalizes -0 -> 0, undefined -> null, and Set via readHeld
// ---------------------------------------------------------------------------
describe('H12: Path.get routes logical reads through readHeld', () => {
  it('returns 0 for -0 and null for undefined on schema-backed paths', () => {
    const S = Schema.Struct({
      n: Schema.Number,
      u: Schema.optional(Schema.Int),
      optNeg: Schema.Option(Schema.Number),
      unionSet: Schema.Union([Sets.of(Schema.Int), Schema.String]),
    })
    const $ = Path.from(S)
    const env: typeof S.Type = {
      n: -0,
      u: undefined,
      optNeg: Option.some(-0),
      unionSet: new Set([3, 1]),
    }

    const gotN = Path.get($.n, env)
    expect(Option.isSome(gotN) && Object.is(gotN.value, 0)).toBe(true)

    const gotU = Path.get($.u, env)
    expect(gotU).toEqual(Option.some(null))

    const gotOptNeg = Path.get($.optNeg, env)
    expect(Option.isSome(gotOptNeg) && Object.is(gotOptNeg.value, 0)).toBe(true)

    const gotUnionSet = Path.get($.unionSet, env)
    expect(gotUnionSet).toEqual(Option.some([1, 3]))
  })
})

// ---------------------------------------------------------------------------
// H13: eq.in treats sparse array holes as null
// ---------------------------------------------------------------------------
describe('H13: eq.in treats sparse array holes as null, matching eq.among and Rows', () => {
  // The operator's own rule, over a list it is handed: a hole is null.
  it('matches null against a hole in a sparse array', () => {
    const sparse: Array<number> = []
    sparse[1] = 5
    const { inOp } = Eq
    const given = (value: number | null) => Build.applyCallOp(inOp, [value, sparse], [])
    expect([given(null), given(5), given(99)]).toEqual([true, true, false])
  })

  // Reading the environment, a sparse array is no value: the read refuses it (rule 35's walk, as
  // the literal domain refuses a sparse array), before the operator sees it.
  it('refuses a sparse array the environment holds, where it is read', () => {
    const sparse: Array<number> = []
    sparse[1] = 5
    expect(
      Build.evalNode(
        Node.Call({
          op: Eq.inOp,
          args: [Node.Lit({ value: null }), Path.nodeOf(Path.make(['xs']))],
        }),
        { xs: sparse },
      ),
    ).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'path' })
  })
})

// ---------------------------------------------------------------------------
// H14: arr.move screens fractional toIndex before null
// ---------------------------------------------------------------------------
describe('H14: arr.move refuses fractional toIndex before null list or null keyValue', () => {
  it('returns ill-typed when held is null or keyValue is null and toIndex is fractional', () => {
    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: null }),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: 'a' }),
            Node.Lit({ value: 1.5 }),
          ],
        }),
        {},
      ),
      'ill-typed',
    )
    expectNodeRefusal(
      Build.evalNode(
        Node.Call({
          op: Arr.moveOp,
          args: [
            Node.Lit({ value: [{ id: 'a' }] }),
            Node.Lit({ value: 'id' }),
            Node.Lit({ value: null }),
            Node.Lit({ value: 1.5 }),
          ],
        }),
        {},
      ),
      'ill-typed',
    )
  })
})

// ---------------------------------------------------------------------------
// H15: Path.forEnv handles "__proto__" slice without prototype corruption
// ---------------------------------------------------------------------------
describe('H15: Path.forEnv defines "__proto__" as an own property without mutating prototype', () => {
  it('keeps Object.prototype intact and exposes "__proto__" as an own property', () => {
    const shape: Record<string, Schema.Top> = Object.defineProperty({}, '__proto__', {
      value: Schema.Int,
      enumerable: true,
    })
    const env = Path.forEnv(shape)
    expect(Object.hasOwn(env, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(env)).toBe(Object.prototype)
    expect(Path.segmentsOf(env['__proto__']!)).toEqual(['__proto__'])
  })
})
