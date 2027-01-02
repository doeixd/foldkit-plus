// @vitest-environment node
/**
 * The same two operations on one entry as `meeting.test.ts`, sent at once to a
 * Postgres. Where `FOLDKIT_LOCALE_PG` names a server, as CI does, each runs on a
 * connection of its own at read committed, at the server's mercy; on PGlite, with
 * one connection, they meet only between their transactions, and what is held is
 * the package's Postgres tables and statements.
 */
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { drizzle as drizzleLite } from 'drizzle-orm/pglite'
import { databaseLayer } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { describe, expect, it } from 'vitest'
import { asks, befores, openPostgres, site, type Store } from './site.js'

postgres()

const url = process.env['FOLDKIT_LOCALE_PG']
/** `url`, its connections in a schema of this file's own: other tests run on the same database. */
const inSchema = (server: string, name: string) => {
  const named = new URL(server)
  named.searchParams.set('options', `-c search_path=${name}`)
  return named.toString()
}

/** What is wrong with every `every`-th pair, each sent `times`; and how many were made and refused as a pair. */
const race = async (open: () => Promise<Store>, every: number, times: number) => {
  const wrong: Array<string> = []
  let [at, met] = [0, 0]
  for (const [name, before] of Object.entries(befores))
    for (const a of asks('Mine'))
      for (const b of asks('Theirs')) {
        if (at++ % every !== 0) continue
        const orders: Array<string> = []
        const answers: Array<string> = []
        for (const only of [a, b]) {
          const { plain, ask, seen, left } = await site(before, open)
          const answer = await ask(plain, only, seen)
          answers.push(answer)
          orders.push(
            `${only === a ? answer : 'refused'} ${only === b ? answer : 'refused'} ${await left()}`,
          )
        }
        for (let time = 0; time < times; time++) {
          const { plain, ask, seen, left } = await site(before, open)
          const said = await Promise.all([ask(plain, a, seen), ask(plain, b, seen)])
          const got = `${said.join(' ')} ${await left()}`
          if (answers.every(each => each === 'done')) met++
          if (!orders.includes(got))
            wrong.push(
              `${name}: ${a[0]} ${a[1]} meets ${b[0]} ${b[1]}\n    got ${got}\n    ${orders.join('\n    ')}`,
            )
        }
      }
  // Both would have been made alone, so one of them gave way.
  expect(met).toBeGreaterThan(0)
  expect(wrong.length, wrong.slice(0, 5).join('\n')).toBe(0)
}

describe('two operations sent at once', () => {
  it('are never both made on one connection', async () => {
    const client = await PGlite.create()
    const layer = databaseLayer(drizzleLite({ client }))
    const run: Store['rows'] = async statement =>
      (await client.query<Record<string, unknown>>(statement)).rows
    await race(() => openPostgres(layer, run), 11, 1)
    await client.close()
  }, 120_000)

  it.skipIf(url === undefined)(
    'are never both made, each on a connection of its own',
    async () => {
      const db = drizzle(inSchema(url ?? 'postgres://unnamed', 'cms_meeting'))
      const run: Store['rows'] = async statement =>
        (await db.execute<Record<string, unknown>>(sql.raw(statement))).rows
      await run('create schema if not exists cms_meeting')
      await race(() => openPostgres(databaseLayer(db), run), 1, 2)
      await run('drop schema cms_meeting cascade')
      await db.$client.end()
    },
    600_000,
  )
})
