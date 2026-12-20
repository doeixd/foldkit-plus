/**
 * W12 item 74 (e): agreement on every small input for the seam map's row "a
 * value's read forms". A field of every kind in every absence form and pair
 * of them, at the top or in a record held in each form, read by the path its
 * Schema gives and by a path that carries no Schema (`support/smallTerms.ts`),
 * asked of every reader of a term at every environment up to the scope's
 * size (`support/termAgreement.ts`). `METAKIT_SCOPE=nightly` runs the scope
 * one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement-terms.mutations.ts`.
 */
import { describe, it } from 'vitest'
import { Node } from '@doeixd/metakit'
import type { Answer, Known } from './support/smallAgreement.js'
import { readFormFamilies } from './support/smallTerms.js'
import { sweepTerms, type TermScope } from './support/termAgreement.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 3, valueSize: 1, proveMs: 100 },
  nightly: { name: 'nightly', schemaSize: 4, valueSize: 2, proveMs: 2_000 },
} as const satisfies Record<string, TermScope>

const scope: TermScope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

const refused = (answer: Answer): boolean => answer.kind === 'value' && Node.isRefusal(answer.value)

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = [
  {
    issue: 913,
    // The readers whose answers are claimed over `covers`: the compiled term, and each prover's True.
    readers: ['Compile.expr', 'Abstract.checkInvariant', 'Prove.invariant'],
    cases: [
      {
        name: "covers admits an Effect Option at an Unknown place, which the 'value' read refuses",
        is: found =>
          found.label.includes('Unknown') &&
          found.want.kind === 'value' &&
          Node.isRefusal(found.want.value) &&
          found.want.value.reason === 'unsupported' &&
          found.want.value.at === 'path',
      },
    ],
  },
  {
    issue: 896,
    readers: ['SQLite', 'Postgres'],
    cases: [
      {
        name: 'SQL lowers null.isNull of a path with no Schema as a column of its own name',
        is: found =>
          /null\.isNull\(storage (p\.)?a\)$/.test(found.label) &&
          found.label.includes('Struct({ b?: Int })') &&
          !refused(found.want) &&
          found.got.kind === 'refused',
      },
    ],
  },
  {
    issue: 914,
    readers: ['Prove.invariant'],
    cases: [
      {
        name: "a False's witness drops a present record that holds no field",
        is: found =>
          /null\.isNull\((storage )?(a|p|p\.a)\)$/.test(found.label) &&
          found.want.kind === 'value' &&
          found.want.value === true &&
          found.got.kind === 'refused' &&
          found.got.why.startsWith('False'),
      },
    ],
  },
]

describe("every reader of a value's read forms agrees with the reference on every small input", () => {
  it(`within scope ${scope.name}`, async () => {
    await sweepTerms(
      "a value's read forms",
      scope,
      readFormFamilies(scope.schemaSize, scope.valueSize),
      known,
    )
  }, 600_000)
})
