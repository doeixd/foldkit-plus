import { Result } from 'effect'
import * as SqlWriter from '@doeixd/metakit/sql/writer'

/** Statements of text alone, over a table with a column for every path. */
export const Text = SqlWriter.make({
  table: (_: null) => ({
    at: ([name = '']: ReadonlyArray<string>) => Result.succeed({ ref: name, name }),
    named: (name: string) => Result.succeed({ ref: name, name }),
    id: () => Result.succeed({ ref: 'id', name: 'id' }),
  }),
  text: sql => sql,
  param: value => JSON.stringify(value),
  join: written => written.join(''),
  column: name => name,
  from: () => Result.fail('has no name'),
  update: (sets, where) => `${sets.map(set => set.join(' = ')).join(', ')} WHERE ${where}`,
})
