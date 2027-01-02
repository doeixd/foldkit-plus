// @vitest-environment node
/**
 * Two operations on one entry, the second made whole while the first is between
 * two of its statements, as another connection's can be on Postgres at read
 * committed. Both are asked of the version both were shown, so one is made and
 * the other is refused, and what is left is what the one made leaves alone.
 */
import { Effect, Exit, Layer, Option } from 'effect'
import { Cms, type Transition } from 'foldkit-cms'
import { DrizzleDatabase } from 'foldkit-remote-drizzle'
import { describe, expect, it } from 'vitest'
import type { Transaction } from '../src/index.js'
import { asks, befores, serve, site, type Store } from './site.js'

// ---- One operation between another's statements.

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null
/** `builder`, whose statement waits for `before` when it is sent. */
const waiting = (builder: object, before: () => Promise<void>): object =>
  new Proxy(builder, {
    get: (target, key) => {
      if (key === 'then')
        return (done: (value: unknown) => unknown, failed: (error: unknown) => unknown) =>
          before()
            .then(() => target)
            .then(done, failed)
      const member: unknown = Reflect.get(target, key, target)
      if (typeof member !== 'function') return member
      return (...given: Array<unknown>) => {
        const made: unknown = Reflect.apply(member, target, given)
        return isObject(made) ? waiting(made, before) : made
      }
    },
  })
const statements: ReadonlyArray<string | symbol> = ['select', 'insert', 'update', 'delete']
/** `store`, whose n-th statement waits for `meanwhile`; `count` says how many were sent before the first write. */
const interrupted = (store: Store, n: number, meanwhile: () => Promise<void>) => {
  let sent = 0
  let first: number | undefined
  const layer = Layer.effect(
    DrizzleDatabase,
    Effect.map(
      DrizzleDatabase,
      database =>
        new Proxy(database, {
          get: (target, key) => {
            const member: unknown = Reflect.get(target, key, target)
            if (typeof member !== 'function') return member
            if (!statements.includes(key)) return member.bind(target)
            return (...given: Array<unknown>) =>
              waiting(Reflect.apply(member, target, given) as object, async () => {
                sent++
                const writes = key !== 'select' && first === undefined
                if (writes) first = sent
                // Once it has written, the row it wrote is locked: nobody else's operation gets in.
                if (sent === n && (first === undefined || first === n)) await meanwhile()
                if (writes) await store.rows('begin')
              })
          },
        }),
    ),
  ).pipe(Layer.provide(store.layer))
  /** The work's own transaction, begun with its first write as far as anyone else can tell. */
  const transaction: Transaction = work =>
    Effect.onExit(work, exit =>
      Effect.promise(async () => {
        if (first !== undefined) await store.rows(Exit.isSuccess(exit) ? 'commit' : 'rollback')
        first = undefined
      }),
    )
  return { store: { ...store, layer }, transaction }
}

describe('two operations on one entry', () => {
  it.each(Object.entries(befores))(
    'are never both made: %s',
    async (_name, before) => {
      const wrong: Array<string> = []
      for (const a of asks('Mine'))
        for (const b of asks('Theirs')) {
          const orders: Array<string> = []
          for (const only of [a, b]) {
            const { store, plain, ask, seen, left } = await site(before)
            const answer = await ask(plain, only, seen)
            orders.push(
              `${only === a ? answer : 'refused'} ${only === b ? answer : 'refused'} ${await left()}`,
            )
            await store.close()
          }
          for (let n = 1; ; n++) {
            const { store, over, plain, ask, seen, left } = await site(before)
            let theirs = 'not asked'
            const met = interrupted(store, n, async () => {
              theirs = await ask(plain, b, seen)
            })
            const mine = await ask(over(met.store, met.transaction), a, seen)
            const got = `${mine} ${theirs} ${await left()}`
            await store.close()
            if (theirs === 'not asked') break
            if (!orders.includes(got))
              wrong.push(
                `${a[0]} ${a[1]} meets ${b[0]} ${b[1]} at statement ${n}\n    got ${got}\n    ${orders.join('\n    ')}`,
              )
          }
        }
      expect(wrong.length, wrong.slice(0, 5).join('\n')).toBe(0)
    },
    120_000,
  )
})

const transitionOf: Readonly<Record<string, Transition>> = {
  CmsSaveDraft: 'save',
  CmsDiscardDraft: 'discard',
  CmsPublish: 'publish',
  CmsUnpublish: 'unpublish',
  CmsSchedule: 'schedule',
  CmsUnschedule: 'unschedule',
  CmsArchive: 'archive',
  CmsUnarchive: 'unarchive',
  CmsRestore: 'restore',
}

describe('an operation that is made', () => {
  it('leaves the entry at a version of its own, which it answers, and writes what `Cms.rules` says and all of it', async () => {
    const written = new Map<Transition, Set<string>>()
    for (const before of Object.values(befores))
      for (const each of asks('Mine')) {
        const { store, plain, ask, seen, said } = await site(before)
        const look = async () => ({
          entry: await store.rows(
            'select id, target_id, label, archived_at, revision from cms_entries',
          ),
          draft: await store.rows('select * from cms_drafts'),
          row: await store.rows('select * from posts'),
          revisions: await store.rows('select * from cms_revisions'),
        })
        const [held, answer] = [await look(), await ask(plain, each, seen)]
        const [then, stamps] = [
          await look(),
          await store.rows('select version, last_change from cms_entries'),
        ]
        await store.close()
        const changed = (['entry', 'draft', 'row', 'revisions'] as const).filter(
          part => JSON.stringify(held[part]) !== JSON.stringify(then[part]),
        )
        const transition = transitionOf[each[1]]!
        if (answer === 'refused') {
          expect(changed, transition).toEqual([])
          continue
        }
        // Something never published leaves nothing when it is discarded.
        const { version } = said() as { readonly version: string | null }
        expect(version).not.toBe(seen)
        expect(stamps).toEqual(version === null ? [] : [{ version, last_change: transition }])
        expect(then.entry).toHaveLength(version === null ? 0 : 1)
        written.set(transition, new Set([...(written.get(transition) ?? []), ...changed]))
      }
    expect(
      Object.fromEntries(
        [...written].map(([transition, parts]) => [transition, [...parts].sort()]),
      ),
    ).toEqual(
      Object.fromEntries(
        Cms.transitions.map(transition => [transition, [...Cms.rules[transition].changes].sort()]),
      ),
    )
  })
})

describe('a schedule that comes due while the entry is changed', () => {
  it('publishes the draft that was promised, or passes the entry over', async () => {
    const wrong: Array<string> = []
    const before = befores['a scheduled draft']!
    const due = async (server: ReturnType<typeof serve>) => {
      const exit = await server.due(new Date('2026-06-03T00:00:00.000Z'))
      return Exit.isSuccess(exit) ? JSON.stringify(exit.value) : 'failed'
    }
    for (const b of asks('Theirs')) {
      const orders: Array<string> = []
      for (const order of ['due', 'theirs', 'theirs, due']) {
        const { store, plain, ask, seen, left } = await site(before)
        const theirs = order === 'due' ? 'refused' : await ask(plain, b, seen)
        const answer = order === 'theirs' ? '[]' : await due(plain)
        orders.push(`${answer} ${theirs} ${await left()}`)
        await store.close()
      }
      for (let n = 1; ; n++) {
        const { store, over, plain, ask, seen, left } = await site(before)
        let theirs = 'not asked'
        const met = interrupted(store, n, async () => {
          theirs = await ask(plain, b, seen)
        })
        const got = `${await due(over(met.store, met.transaction))} ${theirs} ${await left()}`
        await store.close()
        if (theirs === 'not asked') break
        if (!orders.includes(got))
          wrong.push(`${b[1]} at statement ${n}\n    got ${got}\n    ${orders.join('\n    ')}`)
      }
    }
    expect(wrong.length, wrong.slice(0, 5).join('\n')).toBe(0)
  })
})
