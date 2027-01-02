/**
 * A read through each way a path may reach a field (`support/ways.ts`), asked
 * of the abstract checker, the solver, SQLite and Postgres at every value of
 * its row: none may say that a read has a value where one of them makes it
 * null. SQL is asked where every leaf of the row is a plain column.
 */
import { Option, Schema } from 'effect'
import { describe, it } from 'vitest'
import { Opt, Path } from '../src/index.js'
import type { Family } from './support/smallTerms.js'
import { sweepTerms } from './support/termAgreement.js'
import { cells, leaves, readFrom } from './support/ways.js'

describe('a read that may find nothing on the way is null to every reader', () => {
  // The abstract checker, the solver, SQLite and Postgres: each answer replayed at the row's values.
  it.each(Object.keys(leaves))(
    'every reader of %s through each way',
    async leaf => {
      const families = cells
        .filter(cell => cell.leaf === leaf)
        .map((cell): Family => {
          const Row = Schema.Struct({ x: cell.schema })
          const read = readFrom(Path.root<typeof Row.Type>(Option.some(Row.ast)), cell)
          return {
            label: cell.name,
            size: cell.keys.length,
            env: Row,
            valueSize: 2,
            terms: [
              { label: 'the read', node: Path.nodeOf(read), predicate: false },
              {
                label: 'whether it has a value',
                node: Path.nodeOf(Opt.isSome(read)),
                predicate: true,
              },
            ],
          }
        })
      await sweepTerms(
        'whether a read may be null',
        { name: 'ways', schemaSize: 2, valueSize: 2, proveMs: 200 },
        families,
        [],
        ['provers', 'databases'],
      )
    },
    600_000,
  )
})
