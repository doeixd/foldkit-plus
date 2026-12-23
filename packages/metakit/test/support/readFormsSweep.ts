/**
 * W12 item 74 (e): agreement on every small input for the seam map's row "a
 * value's read forms". A field of every kind in every absence form and pair
 * of them, at the top or in a record held in each form, read by the path its
 * Schema gives and by a path that carries no Schema (`smallTerms.ts`), asked of
 * the readers of a term at every environment up to the scope's size
 * (`termAgreement.ts`). `METAKIT_SCOPE=nightly` runs the scope one size
 * larger. One test file asks each part of the readers
 * (`small-agreement-read-forms-<part>.test.ts`), so the parts run at once.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Node } from '@doeixd/metakit'
import { outsideDomain, type Answer, type Floors, type Known } from './smallAgreement.js'
import { readFormFamilies } from './smallTerms.js'
import { everyReader, sweepTerms, type TermReaders, type TermScope } from './termAgreement.js'

const scopes = {
  ci: { name: 'CI', schemaSize: 3, valueSize: 1, proveMs: 100 },
  nightly: { name: 'nightly', schemaSize: 4, valueSize: 2, proveMs: 2_000 },
} as const satisfies Record<string, TermScope>

const scope: TermScope = process.env['METAKIT_SCOPE'] === 'nightly' ? scopes.nightly : scopes.ci

const refused = (answer: Answer): boolean => answer.kind === 'value' && Node.isRefusal(answer.value)

/** The disagreements the code still gives, keyed by the issue of their class. */
const known: ReadonlyArray<Known> = [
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
]

/**
 * The answers compared outside the Schema's domain, a little under what the CI
 * scope draws. `Compile.expr` has none: each such value holds an `Option` where
 * the Schema declares none, which a page never holds.
 */
const outside: Floors = {
  'loaded, prepared': { [outsideDomain]: 130 },
  'loaded, received': { [outsideDomain]: 130 },
  residualize: { [outsideDomain]: 390 },
  judge: { [outsideDomain]: 130 },
}

/** The tests of one part of the readers, and that every part has its file. */
export const sweepReadForms = (part: TermReaders): void => {
  describe(`the ${part} of a value's read forms agree with the reference on every small input`, () => {
    it(`within scope ${scope.name}`, async () => {
      await sweepTerms(
        "a value's read forms",
        scope,
        readFormFamilies(scope.schemaSize, scope.valueSize),
        known,
        [part],
        part === 'evaluators' ? outside : {},
      )
    }, 600_000)

    it('leaves no reader unasked: each part has its test file', () => {
      const fileOf = (each: TermReaders) => `small-agreement-read-forms-${each}.test.ts`
      const missing = everyReader.filter(
        each => !existsSync(join(import.meta.dirname, '..', fileOf(each))),
      )
      expect(missing).toEqual([])
    })
  })
}
