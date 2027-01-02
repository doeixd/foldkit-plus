/**
 * A lowered term is asked whether it is null in one way, `isNull` or
 * `isNotNull` of `sqlNull.ts`, which writes a parameter with its type: Postgres
 * refuses `$1 IS NULL`. What the statements then answer is run in
 * `sql-written-parameters.test.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('only sqlNull writes a null test of a lowered term', () => {
  const src = 'packages/metakit/src/'
  const asked = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .flatMap(file =>
      readFileSync(src + file, 'utf8')
        .split('\n')
        .filter(line => /\}[)\s]*IS (NOT )?NULL/.test(line))
        .map(line => `${file}: ${line.trim()}`),
    )
  expect(asked).toEqual([
    'sqlNull.ts: export const isNull = (value: Sql): Sql => q`${markUntyped(value)} IS NULL`',
    'sqlNull.ts: export const isNotNull = (value: Sql): Sql => q`${markUntyped(value)} IS NOT NULL`',
  ])
})
