/**
 * `Prove.invariant` over folds of related rows is held to evaluation (#755).
 * A relation's `cardinality` is a label no Schema and no evaluator holds: the
 * related slot of a row the Schema accepts may hold any number of rows. So a
 * `True` must hold on environments with none, one and several related rows,
 * whatever the label says, and `count <= 1` is not proved from `'one'` or
 * `'optional'`.
 */
import { inspect } from 'node:util'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import { shapeCounts, shapes } from './support/shapes.js'

const options: Prove.ProveOptions = { timeoutMs: 10_000 }
const Order = Schema.Struct({ id: Schema.String })
const Profile = Schema.Struct({ id: Schema.String, orderId: Schema.String })
const $ = Path.from(Order)
const profiles = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `p${index}`, orderId: 'o1' }))

describe('Prove.invariant does not trust a declared cardinality (#755)', () => {
  const cardinalities = ['one', 'optional', 'many'] as const
  const relations = cardinalities.map(cardinality =>
    Relation.make('Profile.order', Profile, { cardinality }),
  )

  it.each(cardinalities.slice(0, 2))(
    'does not prove count <= 1 from cardinality %s',
    async cardinality => {
      const R = Relation.make('Profile.order', Profile, { cardinality })
      const goal = Ord.lte(Relation.count($, R), 1)
      const env = Relation.withRows({ id: 'o1' }, R, profiles(2))
      expect(Schema.is(Order)(env)).toBe(true)
      expect(Expr.eval(goal, env)).toBe(false)
      const verdict = await Effect.runPromise(Prove.invariant(Order, goal, options))
      expect(Verdict.isTrue(verdict)).toBe(false)
    },
  )

  it('proves count >= 0 for every cardinality', async () => {
    for (const R of relations) {
      const verdict = await Effect.runPromise(
        Prove.invariant(Order, Ord.gte(Relation.count($, R), 0), options),
      )
      expect(Verdict.isTrue(verdict), R.cardinality).toBe(true)
    }
  })

  it('agrees with evaluation for every relation on Schema-accepted rows, several included', async () => {
    const drawn = shapeCounts([shapes.relatedBeyondAssumed])
    const failures: Array<string> = []
    for (const R of relations) {
      const goals = [
        Ord.lte(Relation.count($, R), 1),
        Eq.equals(Relation.count($, R), 1),
        Ord.gte(Relation.count($, R), 1),
        Ord.lt(Relation.count($, R), 2),
        Bool.not(Ord.gte(Relation.count($, R), 2)),
        Relation.any($, R, row => Eq.equals(row.id, 'p0')),
        Relation.every($, R, row => Eq.equals(row.orderId, 'o1')),
      ]
      const envs = [0, 1, 2, 3].map(count => Relation.withRows({ id: 'o1' }, R, profiles(count)))
      for (const env of envs) expect(Schema.is(Order)(env)).toBe(true)
      for (const goal of goals) {
        const verdict = await Effect.runPromise(Prove.invariant(Order, goal, options))
        const answers = envs.map(env => {
          const result = Expr.evalResult(goal, env)
          return Result.isSuccess(result) && result.success === true
        })
        drawn.drew(shapes.relatedBeyondAssumed)
        const agrees = Verdict.match(verdict, {
          True: () => answers.every(Boolean),
          False: () => !answers.every(Boolean),
          Unknown: () => true,
        })
        if (!agrees) {
          failures.push(
            `${R.cardinality}: ${Expr.show(goal)} answered ${inspect(verdict)}, evaluation over 0..3 rows: ${inspect(answers)}`,
          )
        }
      }
    }
    expect(drawn.missing()).toEqual([])
    expect(failures, failures.join('\n')).toEqual([])
  }, 60_000)
})
