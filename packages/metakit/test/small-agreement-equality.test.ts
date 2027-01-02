/**
 * Row 296 (`#904`), the equality design's five laws as rows of item 74's
 * agreement on small inputs (`support/smallEquality.ts`), judged by an
 * independent logical-value oracle (`support/logicalOracle.ts`) across all
 * readers (`reference`, `Compile.expr`, `Compile.transition`,
 * `Interpreter.prepare`, `Interpreter.load`, `Expr.residualize`):
 *
 * 1. Congruence (`same(a, b) => sameAnswer(f(…a…), f(…b…))`)
 * 2. Answers are logical (independent oracle + operators + ingress)
 * 3. A whole value reads as its parts (records, list positions, keyed rows)
 * 4. An index changes no answer (`f(k, …)` agrees with `f(rowsOf(k), …)`)
 * 5. Stored equality is finer than logical equality (qualified)
 *
 * Law 4 has no known exceptions. Every list primitive has a successful
 * witness and must refuse a partial path. The remaining `#904` entries
 * must keep reproducing until their guarantees land.
 * `METAKIT_SCOPE=nightly` runs the scope one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement-equality.mutations.ts`.
 */
import { BigDecimal, DateTime, Duration, HashSet, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import {
  domainViolations,
  expectedLogical,
  isLogicalValue,
  oracleEqual,
  Place,
} from './support/logicalOracle.js'
import type { Known, Scope } from './support/smallAgreement.js'
import { ambiguousOptionReads, sweepEquality } from './support/smallEquality.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 2, valueSize: 1 },
  nightly: { name: 'nightly', schemaSize: 3, valueSize: 1 },
} as const satisfies Record<string, Scope>

const scope: Scope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = []

describe('independent logical-value oracle self-checks', () => {
  it('flags every value outside the logical domain, including inside keyed rows', () => {
    class CustomBox {
      readonly v = 1
    }
    const Row = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.Int) })
    const Rows = Arr.keyed(Row, r => r.id)
    const keyedWithOpt = Keyed.make(Rows, [{ id: 1, note: Option.some(1) }])
    const PlainRow = Schema.Struct({ id: Schema.Int, note: Schema.NullOr(Schema.Int) })
    const PlainRows = Arr.keyed(PlainRow, r => r.id)
    const keyedLogical = Keyed.make(PlainRows, [{ id: 1, note: 1 }])

    const hiddenProp: Record<string, unknown> = {}
    Object.defineProperty(hiddenProp, 'x', { value: 2, enumerable: false })
    const symProp: Record<PropertyKey, unknown> = { [Symbol('s')]: 1 }

    // Outside the logical domain
    expect(isLogicalValue(new Set(['a']))).toBe(false)
    expect(isLogicalValue(HashSet.make('a'))).toBe(false)
    expect(isLogicalValue(new Map())).toBe(false)
    expect(isLogicalValue(Option.some(1))).toBe(false)
    expect(isLogicalValue(Option.none())).toBe(false)
    expect(isLogicalValue(new CustomBox())).toBe(false)
    expect(isLogicalValue(hiddenProp)).toBe(false)
    expect(isLogicalValue(symProp)).toBe(false)
    expect(isLogicalValue('\uD800')).toBe(false)
    expect(isLogicalValue({ '\uD800': 1 })).toBe(false)
    expect(isLogicalValue(Number.NaN)).toBe(false)
    expect(isLogicalValue(Number.POSITIVE_INFINITY)).toBe(false)
    // Keyed list holding a non-logical row MUST be flagged (H5)
    expect(isLogicalValue(keyedWithOpt)).toBe(false)
    expect(domainViolations(keyedWithOpt)[0]).toContain('$[0].note is an Effect Option')

    // Inside the logical domain
    expect(isLogicalValue(null)).toBe(true)
    expect(isLogicalValue(true)).toBe(true)
    expect(isLogicalValue(42)).toBe(true)
    expect(isLogicalValue('hello \uD83D\uDE00')).toBe(true)
    expect(isLogicalValue(new Date(0))).toBe(true)
    expect(isLogicalValue(/abc/i)).toBe(true)
    expect(isLogicalValue(BigDecimal.fromNumberUnsafe(1.5))).toBe(true)
    expect(isLogicalValue(DateTime.makeUnsafe(0))).toBe(true)
    expect(isLogicalValue(Duration.seconds(5))).toBe(true)
    expect(isLogicalValue([{ a: 1, b: null }])).toBe(true)
    expect(isLogicalValue(keyedLogical)).toBe(true)
  })

  it('distinguishes plain Option-shaped records from Options by place and flags ambiguous unions', () => {
    const plainSomePlace = Place.struct({
      _tag: { place: Place.literal('Some') },
      value: { place: Place.scalar() },
    })
    const optPlace = Place.option(Place.scalar())

    const plainOut = expectedLogical({ _tag: 'Some', value: 1 }, plainSomePlace)
    expect(plainOut).toEqual({ ok: true, value: { _tag: 'Some', value: 1 } })

    const optOut = expectedLogical(Option.some(1), optPlace)
    expect(optOut).toEqual({ ok: true, value: 1 })
    expect(oracleEqual(plainOut.ok ? plainOut.value : null, optOut.ok ? optOut.value : null)).toBe(
      false,
    )

    const OptA = Schema.Struct({ a: Schema.optionalKey(Schema.Int) })
    const OptB = Schema.Struct({ b: Schema.optionalKey(Schema.Int) })
    const ambigOptional = Place.union([
      {
        admits: Schema.is(OptA),
        place: Place.struct({ a: { place: Place.scalar(), optional: true } }),
      },
      {
        admits: Schema.is(OptB),
        place: Place.struct({ b: { place: Place.scalar(), optional: true } }),
      },
    ])
    expect(expectedLogical({}, ambigOptional)).toEqual({ ok: false, reason: 'ambiguous' })

    const PlainSome = Schema.Struct({ _tag: Schema.Literal('Some'), value: Schema.Int })
    const ambigOption = Place.union([
      { admits: Schema.is(Schema.Option(Schema.Int)), place: optPlace },
      { admits: Schema.is(PlainSome), place: plainSomePlace },
    ])
    expect(expectedLogical(Option.some(1), ambigOption)).toEqual({ ok: false, reason: 'ambiguous' })
    expect(expectedLogical({ _tag: 'Some', value: 1 }, ambigOption)).toEqual({
      ok: true,
      value: { _tag: 'Some', value: 1 },
    })
    expect(expectedLogical(Option.none(), ambigOption)).toEqual({ ok: true, value: null })
  })
})

describe('the five laws of equality hold on every small input', () => {
  it.each(ambiguousOptionReads)(
    'refuses the ambiguous read at construction: $name',
    ({ schema, inputs, reason }) => {
      for (const input of inputs) expect(Schema.is(schema)(input)).toBe(true)
      expect(() => Path.forSchema(schema).u).toThrow(reason)
      expect(() =>
        Transition.make({
          state: schema,
          input: Schema.Struct({}),
          apply: () => [],
          emits: ({ state }) => [Transition.emit('Read', { out: state.u })],
        }),
      ).toThrow(reason)
    },
  )

  it(`within scope ${scope.name}`, async () => {
    await sweepEquality('equality is a congruence', scope, known)
  }, 600_000)
})
