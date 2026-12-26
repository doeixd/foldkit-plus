/**
 * Identity laws 1, 2, 3 and 7 (`docs/design/metakit-identity-DESIGN.md`):
 * admission is total and named, equality is the reference's, hash follows
 * equality, and order is total, agrees with equality and is by part. Each is
 * checked on generated key Schemas and keys drawn from them, against
 * evaluating `Eq.is`, `Ord.lt` and `Str.lt`.
 */
import { Equal, Hash, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Ord, Path, Str } from '@doeixd/metakit'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import { shapeCounts } from './support/shapes.js'
import {
  drawKeys,
  generateKeys,
  keyApplies,
  keyShapes,
  partsOf,
  seeded,
  shapesOfPart,
  type Generated,
} from './support/keys.js'

const SEED = 55
const generated = generateKeys(SEED, 40)

const drawnOf = new Map<Generated, ReturnType<typeof drawKeys>>()

/** Twelve keys drawn twice each from `key`, the same in every law, with the shapes they drew counted. */
const pairsOf = (key: Generated, counts: ReturnType<typeof shapeCounts>) => {
  const keys = drawnOf.get(key) ?? drawKeys(key, seeded(SEED + key.label.length), 12)
  drawnOf.set(key, keys)
  for (const each of keys) counts.drew(...partsOf(each).flatMap(shapesOfPart))
  // `drawKeys` draws each key twice, as two objects where it is a tuple or a struct.
  if (typeof keys[0] === 'object') counts.drew(keyShapes.builtApart)
  return keys
}

const negativeZero = Symbol('-0')
/** A key as a `Map` tells it from every other: one finds a -0 under 0. */
const apart = (key: unknown): unknown => (Object.is(key, -0) ? negativeZero : key)

/** `ask` answered once for each pair of keys: the laws ask the same reference of the same pairs. */
const oncePerPair = <A>(ask: (a: unknown, b: unknown) => A) => {
  const answers = new Map<unknown, Map<unknown, { readonly given: A }>>()
  return (a: unknown, b: unknown): A => {
    const row = answers.get(apart(a)) ?? new Map<unknown, { readonly given: A }>()
    answers.set(apart(a), row)
    const known = row.get(apart(b)) ?? { given: ask(a, b) }
    row.set(apart(b), known)
    return known.given
  }
}

/** Whether `Eq.is` evaluates true on two keys of `schema`, and that it never refuses them. */
const referenceEquals = (schema: Schema.Top) => {
  const $ = Path.forSchema(Schema.Struct({ a: schema, b: schema }))
  const is = Eq.is($.a, $.b)
  return oncePerPair((a, b): boolean => {
    const result = Expr.evalResult(is, { a, b })
    if (Result.isFailure(result)) throw new Error(`Eq.is refused a key: ${result.failure.detail}`)
    return result.success === true
  })
}
const equalsOf = new Map(generated.map(key => [key, referenceEquals(key.schema)]))

/**
 * What breaks a law, asked once at the end of a walk: an `expect` for each of
 * some hundred thousand pairs and triples is most of the walk's time.
 */
const faultsOf = (key: Generated, faults: Array<string>) => ({
  holds: (law: string, held: boolean, ...keys: ReadonlyArray<unknown>) => {
    if (!held) faults.push(`${law}, ${key.label}: ${JSON.stringify(keys)}`)
  },
})

const sign = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0)

/** The reference's order of two scalar parts: `Ord.lt` for numbers, `Str.lt` for text, false before true. */
const scalarLess = (() => {
  const numbers = Path.forSchema(Schema.Struct({ a: Schema.Int, b: Schema.Int }))
  const texts = Path.forSchema(Schema.Struct({ a: Text.wellFormed, b: Text.wellFormed }))
  const numberLt = Ord.lt(numbers.a, numbers.b)
  const textLt = Str.lt(texts.a, texts.b)
  return oncePerPair((a, b): boolean => {
    if (typeof a === 'boolean') return a === false && b === true
    let result: Result.Result<boolean | null, unknown>
    if (typeof a === 'number' && typeof b === 'number') result = Expr.evalResult(numberLt, { a, b })
    else if (typeof a === 'string' && typeof b === 'string')
      result = Expr.evalResult(textLt, { a, b })
    else throw new Error(`parts of two kinds: ${String(a)} and ${String(b)}`)
    if (Result.isFailure(result)) throw new Error(`an ordering operator refused a key part`)
    return result.success === true
  })
})()

/** The order law 7 states, built from the reference's scalar order: parts in declared order, the first that differs decides. */
const referenceCompare = oncePerPair((a, b): number => {
  const left = partsOf(a)
  const right = partsOf(b)
  for (let i = 0; i < left.length; i++) {
    if (scalarLess(left[i], right[i])) return -1
    if (scalarLess(right[i], left[i])) return 1
  }
  return 0
})

describe('law 1: admission is total and named', () => {
  const refused: ReadonlyArray<
    readonly [
      label: string,
      schema: Schema.Top,
      at: ReadonlyArray<string | number>,
      reason: Key.Reason,
    ]
  > = [
    ['a number admitting NaN', Schema.Number, [], 'nan'],
    ['a finite number', Schema.Finite, [], 'not-safe-integer'],
    [
      'a literal past the safe range',
      Schema.Literal(Number.MAX_SAFE_INTEGER + 1),
      [],
      'not-safe-integer',
    ],
    ['text admitting a NUL', Schema.String, [], 'nul'],
    ['text admitting a lone surrogate', Text.schema, [], 'lone-surrogate'],
    ['a literal holding a NUL', Schema.Literal('a\u0000'), [], 'nul'],
    ['a literal holding a lone surrogate', Schema.Literal('\u{d800}'), [], 'lone-surrogate'],
    ['a bigint', Schema.BigInt, [], 'bigint'],
    ['null', Schema.Null, [], 'absent'],
    ['a nullable part', Schema.Tuple([Schema.Int, Schema.NullOr(Schema.Int)]), [1], 'absent'],
    ['an Option', Schema.Option(Schema.Int), [], 'absent'],
    ['an optional field', Schema.Struct({ a: Schema.optionalKey(Schema.Int) }), ['a'], 'absent'],
    [
      'Redacted',
      Schema.Struct({ secret: Schema.Redacted(Text.wellFormed) }),
      ['secret'],
      'redacted',
    ],
    ['a list of any length', Schema.Array(Schema.Int), [], 'variable-length'],
    ['a record', Schema.Record(Text.wellFormed, Schema.Int), [], 'index-signature'],
    ['a union of kinds', Schema.Union([Schema.Int, Text.wellFormed]), [], 'mixed-union'],
    ['a transformation', Schema.NumberFromString, [], 'transformation'],
    ['a Date', Schema.Date, [], 'unsupported'],
    ['a template literal', Schema.TemplateLiteral(['a', Schema.String]), [], 'unsupported'],
    [
      'a refused part deep in a struct',
      Schema.Struct({ a: Schema.Tuple([Schema.Int, Schema.Struct({ b: Schema.Finite })]) }),
      ['a', 1, 'b'],
      'not-safe-integer',
    ],
  ]

  it.each(refused)(
    'refuses %s with the part and the reason, as a value',
    (_label, schema, at, reason) => {
      const admitted = Key.admit(schema)
      expect(Result.isFailure(admitted)).toBe(true)
      if (Result.isFailure(admitted))
        expect(admitted.failure.refusals).toContainEqual(expect.objectContaining({ at, reason }))
    },
  )

  it('lists every refused part of a Schema at once, and each function throws it at its definition', () => {
    const schema = Schema.Struct({ a: Schema.Number, b: Schema.String })
    const admitted = Key.admit(schema)
    expect(
      Result.isFailure(admitted) && admitted.failure.refusals.map(r => [r.at, r.reason]),
    ).toEqual([
      [['a'], 'nan'],
      [['b'], 'nul'],
      [['b'], 'lone-surrogate'],
    ])
    // The type sees nothing wrong with `number`; the checks are read when the function is derived.
    expect(() => Key.equivalence(schema)).toThrow(Key.NotAKey)
    expect(() => Key.encode(schema)).toThrow(/a: a number that may be NaN/)
  })

  it('admits text with no NUL and no lone surrogate, a safe integer, a boolean, a literal, a brand, and tuples and structs of these', () => {
    const admitted: ReadonlyArray<Schema.Top> = [
      Text.wellFormed,
      Id.make('User'),
      Schema.Int,
      Schema.Boolean,
      Schema.Literals(['a', 'b']),
      Schema.Literals([1, 2]),
      Schema.Int.pipe(Schema.brand('Count')),
      Schema.Tuple([]),
      Schema.Union([Schema.suspend(() => Schema.Int), Schema.Literal(1)]),
      Schema.Struct({
        s: Schema.Union([Schema.suspend(() => Text.wellFormed), Schema.Literal('a')]),
        n: Schema.Int,
      }),
      ...generated.map(each => each.schema),
    ]
    for (const schema of admitted) expect(Key.admit(schema)).toEqual(Result.succeed(schema))
  })

  describe('a value of an admitted Schema is never refused by Eq.is or an ordering operator', () => {
    // A test for each Schema: every pair asked of evaluation is most of this file's time.
    it.each(generated.map(key => [key.label, key] as const))('%s', (_, key) => {
      const equals = equalsOf.get(key) ?? referenceEquals(key.schema)
      const keys = pairsOf(key, shapeCounts(keyApplies))
      // Both references throw on refusal.
      expect(() => {
        for (const a of keys) {
          for (const b of keys) {
            equals(a, b)
            referenceCompare(a, b)
          }
        }
      }).not.toThrow()
    })

    it('over every shape of key', () => {
      const counts = shapeCounts(keyApplies)
      for (const key of generated) pairsOf(key, counts)
      expect(counts.missing()).toEqual([])
    })
  })
})

describe('law 2: equality is the reference’s', () => {
  it('holds two drawn keys equal exactly where Eq.is evaluates true, and agrees with Effect’s Equal', () => {
    const counts = shapeCounts(keyApplies)
    let equalPairsApart = 0
    const faults: Array<string> = []
    for (const key of generated) {
      const equals = equalsOf.get(key) ?? referenceEquals(key.schema)
      const eq = Key.equivalence(key.schema)
      const keys = pairsOf(key, counts)
      const { holds } = faultsOf(key, faults)
      for (const a of keys) {
        holds('a key is itself', eq(a, a), a)
        for (const b of keys) {
          const expected = equals(a, b)
          holds('as Eq.is', eq(a, b) === expected, a, b)
          holds('either way round', eq(b, a) === expected, a, b)
          holds('as Equal', Equal.equals(a, b) === expected, a, b)
          if (expected && a !== b && typeof a === 'object') equalPairsApart++
          if (!eq(a, b)) continue
          for (const c of keys) if (eq(b, c)) holds('through a third', eq(a, c), a, b, c)
        }
      }
    }
    expect(faults).toEqual([])
    expect(equalPairsApart).toBeGreaterThan(0)
    expect(counts.missing()).toEqual([])
  })

  it('holds a part that differs in the last field apart, and -0 the key 0', () => {
    const Stock = Schema.Struct({ tenant: Text.wellFormed, n: Schema.Int, sku: Text.wellFormed })
    const eq = Key.equivalence(Stock)
    expect(eq({ tenant: 'a', n: 1, sku: 'x' }, { tenant: 'a', n: 1, sku: 'y' })).toBe(false)
    expect(eq({ tenant: 'a', n: -0, sku: 'x' }, { tenant: 'a', n: 0, sku: 'x' })).toBe(true)
  })
})

describe('law 3: hash follows equality', () => {
  it('gives equal keys equal hashes, under the key’s hash and under Effect’s Hash.hash', () => {
    const counts = shapeCounts(keyApplies)
    let distinct = 0
    for (const key of generated) {
      const eq = Key.equivalence(key.schema)
      const hash = Key.hash(key.schema)
      const keys = pairsOf(key, counts)
      for (const a of keys) {
        for (const b of keys) {
          if (eq(a, b)) {
            expect(hash(a), key.label).toBe(hash(b))
            expect(Hash.hash(a), key.label).toBe(Hash.hash(b))
          } else if (hash(a) !== hash(b)) distinct++
        }
      }
    }
    // A hash that follows equality by being constant would pass the line above; this one spreads.
    expect(distinct).toBeGreaterThan(100)
    expect(counts.missing()).toEqual([])
  })

  it('reads every part: keys differing only in their last part hash apart', () => {
    const Pair = Schema.Tuple([Text.wellFormed, Text.wellFormed, Schema.Int])
    const hash = Key.hash(Pair)
    const seen = new Set(['a', 'b', 'c', 'd'].map(last => hash(['x', last, 1])))
    seen.add(hash(['x', 'a', 2]))
    expect(seen.size).toBe(5)
  })
})

describe('law 7: order is total, agrees with equality, and is by part', () => {
  it('orders drawn keys by their parts in declared order, by the reference’s scalar order, zero exactly where equal', () => {
    const counts = shapeCounts(keyApplies)
    const faults: Array<string> = []
    for (const key of generated) {
      const order = Key.order(key.schema)
      const eq = Key.equivalence(key.schema)
      const keys = pairsOf(key, counts)
      const { holds } = faultsOf(key, faults)
      for (const a of keys) {
        for (const b of keys) {
          const ordering = order(a, b)
          holds('by part', ordering === referenceCompare(a, b), a, b)
          holds('zero where equal', (ordering === 0) === eq(a, b), a, b)
          holds('the other way round', sign(order(b, a)) + sign(ordering) === 0, a, b)
          for (const c of keys) {
            if (ordering <= 0 && order(b, c) <= 0)
              holds('through a third', order(a, c) <= 0, a, b, c)
          }
        }
      }
    }
    expect(faults).toEqual([])
    expect(counts.missing()).toEqual([])
  })

  it('orders text by code point, so a character past the basic plane follows U+FFFF', () => {
    const order = Key.order(Schema.Tuple([Text.wellFormed]))
    expect(order(['\u{ffff}'], ['\u{10000}'])).toBe(-1)
  })

  it('orders a struct by its fields in the order the Schema declares them, not by name', () => {
    const order = Key.order(Schema.Struct({ z: Schema.Int, a: Schema.Int }))
    expect(order({ z: 1, a: 9 }, { z: 2, a: 0 })).toBe(-1)
  })

  it('orders every admitted Schema.Union containing Schema.suspend in agreement with equality', () => {
    const SuspendedInt = Schema.Union([Schema.suspend(() => Schema.Int), Schema.Literal(1)])
    const SuspendedStruct = Schema.Struct({
      s: Schema.Union([Schema.suspend(() => Text.wellFormed), Schema.Literal('a')]),
      n: SuspendedInt,
    })
    const intOrder = Key.order(SuspendedInt)
    const intEq = Key.equivalence(SuspendedInt)
    for (const a of [-1, 0, 1, 2]) {
      for (const b of [-1, 0, 1, 2]) {
        expect(intOrder(a, b)).toBe(referenceCompare(a, b))
        expect(intOrder(a, b) === 0).toBe(intEq(a, b))
      }
    }
    const structOrder = Key.order(SuspendedStruct)
    const structEq = Key.equivalence(SuspendedStruct)
    const samples = [
      { s: 'a', n: 0 },
      { s: 'a', n: 1 },
      { s: 'b', n: 0 },
      { s: '\u{10000}', n: 1 },
    ]
    for (const a of samples) {
      for (const b of samples) {
        expect(structOrder(a, b)).toBe(referenceCompare(a, b))
        expect(structOrder(a, b) === 0).toBe(structEq(a, b))
      }
    }
  })
})
