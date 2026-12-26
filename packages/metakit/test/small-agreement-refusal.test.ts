/**
 * W12 item 74 (e): agreement on every small input for the seam map's row
 * "refusal and its order", as terms. Calls whose two operands may each refuse
 * for a reason of their own, so which refusal a reader gives first is seen
 * (`support/smallTerms.ts`), asked of every reader of a term at every
 * environment up to the scope's size (`support/termAgreement.ts`). The row
 * as steps is in `small-agreement.test.ts`. `METAKIT_SCOPE=nightly` runs the
 * scope one size larger.
 * `pnpm mutate packages/metakit/test/small-agreement-terms.mutations.ts`.
 */
import { describe, it } from 'vitest'
import type { Floors, Known } from './support/smallAgreement.js'
import { refusalFamilies } from './support/smallTerms.js'
import { everyReader, sweepTerms, type TermScope } from './support/termAgreement.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 3, valueSize: 1, proveMs: 100 },
  nightly: { name: 'nightly', schemaSize: 4, valueSize: 2, proveMs: 2_000 },
} as const satisfies Record<string, TermScope>

const scope: TermScope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = []

/** Each kind of refusal a reader gives, a little under what the CI scope draws: the row is about refusals. */
const evaluators = {
  'refused unsafe-integer': 600,
  'refused non-finite': 120,
  'refused unportable': 260,
  'refused unmatched': 11,
}
const floors: Floors = {
  'loaded, prepared': evaluators,
  'loaded, received': evaluators,
  'Compile.expr': evaluators,
  residualize: {
    'refused unsafe-integer': 2300,
    'refused non-finite': 700,
    'refused ill-typed': 1280,
    'refused unportable': 790,
    'refused unmatched': 35,
  },
  SQLite: {
    'refused unsafe-integer': 105,
    'refused non-finite': 72,
    'refused unportable': 47,
    'refused unmatched': 14,
  },
  // Postgres holds no NUL, so an unportable text never reaches it.
  Postgres: {
    'refused unsafe-integer': 105,
    'refused non-finite': 150,
    'refused unmatched': 14,
  },
  judge: {
    'refused unsafe-integer': 680,
    'refused non-finite': 185,
    'refused ill-typed': 340,
    'refused unportable': 124,
    'refused unmatched': 5,
  },
}

describe('every reader of refusal and its order agrees with the reference on every small input', () => {
  it(`within scope ${scope.name}`, async () => {
    await sweepTerms(
      'refusal and its order',
      scope,
      refusalFamilies(scope.schemaSize, scope.valueSize),
      known,
      everyReader,
      floors,
    )
  }, 600_000)
})
