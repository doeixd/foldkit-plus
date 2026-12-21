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
 * Red until Steps 2–9 land: every current `#904` class (the original 9 plus
 * H1, H2, H3, H4 and H5 findings) is recorded as a known entry keyed `#904`
 * that must keep reproducing, so each step deletes its entries as the
 * guarantee lands. `METAKIT_SCOPE=nightly` runs the scope one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement-equality.mutations.ts`.
 */
import { BigDecimal, DateTime, Duration, HashSet, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import {
  domainViolations,
  expectedLogical,
  isLogicalValue,
  oracleEqual,
  Place,
} from './support/logicalOracle.js'
import type { Known, Scope } from './support/smallAgreement.js'
import { sweepEquality } from './support/smallEquality.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 2, valueSize: 1 },
  nightly: { name: 'nightly', schemaSize: 3, valueSize: 1 },
} as const satisfies Record<string, Scope>

const scope: Scope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

const allLogicalReaders = [
  'answers are logical: reference',
  'answers are logical: Compile.expr',
  'answers are logical: Compile.transition',
  'answers are logical: Interpreter.prepare',
  'answers are logical: Interpreter.load',
  'answers are logical: Expr.residualize',
] as const

const allPartsReaders = [
  'a whole value reads as its parts: reference',
  'a whole value reads as its parts: Compile.expr',
  'a whole value reads as its parts: Compile.transition',
  'a whole value reads as its parts: Interpreter.prepare',
  'a whole value reads as its parts: Expr.residualize',
] as const

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = [
  {
    issue: 904,
    readers: [
      'congruence',
      ...allLogicalReaders,
      'answers are logical: operators',
      'answers are logical: ingress',
      ...allPartsReaders,
      'a whole value reads as its parts: list positions',
      'an index changes no answer',
    ],
    cases: [
      // Law 1: Congruence
      {
        name: 'rec.get tells an Effect Option from its plain record, which the kernel equates',
        is: found =>
          found.reader === 'congruence' && found.label.startsWith('rec.get | an Effect Option'),
      },
      {
        name: 'eq.in and eq.among refuse a held list that they answer for as its rows',
        is: found =>
          found.reader === 'congruence' && /^eq\.(in|among) \| a held list/.test(found.label),
      },
      {
        name: 'other operators answer for a held list or refuse it, where they do the other for its rows',
        is: found =>
          found.reader === 'congruence' &&
          /^(arr\.append|arr\.include|arr\.exclude|set\.\w+|rec\.make) \| a held list/.test(
            found.label,
          ),
      },
      {
        name: 'rec.make field hold metadata builds a Set while an equal plain field list builds an array (H1)',
        is: found =>
          found.reader === 'congruence' &&
          found.label === 'rec.make | field hold metadata ~ plain field list',
      },
      {
        name: 'rec.get tells a lone surrogate key apart from U+FFFD, which the kernel equates (H3)',
        is: found =>
          found.reader === 'congruence' &&
          /^rec\.get \| (lone|trailing) surrogate ~ U\+FFFD$/.test(found.label),
      },
      {
        name: 'rec.get reads a non-enumerable own property that the kernel ignores (H3)',
        is: found =>
          found.reader === 'congruence' &&
          found.label === 'rec.get | record with non-enumerable prop ~ empty record',
      },

      // Law 2: Answers are logical (independent oracle across all readers, operators and ingress)
      {
        name: 'a read of a whole record holds a Set across readers (shallow read)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          found.label === 'read p: $.tags is a Set',
      },
      {
        name: 'a read of a keyed list leaves Effect Options inside its rows (H5)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          found.label === 'read keyed rows with Option field: $[0].note is an Effect Option',
      },
      {
        name: 'a read of a struct with an optionalKey omits the absent field instead of materializing null',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          found.label === 'read struct with optionalKey: value differs from logical oracle',
      },
      {
        name: 'an untagged union of optional-key structs answers {} instead of refusing as ambiguous (H4)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          found.label ===
            'read ambiguous optional-key union: expected refusal (ambiguous), got value',
      },
      {
        name: 'an untagged union of Option and plain Some fails to refuse Option.some or misreads plain Some (H4)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          found.label.startsWith('read Union(Option(Int), plain Some):'),
      },
      {
        name: 'a read of text or record keys leaves lone surrogates unnormalized across readers including Interpreter.load (H3)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          (found.label === 'read text with lone surrogate: $ contains a lone surrogate' ||
            found.label === 'read record with lone-surrogate key: $ has a lone-surrogate key'),
      },
      {
        name: 'Rec.make and raw rec.make construct storage forms (Set/Option) instead of logical values (H1)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          (found.label.startsWith('Rec.make with Set and Option fields:') ||
            found.label.startsWith('rec.make raw option field:')),
      },
      {
        name: 'arr.append constructs an Effect Option inside a keyed row instead of a logical value (H1)',
        is: found =>
          found.reader.startsWith('answers are logical: ') &&
          found.label.startsWith('arr.append row with option field onto keyed list:'),
      },
      {
        name: 'direct Node.apply of rec.make and arr.append builds Effect Options from logical operands (H1)',
        is: found =>
          found.reader === 'answers are logical: operators' &&
          /^(rec\.make|arr\.append): .* is an Effect Option$/.test(found.label),
      },
      {
        name: 'Expr.lit accepts a record with a non-enumerable own property (H3)',
        is: found =>
          found.reader === 'answers are logical: ingress' &&
          found.label === 'Expr.lit accepts a record with a non-enumerable own property',
      },

      // Law 3: A whole value reads as its parts (records, list positions, keyed rows)
      {
        name: 'the whole record is not equal to the record of its parts across readers',
        is: found =>
          found.reader.startsWith('a whole value reads as its parts: ') &&
          found.label.includes('the record of its parts'),
      },
      {
        name: 'the whole record is equal to a record whose Option is a plain Some across readers',
        is: found =>
          found.reader.startsWith('a whole value reads as its parts: ') &&
          found.label.includes('a plain Some'),
      },
      {
        name: 'compiled readers hold plain Option records in a whole record that rec.get does not unwrap',
        is: found =>
          (found.reader === 'a whole value reads as its parts: Compile.expr' ||
            found.reader === 'a whole value reads as its parts: Compile.transition') &&
          found.label === 'rec.get(p, a)',
      },
      {
        name: 'arr.at on a keyed list returns a row holding an Effect Option instead of a logical row (H5)',
        is: found =>
          found.reader === 'a whole value reads as its parts: list positions' &&
          /^arr\.at\(rows, \d+\) holds logical row$/.test(found.label),
      },

      // Law 4: An index changes no answer (H2)
      {
        name: 'arr.append and arr.with refuse non-row or null elements on a keyed list where an array answers (H2)',
        is: found =>
          found.reader === 'an index changes no answer' &&
          /^(arr\.append|arr\.with) \| .* \| (arr\.append\(list, (1|0|null)\)|arr\.with\(list, 0, (1|null)\))$/.test(
            found.label,
          ),
      },
      {
        name: 'arr.append refuses duplicate-key on a keyed list where an array appends the row (H2)',
        is: found =>
          found.reader === 'an index changes no answer' &&
          /^arr\.append \| (single|two) row keyed \| arr\.append\(list, \{"id":1\}\)$/.test(
            found.label,
          ),
      },
      {
        name: 'eq.in, eq.among, arr.include, arr.exclude, set.* and rec.make refuse a keyed list where an array answers (H2)',
        is: found =>
          found.reader === 'an index changes no answer' &&
          /^(eq\.in|eq\.among|arr\.include|arr\.exclude|set\.\w+|rec\.make) \|/.test(found.label),
      },
    ],
  },
]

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
  it(`within scope ${scope.name}`, async () => {
    await sweepEquality('equality is a congruence', scope, known)
  }, 600_000)
})
