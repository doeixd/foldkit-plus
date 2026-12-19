/**
 * The domain of a prover's answer (`covers`): the values a Schema admits
 * that are plain data in their declared form. A boundary state outside it is
 * one evaluation refuses by name, so no `True` is claimed of a value
 * evaluation would answer of: each such state of the provers' boundary
 * families is checked here against the predicates its family draws, but
 * those the whole check refuses and evaluation still answers of, each listed
 * with why.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path } from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
import { show } from './support/holdLaw.js'
import { seeded } from './support/holdLawCases.js'
import { boundaryFamilies, outsideTheDomain } from './support/proverBoundaryCases.js'

/** States outside the domain that evaluation answers of without refusing, each to be filed. */
const answeredAnyway: ReadonlyArray<{
  readonly family: string
  readonly state: RegExp
  readonly why: string
}> = [
  {
    family: 'optionExtraKey',
    state: /"o":\{"Option":"Some","value":1,"extra"/,
    why: "an Effect Some with an extra own key at an `Option` place: the whole check refuses it (`loweredCopy`'s Option copy takes `value` alone), evaluation reads its value",
  },
  {
    family: 'extraKeys',
    state: /"a":\{"x":1,"y":/,
    why: 'a struct holding a key its Schema does not declare: not part of the declared form, so the domain excludes it, while evaluation reads it (equality compares every key)',
  },
]

describe('a key the Schema does not declare', () => {
  const Row = Schema.Struct({ x: Schema.Int })
  const S = Schema.Struct({
    a: Row,
    rows: Schema.Array(Row),
    maybe: Schema.Option(Row),
    tags: Schema.Record(Schema.String, Schema.Int),
  })
  const plain = { a: { x: 1 }, rows: [{ x: 2 }], maybe: Option.some({ x: 3 }), tags: { t: 1 } }
  const inDomain = covers(S)

  it('is outside the domain at any depth, where evaluation still reads it', () => {
    expect(inDomain(plain)).toBe(true)
    for (const state of [
      { ...plain, extra: 1 },
      { ...plain, a: { x: 1, y: 2 } },
      { ...plain, rows: [{ x: 2, y: NaN }] },
      { ...plain, maybe: Option.some({ x: 3, y: 'a' }) },
    ]) {
      expect(Schema.is(S)(state), show(state)).toBe(true)
      expect(inDomain(state), show(state)).toBe(false)
    }
    const { a } = Path.from(S)
    expect(Expr.evalResult(Eq.is(a, a), { ...plain, a: { x: 1, y: 2 } })).toEqual(
      Result.succeed(true),
    )
  })

  it("is inside it where a record's index signature declares it", () => {
    expect(inDomain({ ...plain, tags: { t: 1, u: 2 } })).toBe(true)
  })
})

describe('the domain of an answer', () => {
  it('holds no state drawn in a shape outside it, and draws each such shape', () => {
    const inside = new Map<unknown, number>()
    const outside = new Map<unknown, number>()
    const count = (into: Map<unknown, number>, shapes: ReadonlyArray<unknown>) => {
      for (const shape of new Set(shapes)) into.set(shape, (into.get(shape) ?? 0) + 1)
    }
    for (const family of boundaryFamilies(seeded(1))) {
      family()(c => {
        for (const held of c.states) count(inside, held.shapes)
        for (const held of c.outside) count(outside, held.shapes)
      })
    }
    for (const shape of outsideTheDomain) {
      expect(inside.get(shape) ?? 0, shape.label).toBe(0)
      expect(outside.get(shape) ?? 0, shape.label).toBeGreaterThan(0)
    }
  })

  it('holds the boundary states outside it that evaluation refuses by name', () => {
    const found = new Set<(typeof answeredAnyway)[number]>()
    let refused = 0
    for (const family of boundaryFamilies(seeded(1))) {
      family()(c => {
        const p = Path.from(c.schema)
        for (const { state } of c.outside) {
          const reasons = c.atoms.flatMap(atom => {
            const answer = Expr.evalResult(atom(p), state)
            return Result.isFailure(answer) ? [answer.failure.reason] : []
          })
          if (reasons.includes('unsupported')) {
            refused++
            continue
          }
          const known = answeredAnyway.find(
            each => each.family === c.family && each.state.test(show(state)),
          )
          expect(
            known,
            `${c.family}: ${show(state)} is outside the domain and answered`,
          ).toBeDefined()
          if (known !== undefined) found.add(known)
        }
      })
    }
    expect(refused).toBeGreaterThan(0)
    expect(
      answeredAnyway.filter(each => !found.has(each)),
      'a state no longer answered outside the domain: drop its entry',
    ).toEqual([])
  })
})
