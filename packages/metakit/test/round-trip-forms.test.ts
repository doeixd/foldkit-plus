/**
 * A round trip is asked of the composition of two migrations, so it is proved
 * only where they give back what they were given, run one after the other. A
 * composition that cannot be made leaves it undecided.
 */
import { Expr, Node, Opt, Rec } from '@doeixd/metakit'
import * as Migration from '@doeixd/metakit/migration'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Equal, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { kinds, reads } from './support/readKinds.js'

type Term = Expr.Expr<any, any>
const moving = (from: any, to: any, fields: Readonly<Record<string, Term>>): any =>
  Migration.make({
    from,
    to,
    transform: () => Expr.fromNode(Node.inSlice(Rec.make(to, fields as any).node, ['from'])),
  })
const migrated = (migration: any, value: unknown): any =>
  Result.getOrThrow(Migration.run(migration, value))
const firsts: Readonly<Record<string, (a: any) => Term>> = {
  read: a => a,
  computed: a => Opt.getOrElse(a, a),
}

const asked = [
  'an Option',
  'an Option of a record',
  'a record',
  'a record with a field that may be left out',
  'any value',
] as const

it.each(asked)('%s', { timeout: 60_000 }, async name => {
  const { field, values } = kinds[name]!
  const Up = Schema.Struct({ a: field })
  const Down = Schema.Struct({ b: field })
  const wrong: Array<string> = []
  let proved = 0
  for (const [how, first] of Object.entries(firsts))
    for (const read of reads) {
      const up = moving(Up, Down, { b: first(reads[0]!.at(field, [], 'a')) })
      const down = moving(Down, Up, { a: read.at(field, []) })
      const { roundTrip } = await Effect.runPromise(
        Prove.roundTrip(Migration.reversible({ up, down })),
      )
      if (roundTrip._tag !== 'True') continue
      proved++
      for (const a of values) {
        const back = Result.try(() => migrated(down, migrated(up, { a })).a)
        if (Result.isFailure(back) || !Equal.equals(back.success, a))
          wrong.push(`${how}, ${read.name}`)
      }
    }
  expect(wrong).toEqual([])
  // Without this a prover that answered Unknown throughout would pass.
  expect(proved > 0).toBe(name !== 'any value')
})
