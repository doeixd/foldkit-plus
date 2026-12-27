/**
 * A write on Postgres beside others: run again where Postgres undid it for one
 * of them, and, for `writer`'s `isolation: 'serializable'`, as one serializable
 * transaction. That level is asked for where the transaction is opened, so the
 * option is an instruction and not a claim about how the database is set.
 */
import { sql, type SQL } from 'drizzle-orm'
import { Clock, Effect, Exit, Option, Schedule } from 'effect'
import { Diagnostics } from 'foldkit-remote'
import { RemoteServerError } from 'foldkit-remote-server'
import { DrizzleDatabase, type DrizzleDatabaseService } from './database.js'
import { statementFailed, writeUndone } from './diagnostics.js'
import { hasNoTransactions, isPostgresTransaction } from './dialect.js'

interface PostgresDatabase {
  readonly transaction: <A>(
    run: (tx: DrizzleDatabaseService) => Promise<A>,
    config?: { readonly isolationLevel: 'serializable' },
  ) => Promise<A>
}

type Levels = ReadonlyArray<{ readonly level?: unknown }>

interface PostgresTransaction {
  /** The rows alone or beside what else the driver says of them. */
  readonly execute: (query: SQL) => PromiseLike<Levels | { readonly rows: Levels }>
}

/**
 * The pauses before a write Postgres rolled back for another beside it is run again: eight, from
 * 4 ms to 512, about a second in all. Run again at once it can meet the same one: a transaction
 * that is committing already rolls others back while its row is not seen yet, and a rerun takes
 * under 2 ms. Drawn, so two that undid each other do not meet again in step.
 */
const PAUSES = Schedule.exponential('4 millis').pipe(Schedule.jittered, Schedule.upTo({ times: 8 }))

/**
 * Postgres's codes for a transaction rolled back for what ran beside it: a serialization failure, a
 * deadlock. Not `55P03`: only a `lock_timeout` of yours gives a writer that, and waiting again
 * would outlast it.
 */
const RACED = new Set(['40001', '40P01'])

/**
 * Whether `error`, or what caused it, is Postgres rolling a transaction back
 * because another ran beside it. Nothing of it is stored, and the same
 * transaction may be run again. A writer does so itself where it opened the
 * transaction; where yours is open, run yours again.
 */
export const isSerializationFailure = (error: unknown): boolean => {
  const seen = new Set<unknown>()
  for (let at = error; typeof at === 'object' && at !== null && !seen.has(at);) {
    seen.add(at)
    if ('code' in at && RACED.has(String(at.code))) return true
    at = 'cause' in at ? at.cause : undefined
  }
  return false
}

/** Each open transaction's level, asked of the server once. */
const levels = new WeakMap<object, Promise<string>>()

const levelOf = (tx: DrizzleDatabaseService): Promise<string> => {
  const known = levels.get(tx)
  if (known !== undefined) return known
  const asked = Promise.resolve(
    (tx as unknown as PostgresTransaction).execute(
      sql`select current_setting('transaction_isolation') as level`,
    ),
  ).then(answer => String(('rows' in answer ? answer.rows : answer)[0]?.level))
  levels.set(tx, asked)
  return asked
}

/** A statement the database refused: reported, and answered as the server's error. */
export const databaseFailed = (cause: unknown) =>
  Diagnostics.report(statementFailed('Database write failed', cause)).pipe(
    Effect.andThen(new RemoteServerError({ message: 'Database write failed', cause })),
  )

/** `write` in the caller's own transaction, refused where that is not serializable. */
const within = <A, E, R>(
  name: string,
  tx: DrizzleDatabaseService,
  write: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | RemoteServerError, R> =>
  Effect.tryPromise({ try: () => levelOf(tx), catch: error => error }).pipe(
    Effect.catch(databaseFailed),
    Effect.flatMap((level): Effect.Effect<A, E | RemoteServerError, R> =>
      level === 'serializable'
        ? write
        : Effect.fail(
            new RemoteServerError({
              message: `[foldkit-remote-drizzle] ${name}'s writer is { isolation: 'serializable' }, and the transaction it was given runs at ${level}; open it with { isolationLevel: 'serializable' }`,
            }),
          ),
    ),
  )

/**
 * `write`'s own exit, run in a transaction of `database`, or a savepoint where it is one already;
 * it fails where the transaction itself does.
 */
export const transacting = <A, E, R>(
  database: DrizzleDatabaseService,
  write: Effect.Effect<A, E, R>,
  config?: { readonly isolationLevel: 'serializable' },
): Effect.Effect<Exit.Exit<A, E>, unknown, Exclude<R, DrizzleDatabase>> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Exclude<R, DrizzleDatabase>>()
    const failed = Symbol('transaction.failed')
    return yield* Effect.tryPromise({
      try: async signal => {
        let done: Exit.Exit<A, E> | undefined
        await (database as unknown as PostgresDatabase)
          .transaction(async tx => {
            done = await Effect.runPromiseExitWith(context)(
              write.pipe(Effect.provideService(DrizzleDatabase, tx)),
              { signal },
            )
            // It must leave as a rejection, or Drizzle commits what a failed write wrote.
            if (Exit.isFailure(done)) throw failed
          }, config)
          .catch(error => {
            if (error !== failed) throw error
          })
        return done!
      },
      catch: error => error,
    })
  })

/**
 * Whether `error`, which is no serialization failure, is Postgres undoing a write for another
 * one all the same. Asked of the database once the write is undone.
 */
type AlsoUndone = (error: unknown) => Effect.Effect<boolean, never, DrizzleDatabase>
const nothingElse: AlsoUndone = () => Effect.succeed(false)

/**
 * `write`, run again whole each time Postgres undid it for another write. Only for a write that
 * begins its own transaction or is one statement, and asks nothing once it has landed: then one
 * that failed so left nothing, and running it again cannot write twice. It pauses between runs,
 * outside any transaction, so no connection is held meanwhile.
 */
const untilUndisturbed = <A, E, R>(
  write: Effect.Effect<A, E, R>,
  alsoUndone: AlsoUndone,
): Effect.Effect<A, E, R | DrizzleDatabase> =>
  Effect.gen(function* () {
    const began = yield* Clock.currentTimeMillis
    let attempts = 0
    const attempting = Effect.gen(function* () {
      attempts++
      const held = Diagnostics.collect()
      const done = yield* Effect.exit(
        write.pipe(Effect.provideService(Diagnostics.Reporter, held.report)),
      )
      const failed = Exit.findErrorOption(done)
      const attempt = { done, reported: held.reported }
      const undone =
        Option.isSome(failed) &&
        (isSerializationFailure(failed.value) || (yield* alsoUndone(failed.value)))
      return yield* undone ? Effect.fail(attempt) : Effect.succeed(attempt)
    })
    const { done, reported } = yield* Effect.retryOrElse(attempting, PAUSES, ({ done, reported }) =>
      Effect.map(Clock.currentTimeMillis, now => ({
        done,
        reported: [...reported, writeUndone(attempts, now - began)],
      })),
    )
    // Told only of the attempt that is answered: one run again failed nothing.
    for (const said of reported) yield* Diagnostics.report(said)
    return yield* done
  })

/** `write` at the database's own level: once in a transaction you opened, else run again where another undid it. */
export const undisturbed = <A, E, R>(
  write: Effect.Effect<A, E, R>,
  alsoUndone: AlsoUndone = nothingElse,
): Effect.Effect<A, E, R | DrizzleDatabase> =>
  Effect.flatMap(DrizzleDatabase, database =>
    isPostgresTransaction(database) ? write : untilUndisturbed(write, alsoUndone),
  )

/** `write`, of the writer of `name`, as one serializable transaction: the one open, or its own. */
export const serializably =
  (name: string) =>
  <A, E, R>(
    write: Effect.Effect<A, E, R>,
    alsoUndone: AlsoUndone = nothingElse,
  ): Effect.Effect<A, E | RemoteServerError, R | DrizzleDatabase> =>
    Effect.flatMap(
      DrizzleDatabase,
      (database): Effect.Effect<A, E | RemoteServerError, R | DrizzleDatabase> => {
        if (isPostgresTransaction(database)) return within(name, database, write)
        if (hasNoTransactions(database))
          return Effect.fail(
            new RemoteServerError({
              message: `[foldkit-remote-drizzle] ${name}'s writer is { isolation: 'serializable' }, and its database's driver has no transactions; use one that has (for Neon, drizzle-orm/neon-serverless), or leave the option out and declare the foreign key that holds the relation`,
            }),
          )
        const opened = transacting(database, write, { isolationLevel: 'serializable' }).pipe(
          Effect.catch(databaseFailed),
          Effect.flatten,
        )
        return untilUndisturbed(opened, alsoUndone)
      },
    )
