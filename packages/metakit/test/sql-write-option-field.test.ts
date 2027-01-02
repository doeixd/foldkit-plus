import { DatabaseSync } from 'node:sqlite'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Opt, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { optionFields } from './support/optionFields.js'

it.each(optionFields)('SQLite replays guarded writes to Option field %#', ({ o, some }) => {
  const state = Schema.Struct({ o, source: o })
  const value = Option.getOrThrow<Option.Option.Value<typeof o.Type>>(some)
  const scalar = typeof value === 'number'
  const suffix = scalar ? '' : '_x'
  const full = state.make({ o: some, source: some })
  const empty = state.make({ o: Option.none<never>(), source: some })
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE t (o${suffix} INTEGER, source${suffix} INTEGER)`)
    const insert = db.prepare('INSERT INTO t VALUES (?, 0)')
    const read = db.prepare(`SELECT o${suffix} AS held, source${suffix} AS original FROM t`)
    for (const action of ['fill', 'clear', 'copy'] as const) {
      const clear = action === 'clear'
      const write = Transition.make({
        state,
        input: Schema.Struct({}),
        when: ({ state }) => (clear ? Opt.isSome(state.o) : Opt.isNone(state.o)),
        apply: ({ state }) => {
          if (action === 'copy') return [Transition.set(state.o, state.source)]
          return [Transition.set(state.o, clear ? null : value)]
        },
      })
      const update = Sql.toUpdate('t', write, {}, { dialect: 'sqlite' })
      const before = clear ? full : empty
      const after = Result.getOrThrow(Transition.step(write, before, {})).state
      expect(after).toEqual(clear ? empty : full)
      if (!scalar && action === 'copy') {
        expect(Result.isFailure(update) && update.failure.message).toContain(
          'the write of o: "state.source" is copied whole, and a struct read whole has no column',
        )
        continue
      }

      const { text, params } = Result.getOrThrow(update)
      const apply = db.prepare(text)
      insert.run(clear ? 0 : null)
      expect(apply.run(...params).changes).toBe(1)
      const stored = { held: clear ? null : 0, original: 0 }
      expect(read.get()).toEqual(stored)
      const again = Transition.step(write, after, {})
      expect(Result.isFailure(again) && again.failure.why).toEqual({ _tag: 'Guard', answer: false })
      expect(apply.run(...params).changes).toBe(0)
      expect(read.get()).toEqual(stored)
      db.exec('DELETE FROM t')
    }
  } finally {
    db.close()
  }
})
