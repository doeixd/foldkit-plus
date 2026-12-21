/**
 * W12 item 79 order D, the equality design's four laws as rows of item 74's
 * agreement on small inputs (`support/smallEquality.ts`): congruence, answers
 * are logical, a whole record reads as its parts, and stored equality is
 * finer than logical. Red until the design is built (row 296): each class
 * found is a known entry keyed `#904` that must keep reproducing, so the
 * build turns it green and this test says so. `METAKIT_SCOPE=nightly` runs the
 * scope one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement-equality.mutations.ts`.
 */
import { describe, it } from 'vitest'
import type { Known, Scope } from './support/smallAgreement.js'
import { sweepEquality } from './support/smallEquality.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 2, valueSize: 1 },
  nightly: { name: 'nightly', schemaSize: 3, valueSize: 1 },
} as const satisfies Record<string, Scope>

const scope: Scope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = [
  {
    issue: 904,
    readers: [
      'congruence',
      'answers are logical: reference',
      'answers are logical: Compile.expr',
      'a whole record reads as its parts: reference',
      'a whole record reads as its parts: Compile.expr',
    ],
    cases: [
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
        name: 'a read of a whole record holds a Set, which no term computes on (the reference)',
        is: found =>
          found.reader === 'answers are logical: reference' && found.label.endsWith('is a Set'),
      },
      {
        name: 'a read of a whole record holds a Set, which no term computes on (the compiled reader)',
        is: found =>
          found.reader === 'answers are logical: Compile.expr' && found.label.endsWith('is a Set'),
      },
      {
        name: 'the whole record is not equal to the record of its parts (the reference)',
        is: found =>
          found.reader === 'a whole record reads as its parts: reference' &&
          found.label.includes('the record of its parts'),
      },
      {
        name: 'the whole record is equal to a record whose Option is a plain Some (the reference)',
        is: found =>
          found.reader === 'a whole record reads as its parts: reference' &&
          found.label.includes('a plain Some'),
      },
      {
        name: 'the whole record is not equal to the record of its parts (the compiled reader)',
        is: found =>
          found.reader === 'a whole record reads as its parts: Compile.expr' &&
          found.label.includes('the record of its parts'),
      },
      {
        name: 'the whole record is equal to a record whose Option is a plain Some (the compiled reader)',
        is: found =>
          found.reader === 'a whole record reads as its parts: Compile.expr' &&
          found.label.includes('a plain Some'),
      },
    ],
  },
]

describe('the four laws of equality hold on every small input', () => {
  it(`within scope ${scope.name}`, () => {
    sweepEquality('equality is a congruence', scope, known)
  }, 600_000)
})
