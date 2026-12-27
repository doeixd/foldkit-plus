// @vitest-environment node
/**
 * That the rows an update's rule was decided by stay as they were until it commits, on a real
 * Postgres at read committed (#987): another writer who would change one waits, and an update that
 * waited for one judges it as it then is. And what a lock cannot hold: a row that is not there.
 *
 * Each race is put in order by who waits for whom, asked of the server, not by time. It needs a
 * server of many connections, which PGlite (one) cannot be, and runs when `FOLDKIT_LOCALE_PG`
 * names one, as CI does. Each is run again over a connection that takes the lock out of the
 * statement, and then goes the other way: it is the lock that the race turns on.
 */
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Expr, type Predicate } from 'foldkit-entity'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Folder, heldFolders, openHold, type Answer } from './support/heldFolders.js'

const pg = process.env.FOLDKIT_LOCALE_PG
const store = heldFolders('held_race')
const parentM = Expr.path(Folder.relations.parent, Folder.fields.m)
const grandM = Expr.path(Folder.relations.parent, parentM)
const parentIs3 = Expr.eq(parentM, 3)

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

describe.skipIf(pg === undefined)('the rows an update is judged by, beside another writer', () => {
  const database = drizzle(pg ?? 'postgres://unnamed')
  const run = async (statement: string) => (await database.execute(sql.raw(statement))).rows
  const folder = async (id: string) =>
    (await run(`select m, said, parent from held_race_folders where id = '${id}'`))[0]
  beforeAll(async () => {
    await run(store.drop)
    await run(store.create)
  }, 60_000)
  afterAll(async () => {
    await run(store.drop)
    await database.$client.end()
  })
  beforeEach(() => run(store.fill))

  /** A connection of its own, and the end of what is sent on it: over, or waiting for a lock. */
  const connected = async <A>(
    use: (other: {
      readonly database: NodePgDatabase
      readonly query: (statement: string) => Promise<unknown>
      /** `sent`, once it is over or its connection waits for another: which of the two. */
      readonly settles: (sent: Promise<unknown>) => Promise<'over' | 'waits'>
    }) => Promise<A>,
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

  /** `statement` sent by another connection once `kid` is written and its transaction is still open. */
  const beside = (rule: Predicate, statement: string, locks?: boolean) =>
    connected(
      own =>
        connected(async other => {
          let sent: Promise<unknown> = Promise.resolve()
          const said = await own.database.transaction(async tx => {
            const answer = await store.update(tx, rule, { id: 'kid' })
            sent = other.query(statement)
            return [answer, await other.settles(sent)]
          })
          await sent
          return said
        }),
      locks,
    )

  const change = (id: string) => `update held_race_folders set m = 9 where id = '${id}'`

  it.each<readonly [string, Predicate, string]>([
    ['the row a path reaches', parentIs3, change('three')],
    ['a row deleted', parentIs3, `delete from held_race_folders where id = 'three'`],
    [
      'a row on the way, led elsewhere',
      Expr.eq(grandM, 3),
      `update held_race_folders set parent = 'nine' where id = 'three'`,
    ],
    ['the end of a path of two', Expr.eq(grandM, 3), change('top')],
    [
      'the row an exists found',
      openHold,
      `update held_race_holds set open = false where id = 'h1'`,
    ],
    [
      'the branch that holds',
      Expr.or(Expr.eq(parentM, 4), openHold),
      `delete from held_race_holds where id = 'h1'`,
    ],
    [
      'the other branch, which may be the one that holds next',
      Expr.or(parentIs3, openHold),
      change('three'),
    ],
  ])('makes who would change it wait: %s', async (_, rule, statement) => {
    expect(await beside(rule, statement)).toEqual(['landed', 'waits'])
    await run(store.fill)
    expect(await beside(rule, statement, false)).toEqual(['landed', 'over'])
  })

  it('makes no one wait for a row the rule did not read', async () => {
    expect(await beside(parentIs3, change('nine'))).toEqual(['landed', 'over'])
  })

  // What locks cannot hold, so `RemoteServer.write` still asks for a serializable writer.
  it('cannot stop the row that a rule holds for want of', async () => {
    await run(`delete from held_race_holds where folder = 'kid'`)
    expect(
      await beside(Expr.not(openHold), `insert into held_race_holds values ('late', true, 'kid')`),
    ).toEqual(['landed', 'over'])
  })

  /** An update sent while `before` is done and not yet committed by another, who commits once it waits. */
  const behind = (before: string, rule: Predicate, locks?: boolean) =>
    connected(neighbour =>
      connected(async own => {
        await neighbour.query('begin')
        await neighbour.query(before)
        const answered = store.update(own.database, rule, { id: 'kid' })
        const settled = await own.settles(answered)
        await neighbour.query('commit')
        return [settled, await answered] as const
      }, locks),
    )

  it.each<readonly [string, Predicate, string]>([
    ['changed', parentIs3, change('three')],
    ['deleted', parentIs3, `delete from held_race_folders where id = 'three'`],
    [
      'led to another',
      Expr.eq(grandM, 3),
      `update held_race_folders set parent = 'nine' where id = 'three'`,
    ],
  ])('judges a row it waited for as it then is: %s', async (_, rule, before) => {
    expect(await behind(before, rule)).toEqual(['waits', 'Forbidden'])
    expect(await folder('kid')).toMatchObject({ said: '', parent: 'three' })
    await run(store.fill)
    expect(await behind(before, rule, false)).toEqual(['over', 'landed'])
  })

  it('lands once a row it waited for holds after all', async () => {
    const renamed = `update held_race_folders set said = 'x' where id = 'three'`
    expect(await behind(renamed, parentIs3)).toEqual(['waits', 'landed'])
  })

  // One writer takes the right to `three` away and gives the right to `nine`, together. The folder
  // may be moved from the one to the other in neither order: before, `nine` is out of the rule,
  // after, `three` is. The update stands still between its two judgements while that is sent.
  it.each<readonly [boolean, ReadonlyArray<string>, string]>([
    [true, ['waits', 'waits', 'Forbidden'], 'three'],
    [false, ['waits', 'over', 'landed'], 'nine'],
  ])(
    'is judged by one moment before it writes and after, if it locks: %s',
    async (locks, ends, parent) => {
      await run(`
      create function held_race_stand() returns trigger language plpgsql as
        $$ begin perform pg_advisory_xact_lock(987); return new; end $$;
      create trigger held_race_stands after update of parent on held_race_folders
        for each row execute function held_race_stand()`)
      try {
        const said = await connected(gate =>
          connected(
            own =>
              connected(async other => {
                await gate.query('select pg_advisory_lock(987)')
                const moved = store.update(own.database, parentIs3, { id: 'kid', parent: 'nine' })
                const stood = await own.settles(moved)
                const swapped = other.query(
                  `update held_race_folders set m = 12 - m where id in ('three', 'nine')`,
                )
                const swap = await other.settles(swapped)
                await gate.query('select pg_advisory_unlock(987)')
                const answer = await moved
                await swapped
                return [stood, swap, answer]
              }),
            locks,
          ),
        )
        expect(said).toEqual(ends)
        expect(await folder('kid')).toMatchObject({ parent })
      } finally {
        await run(
          `drop trigger held_race_stands on held_race_folders; drop function held_race_stand()`,
        )
      }
    },
  )

  /** Counts each run of an update, the undone ones too: a sequence is not rolled back. */
  const counted = async (pause: string, race: () => Promise<ReadonlyArray<Answer>>) => {
    await run(`
      create sequence held_race_runs;
      create function held_race_count() returns trigger language plpgsql as
        $$ begin perform nextval('held_race_runs'); ${pause} return new; end $$;
      create trigger held_race_counts after update of said on held_race_folders
        for each row execute function held_race_count()`)
    try {
      const answers = await race()
      const [ran] = await run('select last_value as runs, is_called from held_race_runs')
      return { answers, runs: ran?.['is_called'] === true ? Number(ran['runs']) : 0 }
    } finally {
      await run(
        `drop trigger held_race_counts on held_race_folders; drop function held_race_count(); drop sequence held_race_runs`,
      )
    }
  }

  it('answers both of two updates that wait for each other’s row', async () => {
    // Each is the other's parent, and each has written its own row before it locks the other's.
    await run(`insert into held_race_folders values ('a', 3, '', 'b'), ('b', 3, '', 'a')`)
    const { answers, runs } = await counted('perform pg_advisory_xact_lock_shared(987);', () =>
      connected(gate =>
        connected(first =>
          connected(async second => {
            await gate.query('select pg_advisory_lock(987)')
            const sent = [
              store.update(first.database, parentIs3, { id: 'a', onlyAfter: true }),
              store.update(second.database, parentIs3, { id: 'b', onlyAfter: true }),
            ] as const
            expect([await first.settles(sent[0]), await second.settles(sent[1])]).toEqual([
              'waits',
              'waits',
            ])
            await gate.query('select pg_advisory_unlock(987)')
            return Promise.all(sent)
          }),
        ),
      ),
    )
    expect(answers).toEqual(['landed', 'landed'])
    // One of them twice: Postgres undid it to end the deadlock.
    expect(runs).toBe(3)
  }, 30_000)

  // Not a bound on time, which a shared machine has none of: the runs are what differ.
  // Serializable depends on the plan. By the key, each reads the parent's row, which none writes.
  // Told how small the table is (`analyze`), Postgres reads all of it, the others' rows too. It
  // remembers that when the table is filled anew, so the cases without come first.
  it('runs no update again for others under the same parent, however Postgres finds it', async () => {
    const many = Array.from({ length: 40 }, (_, index) => `c${index}`)
    for (const [level, analyzed] of [
      ['read committed', false],
      ['serializable', false],
      ['read committed', true],
      ['serializable', true],
    ] as const) {
      await run(store.fill)
      await run(
        `insert into held_race_folders values ${many.map(id => `('${id}', 1, '', 'three')`).join(', ')}`,
      )
      if (analyzed) await run('analyze held_race_folders')
      const began = performance.now()
      const { answers, runs } = await counted('', () =>
        Promise.all(many.map(id => store.update(database, parentIs3, { id }, level))),
      )
      const took = Math.round(performance.now() - began)
      console.info(
        `${level}${analyzed ? ', analyzed' : ''}: ${many.length} updates under one parent ran ${runs} times, ${took} ms, ${answers.filter(answer => answer === 'landed').length} landed`,
      )
      // At serializable one may be undone more often than it is run again: said above, not held.
      if (level === 'serializable') continue
      expect(answers).toEqual(many.map(() => 'landed'))
      expect(runs).toBe(many.length)
    }
  }, 60_000)
})
