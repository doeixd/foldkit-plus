/**
 * Row 296 (`#904`), Step 2: the logical domain at ingress & well-formed text
 * (Decisions 3 & 4).
 *
 * Covers:
 * - `logicalDomain.ts` (`toLogicalValue`, `readOwnEnumerableField`, `wellFormedText`)
 * - `literal()` / `Expr.lit` hardening (`ops/core.ts`)
 * - `rec.get` own-enumerable + well-formed key lookup (`ops/recGet.ts`)
 * - Schema-free `Path` reads and `Opaque` results (`ops/eval.ts`, `Interpreter.prepare`)
 * - Undeclared & declared `ForeignOp` results (`ops/foreignCall.ts`)
 *
 * `pnpm mutate packages/metakit/test/row296-step2-ingress.mutations.ts`
 */
import { BigDecimal, DateTime, Duration, HashSet, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Path, Rec, Transition } from '@doeixd/metakit'
import { evalNode } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import { toLogicalValue, wellFormedText } from '../src/logicalDomain.js'
import { EMPTY_FOREIGN } from '../src/implementationTable.js'
import { made } from '../src/made.js'
import { implementationOf } from '../src/ops/foreignCall.js'
import { isLogicalValue } from './support/logicalOracle.js'

class CustomBox {
  constructor(readonly value: number) {}
}

class CustomArray extends Array<number> {}

const hiddenPropRecord = (): Record<string, unknown> => {
  const rec: Record<string, unknown> = {}
  Object.defineProperty(rec, 'x', { value: 2, enumerable: false, configurable: true })
  return rec
}

const symbolPropRecord = (): Record<PropertyKey, unknown> => ({ a: 1, [Symbol('s')]: 2 })

const accessorRecord = (onRead: () => void): Record<string, unknown> => {
  const rec: Record<string, unknown> = {}
  Object.defineProperty(rec, 'x', {
    enumerable: true,
    configurable: true,
    get: () => {
      onRead()
      return 1
    },
  })
  return rec
}

describe('logicalDomain.toLogicalValue (Decision 3 & 4)', () => {
  it('re-exports the exact canonical wellFormed function from Node', () => {
    expect(wellFormedText).toBe(Node.wellFormed)
    expect(wellFormedText('a\uD800b\uDC00c')).toBe('a\uFFFDb\uFFFDc')
    expect(wellFormedText('a😀b')).toBe('a😀b')
  })

  it('normalizes primitives, -0, undefined, lone surrogates, and nested structures', () => {
    expect(toLogicalValue(undefined, 'test')).toBeNull()
    expect(toLogicalValue(null, 'test')).toBeNull()
    expect(toLogicalValue(true, 'test')).toBe(true)
    expect(Object.is(toLogicalValue(-0, 'test'), 0)).toBe(true)
    expect(toLogicalValue('a\uD800b', 'test')).toBe('a\uFFFDb')

    const nested = toLogicalValue(
      {
        z: -0,
        u: undefined,
        s: '\uDC00',
        '\uD800': 'ok',
        list: [-0, undefined, '\uD83D'],
      },
      'test',
    ) as Record<string, unknown>
    expect(isLogicalValue(nested)).toBe(true)
    expect(Object.is(nested['z'], 0)).toBe(true)
    expect(nested['u']).toBeNull()
    expect(nested['s']).toBe('\uFFFD')
    expect(nested['\uFFFD']).toBe('ok')
    expect(nested['list']).toEqual([0, null, '\uFFFD'])
    expect(Object.is((nested['list'] as ReadonlyArray<unknown>)[0], 0)).toBe(true)
  })

  it('unwraps genuine Effect Options while keeping plain Option-shaped records as plain records', () => {
    expect(toLogicalValue(Option.none(), 'test')).toBeNull()
    expect(toLogicalValue(Option.some(42), 'test')).toBe(42)
    expect(toLogicalValue(Option.some('\uD800'), 'test')).toBe('\uFFFD')
    expect(toLogicalValue(Option.some(Option.some(-0)), 'test')).toBe(0)
    expect(toLogicalValue(Option.some(Option.none()), 'test')).toBeNull()

    // Plain records stay plain records (Decision 3).
    const plainSome = { _tag: 'Some', value: 1 }
    const plainNone = { _tag: 'None' }
    expect(toLogicalValue(plainSome, 'test')).toEqual({ _tag: 'Some', value: 1 })
    expect(toLogicalValue(plainNone, 'test')).toEqual({ _tag: 'None' })
  })

  it('canonicalizes Set and HashSet into sorted deduplicated lists of logical members', () => {
    expect(toLogicalValue(new Set(['b', 'a', 'b']), 'test')).toEqual(['a', 'b'])
    expect(toLogicalValue(new Set(['\uD800', '\uFFFD', 'a']), 'test')).toEqual(['a', '\uFFFD'])
    expect(
      toLogicalValue(new Set([Option.some(2), Option.none(), Option.some(1)]), 'test'),
    ).toEqual([null, 1, 2])
    expect(toLogicalValue(HashSet.make('c', 'a', 'b'), 'test')).toEqual(['a', 'b', 'c'])
    expect(toLogicalValue(HashSet.make('\uD800', '\uFFFD'), 'test')).toEqual(['\uFFFD'])

    // Set with attached own property is refused.
    const dirtySet = new Set(['a'])
    Object.defineProperty(dirtySet, 'extra', { value: 1, enumerable: true })
    expect(toLogicalValue(dirtySet, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'test',
    })
  })

  it('preserves Keyed lists when rows are logical, converts rows when needed, and refuses non-logical rows', () => {
    const PlainRow = Schema.Struct({ id: Schema.Int, label: Schema.String })
    const PlainRows = Arr.keyed(PlainRow, r => r.id)
    const logicalKeyed = Keyed.make(PlainRows, [{ id: 1, label: 'ok' }])
    expect(toLogicalValue(logicalKeyed, 'test')).toBe(logicalKeyed)

    const OptRow = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.String) })
    const OptRows = Arr.keyed(OptRow, r => r.id)
    const keyedWithOpt = Keyed.make(OptRows, [
      { id: 1, note: Option.some('hi\uD800') },
      { id: 2, note: Option.none() },
    ])
    const normalized = toLogicalValue(keyedWithOpt, 'test')
    expect(Node.isRefusal(normalized)).toBe(false)
    expect(isLogicalValue(normalized)).toBe(true)
    expect(Keyed.isKeyed(normalized) ? Keyed.toArray(normalized) : normalized).toEqual([
      { id: 1, note: 'hi\uFFFD' },
      { id: 2, note: null },
    ])

    const BadRow = Schema.Struct({ id: Schema.Int, bad: Schema.Unknown })
    const BadRows = Arr.keyed(BadRow, r => r.id)
    const keyedWithMap = Keyed.make(BadRows, [{ id: 1, bad: new Map() }])
    expect(toLogicalValue(keyedWithMap, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'test',
    })
  })

  it('preserves L2 atomic Effect/host types and refuses DateTime.Zoned and other class instances', () => {
    const d = new Date(1000)
    const re = /abc/gi
    const utc = DateTime.makeUnsafe(1000)
    const dur = Duration.seconds(5)
    const dec = BigDecimal.fromNumberUnsafe(12.34)
    expect(toLogicalValue(d, 'test')).toBe(d)
    expect(toLogicalValue(re, 'test')).toBe(re)
    expect(toLogicalValue(utc, 'test')).toBe(utc)
    expect(toLogicalValue(dur, 'test')).toBe(dur)
    expect(toLogicalValue(dec, 'test')).toBe(dec)

    const zoned = DateTime.setZoneOffset(utc, 0)
    const secret = Redacted.make('TOP_SECRET_SENTINEL')
    for (const bad of [
      zoned,
      new Map([['a', 1]]),
      new CustomBox(1),
      new CustomArray(1, 2),
      new Uint8Array([1]),
      () => 1,
      Symbol('s'),
      1n,
      secret,
    ]) {
      const res = toLogicalValue(bad, 'test')
      expect(res).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'test' })
      if (Node.isRefusal(res)) {
        expect(res.detail).not.toContain('TOP_SECRET_SENTINEL')
      }
    }
  })

  it('says which rule a refused value breaks', () => {
    const cyclic: Array<unknown> = []
    cyclic.push(cyclic)
    const define = (target: object, key: PropertyKey, descriptor: PropertyDescriptor) =>
      Object.defineProperty(target, key, { enumerable: true, ...descriptor })
    const extra = Object.assign([1], { more: 1 })
    const cases: ReadonlyArray<readonly [value: unknown, detail: string]> = [
      [cyclic, 'a value that holds itself'],
      [{ '\uD800': 1, '\uFFFD': 2 }, 'distinct keys that normalize to the same well-formed text'],
      [define({}, 'a', { value: 1, enumerable: false }), 'a record with a non-enumerable own prop'],
      [
        define([1], 0, { value: 1, enumerable: false }),
        'an array with a non-enumerable own element',
      ],
      [define({}, Symbol('s'), { value: 1 }), 'a record with a symbol-keyed own property'],
      [define([1], Symbol('s'), { value: 1 }), 'an array with a symbol-keyed own property'],
      [define({}, 'a', { get: () => 1 }), 'an accessor property, which no reader runs'],
      [define(new Date(0), 'a', { get: () => 1 }), 'an accessor property, which no reader runs'],
      [extra, 'an array with an extra own property'],
      [[1, , 2], 'a sparse array is outside the logical domain'],
      [Object.assign(new Set(), { a: 1 }), 'a Set with own properties'],
      [new Map(), 'class instance: Map'],
      [Object.setPrototypeOf([1], null), 'class instance: null-prototype object'],
      [Symbol('s'), 'a symbol is outside the logical domain'],
      [1n, 'a bigint is outside the logical domain'],
      [Number.NaN, 'gave NaN'],
      [new Proxy({}, { ownKeys: () => [][0]! }), 'a value whose reading throws'],
    ]
    for (const [value, detail] of cases) {
      const refused = toLogicalValue(value, 'here')
      expect(refused).toMatchObject({ _tag: 'Refusal', at: 'here' })
      expect(Node.isRefusal(refused) ? refused.detail : refused).toContain(detail)
    }
  })

  it('refuses colliding well-formed record keys, non-enumerable/symbol/accessor props, sparse/extended arrays, cycles, non-finite numbers, and throwing proxies', () => {
    // Colliding well-formed keys must refuse rather than silently overwrite.
    expect(toLogicalValue({ '\uD800': 1, '\uFFFD': 2 }, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'test',
    })
    expect(toLogicalValue({ '\uD800': 1, '\uDC00': 2 }, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'test',
    })

    // Non-enumerable and symbol properties
    expect(toLogicalValue(hiddenPropRecord(), 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    expect(toLogicalValue(symbolPropRecord(), 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })

    // Accessors must be refused without running the getter.
    let getterCalls = 0
    const withGetter = accessorRecord(() => {
      getterCalls++
    })
    expect(toLogicalValue(withGetter, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    const optWithGetter = Object.defineProperty(Option.some(1), 'value', {
      get: () => {
        getterCalls++
        return 1
      },
    })
    expect(toLogicalValue(optWithGetter, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    expect(getterCalls).toBe(0)

    // Sparse array, extra own property on array, non-enumerable array element
    const sparse: Array<number> = []
    sparse[1] = 1
    expect(toLogicalValue(sparse, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    const extended = [1] as Array<number> & { extra?: number }
    extended.extra = 2
    expect(toLogicalValue(extended, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    const hiddenElem = [1]
    Object.defineProperty(hiddenElem, 0, { value: 1, enumerable: false })
    expect(toLogicalValue(hiddenElem, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })

    // Cycles refused; shared DAGs accepted.
    const cyclicObj: Record<string, unknown> = {}
    cyclicObj['self'] = cyclicObj
    expect(toLogicalValue(cyclicObj, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    const cyclicSet = new Set<unknown>()
    cyclicSet.add(cyclicSet)
    expect(toLogicalValue(cyclicSet, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
    })
    const shared = { a: 1 }
    expect(toLogicalValue([shared, shared], 'test')).toEqual([{ a: 1 }, { a: 1 }])

    // Non-finite numbers
    expect(toLogicalValue(Number.NaN, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'non-finite',
      at: 'test',
    })
    expect(toLogicalValue(Number.POSITIVE_INFINITY, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'non-finite',
      at: 'test',
    })

    // Throwing Proxy
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('boom')
        },
      },
    )
    expect(toLogicalValue(hostile, 'test')).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'test',
    })
  })
})

describe('literal() hardening (ops/core.ts)', () => {
  it('refuses non-enumerable properties, symbol keys, accessors, extended arrays, and colliding keys', () => {
    expect(() => Expr.lit(hiddenPropRecord() as never)).toThrow(/a literal must be/)
    expect(() => Expr.lit({ nested: hiddenPropRecord() } as never)).toThrow(/a literal must be/)
    expect(() => Expr.lit(symbolPropRecord() as never)).toThrow(/a literal must be/)

    let runs = 0
    expect(() => Expr.lit(accessorRecord(() => runs++) as never)).toThrow(/a literal must be/)
    expect(runs).toBe(0)

    const extended = [1] as Array<number> & { extra?: number }
    extended.extra = 2
    expect(() => Expr.lit(extended as never)).toThrow(/a literal must be/)

    // A hole beside it leaves as many own keys as a dense list has.
    const extendedHole = Object.assign(new Array<number>(1), { extra: 2 })
    const symbolList = Object.assign([1], { [Symbol('extra')]: 2 })
    const unindexed = Object.assign([1], { '01': 2 })
    for (const list of [extendedHole, new Array<number>(1), symbolList, unindexed])
      expect(() => Expr.lit(list as never)).toThrow(/a literal must be/)

    const accessorElem = [1]
    Object.defineProperty(accessorElem, 0, { get: () => runs++, enumerable: true })
    expect(() => Expr.lit(accessorElem as never)).toThrow(/a literal must be/)
    expect(runs).toBe(0)
    expect(Path.nodeOf(Expr.lit([1, [2, 'x']]))).toMatchObject({ value: [1, [2, 'x']] })

    const hiddenElem = [1]
    Object.defineProperty(hiddenElem, 0, { value: 1, enumerable: false })
    expect(() => Expr.lit(hiddenElem as never)).toThrow(/a literal must be/)

    expect(() => Expr.lit({ '\uD800': 1, '\uFFFD': 2 })).toThrow(/same well-formed text/)
  })
})

describe('rec.get well-formed enumerable lookup (ops/recGet.ts, H3)', () => {
  it('ignores non-enumerable own properties and refuses own enumerable accessors without running them', () => {
    expect(Node.apply(Rec.getOp, [hiddenPropRecord(), 'x'])).toBeNull()
    expect(Node.apply(Rec.getOp, [{}, 'x'])).toBeNull()

    let runs = 0
    const res = Node.apply(Rec.getOp, [accessorRecord(() => runs++), 'x'])
    expect(res).toMatchObject({ _tag: 'Refusal', reason: 'unsupported', at: 'rec.get' })
    expect(runs).toBe(0)
  })

  it('matches lone-surrogate and U+FFFD keys identically and refuses colliding keys', () => {
    expect(Node.apply(Rec.getOp, [{ '\uFFFD': 4 }, '\uD800'])).toBe(4)
    expect(Node.apply(Rec.getOp, [{ '\uFFFD': 4 }, '\uDC00'])).toBe(4)
    expect(Node.apply(Rec.getOp, [{ '\uFFFD': 4 }, '\uFFFD'])).toBe(4)
    expect(Node.apply(Rec.getOp, [{ '\uD800': 4 }, '\uFFFD'])).toBe(4)
    expect(Node.apply(Rec.getOp, [{ '\uD800': 4 }, '\uD800'])).toBe(4)
    expect(Node.apply(Rec.getOp, [{ '\uD800': 4 }, '\uDC00'])).toBe(4)

    expect(Node.apply(Rec.getOp, [{ '\uD800': 1, '\uFFFD': 2 }, '\uD800'])).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'rec.get',
    })
    expect(Node.apply(Rec.getOp, [{ '\uD800': 1, '\uFFFD': 2 }, '\uFFFD'])).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'rec.get',
    })
  })
})

describe('Schema-free Path, Opaque, and ForeignOp ingress (ops/eval.ts, ops/foreignCall.ts)', () => {
  it('Schema-free Path.make normalizes Option, Set, lone surrogates, and refuses non-logical values', () => {
    const p = Path.nodeOf(Path.make(['x']))
    expect(
      evalNode(p, { x: { a: Option.some(1), b: Option.none(), s: new Set(['b', 'a']) } }),
    ).toEqual({
      a: 1,
      b: null,
      s: ['a', 'b'],
    })
    expect(evalNode(p, { x: { _tag: 'Some', value: 1 } })).toEqual({ _tag: 'Some', value: 1 })
    expect(evalNode(p, { x: { '\uD800': 'hi\uDC00' } })).toEqual({ '\uFFFD': 'hi\uFFFD' })
    expect(evalNode(p, { x: new Map() })).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'path',
    })
    expect(evalNode(p, { x: new CustomBox(1) })).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'path',
    })
    expect(evalNode(p, { x: hiddenPropRecord() })).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'path',
    })
    expect(evalNode(p, { x: { '\uD800': 1, '\uFFFD': 2 } })).toMatchObject({
      _tag: 'Refusal',
      reason: 'unsupported',
      at: 'path',
    })
  })

  it('Opaque results pass through logical ingress in Expr.evalResult while preserving Transition.opaque Absent deletion', () => {
    const opqOption = Expr.opaque({ name: 'opt' }, () => ({
      n: Option.some(7),
      empty: Option.none(),
      tags: new Set(['z', 'a']),
      text: '\uD800',
      negZero: -0,
      plain: { _tag: 'Some', value: 9 },
    }))
    const expected = {
      n: 7,
      empty: null,
      tags: ['a', 'z'],
      text: '\uFFFD',
      negZero: 0,
      plain: { _tag: 'Some', value: 9 },
    }
    const got = Result.getOrThrow(Expr.evalResult(opqOption, {})) as Record<string, unknown>
    expect(got).toEqual(expected)
    expect(Object.is(got['negZero'], 0)).toBe(true)

    const opqBad = Expr.opaque({ name: 'bad' }, () => new CustomBox(1))
    const evalBad = Expr.evalResult(opqBad, {})
    expect(Result.isFailure(evalBad) && evalBad.failure.reason).toBe('unsupported')

    // Transition.opaque deleting an optional key via Absent sentinel still works.
    const OptState = Schema.Struct({ o: Schema.optionalKey(Schema.Int), k: Schema.Int })
    const Drop = Transition.opaque({
      name: 'Drop',
      state: OptState,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.o],
      run: state => ({ k: state.k }),
    })
    expect(Result.getOrThrow(Transition.run(Drop, { o: 5, k: 1 }, {}))).toEqual({ k: 1 })
  })

  it('undeclared ForeignOp results pass through logical ingress and declared text results are well-formed', () => {
    // Recorded by hand, a copy each time: a defined operation always declares its Schemas, and a thing is recorded once.
    const give = (op: Node.ForeignOp, answer: unknown) => {
      const entry = implementationOf(
        () => answer,
        () => Option.none(),
      )
      return entry.call(made('op', { ...op }), [1], EMPTY_FOREIGN)
    }
    const undeclaredObj: Node.ForeignOp = {
      _tag: 'Foreign',
      id: 'app.rawObj',
      version: 1,
      returns: 'object',
      nulls: 'strict',
      claims: {},
    }
    const undeclaredNum: Node.ForeignOp = {
      _tag: 'Foreign',
      id: 'app.rawNum',
      version: 1,
      returns: 'number',
      nulls: 'strict',
      claims: {},
    }
    const undeclaredText: Node.ForeignOp = {
      _tag: 'Foreign',
      id: 'app.rawText',
      version: 1,
      returns: 'text',
      nulls: 'strict',
      claims: {},
    }

    const resObj = give(undeclaredObj, {
      tags: new Set(['b', 'a']),
      note: Option.some('hi\uD800'),
      empty: Option.none(),
      plain: { _tag: 'Some', value: 3 },
    })
    expect(resObj).toEqual({
      tags: ['a', 'b'],
      note: 'hi\uFFFD',
      empty: null,
      plain: { _tag: 'Some', value: 3 },
    })

    expect(give(undeclaredNum, Option.some(-0))).toBe(0)
    expect(give(undeclaredNum, Option.none())).toBeNull()

    expect(give(undeclaredText, 'x\uD800y')).toBe('x\uFFFDy')

    // Non-logical values returned by undeclared foreign ops are refused as unsupported.
    for (const bad of [
      new Map(),
      new CustomBox(1),
      hiddenPropRecord(),
      { '\uD800': 1, '\uFFFD': 2 },
    ]) {
      expect(give(undeclaredObj, bad)).toMatchObject({
        _tag: 'Refusal',
        reason: 'unsupported',
        at: 'app.rawObj',
      })
    }

    // Declared ForeignOp returning text with lone surrogate is normalized to well-formed text.
    const declaredText: Node.ForeignOp = {
      _tag: 'Foreign',
      id: 'app.declText',
      version: 1,
      returns: 'text',
      nulls: 'strict',
      result: Schema.String,
      claims: {},
    }
    expect(give(declaredText, '\uDC00')).toBe('\uFFFD')
  })
})
