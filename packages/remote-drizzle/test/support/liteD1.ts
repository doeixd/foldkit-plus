/**
 * D1's interface over a `node:sqlite` database: what Drizzle calls of it, each
 * batch one transaction. Miniflare's takes a second for a race, which leaves
 * too few of them to meet a narrow one; a few are run there too, so that this
 * is not all that is asked.
 */
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

/** A value of whatever a D1 binding is given or gives. */
type Any = ReturnType<typeof Reflect.get>

const bound = (value: unknown): SQLInputValue => {
  if (typeof value === 'boolean') return Number(value)
  if (value === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported")
  return value as SQLInputValue // cast: `node:sqlite` throws for any other
}

/** D1 tells SQLite's own message, under a name of its own and with no code. */
const told = <A>(run: () => A): A => {
  try {
    return run()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `D1_ERROR: ${message}${message.includes('constraint') ? ': SQLITE_CONSTRAINT' : ''}`,
    )
  }
}

export const liteD1 = (database: DatabaseSync): Any => {
  const running = new WeakMap<object, () => Any>()
  const statement = (text: string, values: ReadonlyArray<unknown>): Any => {
    const all = () =>
      told(() => ({
        success: true,
        meta: {},
        results: database
          .prepare(text)
          .all(...values.map(bound))
          .map(row => ({ ...row })),
      }))
    const made = {
      bind: (...next: ReadonlyArray<unknown>) => statement(text, next),
      all: async () => all(),
      run: async () => all(),
      first: async () => all().results[0] ?? null,
      raw: async () =>
        told(() => {
          const prepared = database.prepare(text)
          prepared.setReturnArrays(true)
          return prepared.all(...values.map(bound))
        }),
    }
    running.set(made, all)
    return made
  }
  return {
    prepare: (text: string) => statement(text, []),
    batch: async (each: ReadonlyArray<object>) => {
      database.exec('begin')
      try {
        const answers = each.map(one => running.get(one)!())
        database.exec('commit')
        return answers
      } catch (error) {
        database.exec('rollback')
        throw error
      }
    },
  }
}
