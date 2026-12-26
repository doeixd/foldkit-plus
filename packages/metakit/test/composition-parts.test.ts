/**
 * A term put in place of a read is read as its value would be: what each door
 * composes answers as its parts do when they are run one after the other, for
 * every kind of value and every way the second part may read it.
 */
import { Expr, Node, Opt, Rec } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Policy from '@doeixd/metakit/policy'
import { Result, Schema } from 'effect'
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { answer, type Kind, kinds, reads } from './support/readKinds.js'

const { Unknown } = Schema
type Term = Expr.Expr<any, any>

/** A door that puts the read of `a` where `second` reads `b`, run over a value of `a`. */
type Door = (kind: Kind, first: Term, second: Term) => (a: unknown) => unknown
const over = (term: Term) => Fn.make({ b: Unknown }, () => term)
const doors: Readonly<Record<string, Door>> = {
  'Fn.compose': ({ field }, first, second) => {
    const fn = Fn.compose(
      Fn.make({ a: field }, () => first),
      over(second),
    )
    return a => Fn.run(fn, { a: Schema.encodeUnknownSync(field)(a) })
  },
  'Fn.contramap': ({ field }, first, second) => {
    const fn = Fn.contramap(over(second), { a: field }, () => ({ b: first }))
    return a => Fn.run(fn, { a: Schema.encodeUnknownSync(field)(a) })
  },
  'f.bare': (_, first, second) => {
    const term: Term = over(second).bare({ b: first })
    return a => Expr.eval(term, { a })
  },
  'Policy.substituteNext': (_, first, second) => {
    const term = Policy.substituteNext(within(second, 'next'), { b: within(first, 'row') } as any)
    return a => Expr.eval(term as Term, { row: { a } })
  },
}

/** `term` over one slice of an environment. */
const within = (term: Term, slice: string): Term => Expr.fromNode(Node.inSlice(term.node, [slice]))
const migrated = (migration: any, value: unknown) =>
  Result.getOrThrow(Migration.run(migration, value) as Result.Result<any, unknown>)
const moving = (from: Schema.Top, to: Schema.Top, transform: Term): any =>
  Migration.make({ from, to, transform: () => within(transform, 'from') } as any)

const partsOf = (first: Term, second: Term) => (a: unknown) =>
  Expr.eval(second, { b: Expr.eval(first, { a }) })

const sources = reads.slice(0, 2)
const asked = { whole: (read: any) => read, isNone: (read: any) => Opt.isNone(read) }

/** A write does not say whether its place stores an `Option`: a read of the whole of it as it is held is refused by name. */
const refusesWritten = (door: string, read: string, inside: ReadonlyArray<string>): boolean =>
  door === 'Policy.substituteNext' && inside.length === 0 && /^(value|exact), /.test(read)

describe.each(Object.entries(doors))('%s answers as its parts', (doorName, door) => {
  it.each(Object.entries(kinds))('%s', (_, kind) => {
    const wrong: Array<string> = []
    let answered = 0
    for (const source of sources)
      for (const read of reads)
        for (const inside of [[], ...(kind.inside ?? [])])
          for (const [name, ask] of Object.entries(asked)) {
            const first = source.at(kind.field, [], 'a')
            const second = ask(read.at(kind.field, inside))
            const parts = partsOf(first, second)
            if (refusesWritten(doorName, read.name, inside)) {
              expect(() => door(kind, first, second)).toThrow(/takes a written value as it is held/)
              continue
            }
            const composed = door(kind, first, second)
            for (const a of kind.values) {
              const expected = answer(() => parts(a))
              if (expected !== 'refused') answered++
              const given = answer(() => composed(a))
              if (given !== expected)
                wrong.push(
                  `${source.name} then ${read.name}, ${name} of ${inside.join('.')} of ${inspect(a)}: ${given}, not ${expected}`,
                )
            }
          }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(kind.values.length)
  })
})

/** The kinds a record stores in an `Option`: a read that takes one as it is held is refused by name. */
const storedInOption = new Set([
  'an Option',
  'null or an Option',
  'an Option of a record',
  'an Option of a record that holds one',
])

describe('Migration.compose answers as its migrations run one after the other', () => {
  it.each(Object.entries(kinds))('%s', (name, kind) => {
    const wrong: Array<string> = []
    const refused = new Set<string>()
    let answered = 0
    const Middle = Schema.Struct({ b: kind.field })
    const one = moving(
      Schema.Struct({ a: kind.field }),
      Middle,
      Rec.make(Middle, { b: reads[0]!.at(kind.field, [], 'a') } as any) as Term,
    )
    const To = Schema.Struct({ c: Unknown })
    for (const read of reads)
      for (const inside of [[], ...(kind.inside ?? [])])
        for (const [asks, ask] of Object.entries(asked)) {
          const two = moving(
            Middle,
            To,
            Rec.make(To, { c: ask(read.at(kind.field, inside)) } as any) as Term,
          )
          const composed = Result.try(() => Migration.compose(one, two))
          if (Result.isFailure(composed)) {
            expect(String(composed.failure)).toMatch(/the read of "from\.b[^"]*" (takes|converts)/)
            refused.add(read.name)
            continue
          }
          const both = composed.success
          for (const a of kind.values) {
            const expected = answer(() => migrated(two, migrated(one, { a })))
            if (expected !== 'refused') answered++
            const given = answer(() => migrated(both, { a }))
            if (given !== expected)
              wrong.push(
                `${read.name}, ${asks} of ${inside.join('.')} of ${inspect(a)}: ${given}, not ${expected}`,
              )
          }
        }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(0)
    expect([...refused].filter(name => !/^(value|exact), /.test(name))).toEqual([])
    expect(refused.size > 0).toBe(storedInOption.has(name))
  })
})
