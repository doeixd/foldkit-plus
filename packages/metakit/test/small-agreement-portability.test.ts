/**
 * W12 item 74 (e): agreement on every small input for the seam map's row
 * "numeric and text portability", as terms. NaN, `-0`, the infinities, the
 * safe-range ends and past them, a NUL and a lone surrogate at every position
 * a value sits (a field, a literal, an `Option`, a list's element, a record's
 * entry), bare and under the operators that screen them
 * (`support/smallTerms.ts`), asked of every reader of a term at every
 * environment up to the scope's size (`support/termAgreement.ts`). The row as
 * steps is in `small-agreement.test.ts`. `METAKIT_SCOPE=nightly` runs the
 * scope one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement-terms.mutations.ts`.
 */
import { describe, it } from 'vitest'
import { outsideDomain, type Floors, type Known } from './support/smallAgreement.js'
import { portabilityFamilies } from './support/smallTerms.js'
import { everyReader, sweepTerms, type TermScope } from './support/termAgreement.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 1, valueSize: 1, proveMs: 100 },
  nightly: { name: 'nightly', schemaSize: 1, valueSize: 2, proveMs: 2_000 },
} as const satisfies Record<string, TermScope>

const scope: TermScope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = []

/**
 * The values and nulls each reader gives, and its answers outside the Schema's
 * domain, a little under what the CI scope draws.
 */
const floors: Floors = {
  'loaded, prepared': { value: 310, null: 34, [outsideDomain]: 9 },
  'loaded, received': { value: 290, null: 34, [outsideDomain]: 9 },
  'Compile.expr': { value: 270, null: 10 },
  residualize: { value: 930, null: 100, [outsideDomain]: 27 },
  SQLite: { value: 390, null: 15 },
  Postgres: { value: 390, null: 15 },
  judge: { value: 410, null: 18, [outsideDomain]: 9 },
}

describe('every reader of numeric and text portability agrees with the reference on every small input', () => {
  it(`within scope ${scope.name}`, async () => {
    await sweepTerms(
      'numeric and text portability',
      scope,
      portabilityFamilies(scope.valueSize),
      known,
      everyReader,
      floors,
    )
  }, 600_000)
})
