/**
 * A link whose target is deleted while the write that sets it runs. On
 * Postgres the statement finds the target there, and the foreign key, looking
 * again as the statement ends, finds it gone and fails the write. The driver
 * says which constraint failed in fields of its own (`23503`), and the
 * catalog says which column that constraint holds: so the write is refused as
 * one to a row already gone is. SQLite never says which foreign key failed, and
 * runs no other write inside a statement.
 */
import { getTableName, is, sql, type AnyColumn, type SQL, type Table } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { Effect, Exit, Option } from 'effect'
import { Diagnostics } from 'foldkit-remote'
import type { RemoteServerError } from 'foldkit-remote-server'
import { DrizzleDatabase, type DrizzleDatabaseService } from './database.js'
import { isPostgresTransaction, postgresOperations } from './dialect.js'
import { databaseFailed, transacting } from './serializable.js'

/** A link's column, and the table it leads to. */
interface Link {
  readonly column: AnyColumn
  readonly target: Table
}

/** A link a write sets, and how the write is refused where the row it leads to is gone. */
export interface SetLink<Refusal> extends Link {
  readonly refusal: Refusal
}

interface Constraint {
  readonly schema: string
  readonly table: string
  readonly name: string
}

/** A key fails as a foreign key does, and since Postgres 18 one that says `on delete restrict` by a code of its own. */
const KEY_FAILED = new Set(['23503', '23001'])

/** The foreign key `error`, or what caused it, says failed: as `pg` and PGlite name its fields, or as `postgres` does. */
export const failedForeignKey = (error: unknown): Option.Option<Constraint> => {
  const seen = new Set<unknown>()
  for (let at = error; typeof at === 'object' && at !== null && !seen.has(at);) {
    seen.add(at)
    if ('code' in at && KEY_FAILED.has(String(at.code))) {
      const said = at as Readonly<Record<string, unknown>>
      const schema = said['schema'] ?? said['schema_name']
      const table = said['table'] ?? said['table_name']
      const name = said['constraint'] ?? said['constraint_name']
      return typeof schema === 'string' && typeof table === 'string' && typeof name === 'string'
        ? Option.some({ schema, table, name })
        : Option.none()
    }
    at = 'cause' in at ? at.cause : undefined
  }
  return Option.none()
}

/** `table`'s name as `to_regclass` reads it: found by the search path where it declares no schema. */
const regclass = (table: Table): SQL => {
  const { schema } = postgresOperations().tableConfig(table)
  const name = [...(schema === undefined ? [] : [schema]), getTableName(table)]
    .map(part => `"${part.replaceAll('"', '""')}"`)
    .join('.')
  return sql`to_regclass(${name}::text)`
}

type Found = ReadonlyArray<unknown>
interface Executes {
  /** The rows alone or beside what else the driver says of them. */
  readonly execute: (query: SQL) => PromiseLike<Found | { readonly rows: Found }>
}

/** Whether `failed` is the foreign key of `table` on `link`'s column alone, to the table it leads to. */
const holds = (
  database: DrizzleDatabaseService,
  failed: Constraint,
  table: Table,
  { column, target }: Link,
): Effect.Effect<boolean> =>
  Effect.tryPromise(() =>
    Promise.resolve(
      (database as unknown as Executes).execute(sql`
        select 1 from pg_catalog.pg_constraint c
          join pg_catalog.pg_class r on r.oid = c.conrelid
          join pg_catalog.pg_namespace n on n.oid = r.relnamespace
        where c.contype = 'f' and c.conname = ${failed.name}
          and n.nspname = ${failed.schema} and r.relname = ${failed.table}
          and c.conrelid = ${regclass(table)} and c.confrelid = ${regclass(target)}
          and c.conkey = array[(select a.attnum from pg_catalog.pg_attribute a
            where a.attrelid = c.conrelid and a.attname = ${column.name})]`),
    ),
  ).pipe(
    Effect.map(found => ('rows' in found ? found.rows : found).length > 0),
    // Not known, so the write's own failure is what is reported and answered.
    Effect.orElseSucceed(() => false),
  )

/**
 * `write` of a row of `table`, refused by the first of `links` whose foreign
 * key failed it; any other failure stays the write's own. In a transaction
 * already open it runs in a savepoint, so a refusal leaves that one usable, as
 * a refusal the statement gives does.
 */
export const refusingGone = <A, E, R, Refusal>(
  table: Table,
  links: ReadonlyArray<SetLink<Refusal>>,
  write: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | Refusal | RemoteServerError, R | DrizzleDatabase> =>
  Effect.gen(function* () {
    if (links.length === 0 || is(table, SQLiteTable)) return yield* write
    const database = yield* DrizzleDatabase
    // Told only of a write that failed the server: one refused failed nothing.
    const held = Diagnostics.collect()
    const quiet = write.pipe(Effect.provideService(Diagnostics.Reporter, held.report))
    const done = isPostgresTransaction(database)
      ? yield* transacting(database, quiet).pipe(Effect.catch(databaseFailed))
      : yield* Effect.exit(quiet)
    const failed = Option.flatMap(Exit.findErrorOption(done), failedForeignKey)
    if (Option.isSome(failed))
      for (const link of links)
        if (yield* holds(database, failed.value, table, link))
          return yield* Effect.fail(link.refusal)
    for (const said of held.reported) yield* Diagnostics.report(said)
    return yield* done
  })

/**
 * Whether `error` is a delete refused by the foreign key of one of `pointers`: declared links to
 * what it removes. The delete found none in its way, so the row pointing there was linked since,
 * and the delete run again finds it.
 */
export const linkedSince =
  (pointers: ReadonlyArray<Link & { readonly table: Table }>) =>
  (error: unknown): Effect.Effect<boolean, never, DrizzleDatabase> =>
    Effect.gen(function* () {
      const failed = failedForeignKey(error)
      if (Option.isNone(failed)) return false
      const database = yield* DrizzleDatabase
      for (const pointer of pointers)
        if (yield* holds(database, failed.value, pointer.table, pointer)) return true
      return false
    })
