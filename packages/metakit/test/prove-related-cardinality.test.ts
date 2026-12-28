/**
 * `Prove.invariant` over folds of related rows is held to evaluation (#755).
 * A relation's `cardinality` is a label no Schema and no evaluator holds: the
 * related slot of a row the Schema accepts may hold any number of rows. So a
 * `True` must hold on environments with none, one and several related rows,
 * whatever the label says, and `count <= 1` is not proved from `'one'` or
 * `'optional'`. Nor must it assume the slot is there, or holds every row:
 * a row with no slot reads the fold as null, and one with some of the rows
 * (`whole: false`) is refused.
 */
import { inspect } from 'node:util'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import {
  boundary,
  doesNotApply,
  notYetDrawn,
  shapeCounts,
  shapes,
  type BoundaryAnswers,
} from './support/shapes.js'

const options: Prove.ProveOptions = { timeoutMs: 10_000 }

/**
 * The boundary shapes (row 267 H) in related rows. A sweep that put each
 * form into a related row (an Effect `Option` at a `Struct({})` field, an
 * undeclared key holding NaN, a NUL, a Some with an extra key, a row
 * expression counting the rows it folds) and asked six goals over them got
 * `Unknown` for every one on 2026-12-18 (a slot may be absent, which reads
 * the fold as null, so no goal is true of every value), so it checked
 * nothing and was not kept; the shapes wait on a related goal the solver
 * answers.
 */
const relatedBoundary: BoundaryAnswers = {
  undeclaredShape: notYetDrawn('no related goal here is answered on a row in an undeclared form'),
  extraKeys: notYetDrawn('no related goal here is answered on a row holding undeclared keys'),
  absentAncestor: notYetDrawn('the related rows hold no record beneath an absent ancestor'),
  partialKeyedUnderOption: doesNotApply(
    'a prover is asked of values the Schema admits whole; a related slot known in part is `partialRelated`',
  ),
  collectionForm: notYetDrawn('the related rows hold no set or keyed list'),
  awkwardInRecord: notYetDrawn('no related goal here is answered on a row holding NaN or a NUL'),
  twinSchemas: notYetDrawn('no goal here writes a list through a conditional'),
  foldReadsOwnList: notYetDrawn('no related goal here reading the rows it folds is answered'),
  transportedFact: notYetDrawn('no goal here folds over a conditional or reads a declaration'),
  refusalOrder: doesNotApply(
    'a prover reports that a goal is refused, not which refusal comes first',
  ),
  optionExtraKey: notYetDrawn('no related goal here is answered on a row holding an Effect Some'),
  plainOption: notYetDrawn('the related rows hold no `Schema.Any` place'),
  opaqueEquality: notYetDrawn('the related rows hold no `Schema.Any` place'),
  changingGetter: doesNotApply(
    'a prover answers of the values a Schema admits; a getter is how a host passes one, not a value',
  ),
}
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

      // Eliminate missing and partial slots as independent reasons to decline the bound.
      const whole = { ...options, facts: [Prove.whole($, R)] }
      const nonnegative = Ord.gte(Relation.count($, R), 0)
      expect(
        Verdict.isTrue(await Effect.runPromise(Prove.invariant(Order, nonnegative, whole))),
      ).toBe(true)
      expect(Verdict.isTrue(await Effect.runPromise(Prove.invariant(Order, goal, whole)))).toBe(
        false,
      )
    },
  )

  /*
   * No Schema declares the related slot, so a value of the Schema may hold none (decoding drops
   * it), where the count is null, or one holding some of the rows, which evaluation refuses. Not
   * even a goal that reads a missing slot as 0, or one null cannot falsify, holds of every value.
   */
  it('does not prove count >= 0, nor goals a missing slot keeps, for any cardinality', async () => {
    const noSlot = { id: 'o1' }
    for (const R of relations) {
      const someRows = Relation.withRows({ id: 'o1' }, R, profiles(1), { whole: false })
      const goals = [
        [Ord.gte(Relation.count($, R), 0), null],
        [Ord.gte(Opt.getOrElse(Relation.count($, R), 0), 0), true],
        [Eq.is(Relation.count($, R), Relation.count($, R)), true],
      ] as const
      for (const [goal, onNoSlot] of goals) {
        expect(Schema.is(Order)(noSlot) && Schema.is(Order)(someRows)).toBe(true)
        expect(Expr.evalResult(goal, noSlot)).toEqual(Result.succeed(onNoSlot))
        const refused = Expr.evalResult(goal, someRows)
        expect(Result.isFailure(refused) && refused.failure.reason).toBe('unsupported')
        const verdict = await Effect.runPromise(Prove.invariant(Order, goal, options))
        expect(Verdict.isTrue(verdict), `${R.cardinality}: ${Expr.show(goal)}`).toBe(false)
      }
    }
  })

  it('agrees with evaluation for every relation on Schema-accepted rows, several included', async () => {
    const drawn = shapeCounts([...boundary(relatedBoundary), shapes.relatedBeyondAssumed])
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
      const envs: ReadonlyArray<typeof Order.Type> = [
        ...[0, 1, 2, 3].map(count => Relation.withRows({ id: 'o1' }, R, profiles(count))),
        // No slot, as decoding a value with one gives.
        Schema.decodeUnknownSync(Order)(Relation.withRows({ id: 'o1' }, R, profiles(1))),
        // Some of the rows, which evaluation refuses.
        Relation.withRows({ id: 'o1' }, R, profiles(1), { whole: false }),
      ]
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
            `${R.cardinality}: ${Expr.show(goal)} answered ${inspect(verdict)}, evaluation over 0..3 rows, no slot, some rows: ${inspect(answers)}`,
          )
        }
      }
    }
    expect(drawn.missing()).toEqual([])
    expect(failures, failures.join('\n')).toEqual([])
  }, 60_000)
})
