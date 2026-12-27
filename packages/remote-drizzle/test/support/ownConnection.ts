/** Connections of their own to a real Postgres, so that one writer can be sent while another stands. */
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'

type Sent = string | { readonly text: string }
/** `client`, whose statements lock no row they read. */
const unlocking = <Client extends object>(client: Client): Client =>
  new Proxy(client, {
    get: (target, key) => {
      const member = Reflect.get(target, key, target)
      if (typeof member !== 'function') return member
      if (key !== 'query') return member.bind(target)
      const bare = (text: string) => text.replace(' for share', '')
      return (sent: Sent, ...rest: ReadonlyArray<unknown>) =>
        member.call(
          target,
          typeof sent === 'string' ? bare(sent) : { ...sent, text: bare(sent.text) },
          ...rest,
        )
    },
  })

/** One connection, and the end of what is sent on it: over, or waiting for a lock. */
export interface OwnConnection {
  readonly database: NodePgDatabase
  readonly query: (statement: string) => Promise<unknown>
  /** `sent`, once it is over or its connection waits for another: which of the two. */
  readonly settles: (sent: Promise<unknown>) => Promise<'over' | 'waits'>
}

/** Runs `use` over a connection taken from `url`'s pool; one that does not lock where `locks` is false. */
export const ownConnections = (url: string | undefined) => {
  const database = drizzle(url ?? 'postgres://unnamed')
  const run = async (statement: string) => (await database.execute(sql.raw(statement))).rows
  const connected = async <A>(
    use: (other: OwnConnection) => Promise<A>,
    locks = true,
  ): Promise<A> => {
    const client = await database.$client.connect()
    try {
      const { rows } = await client.query('select pg_backend_pid() as pid')
      const pid = Number(rows[0].pid)
      return await use({
        database: drizzle({ client: locks ? client : unlocking(client) }),
        query: statement => client.query(statement),
        settles: async sent => {
          let over = false
          const done = () => {
            over = true
          }
          sent.then(done, done)
          while (!over) {
            const [waiting] = await run(`select cardinality(pg_blocking_pids(${pid})) as by`)
            if (Number(waiting?.['by']) > 0) return 'waits'
          }
          return 'over'
        },
      })
    } finally {
      // Closed, not given back: a failed test may leave it in a transaction.
      client.release(true)
    }
  }
  return { database, run, connected }
}
