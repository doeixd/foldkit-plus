import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Eq, Expr, Path } from '../src/index.js'
import * as Policy from '../src/policy.js'
import { REFINEMENT_ANNOTATION_KEY } from '../src/pathSchemaLists.js'
import { sameValues } from '../src/schemaSame.js'

const Row = Schema.Struct({
  x: Schema.Struct({ v: Schema.Option(Schema.Int), c: Schema.optionalKey(Schema.Int) }),
})
const principal = Schema.Struct({})
/** A read with a Schema gives null for `c`, which is left out; one with none knows of no `c`, so the two answer apart. */
const env = { row: { x: { v: Option.some(1) } }, principal: {} }
const one = <E>(x: Expr.Expr<E, unknown>) => Eq.is(x, { v: 1, c: null })

const gate =
  (typed: boolean) =>
  ({ row }: Policy.AlwaysEnv<typeof Row.Type, typeof principal.Type>) => ({
    gate: typed ? one(row.x) : one(Path.of<typeof env>().row.x),
  })
const right = (typed: boolean) =>
  Policy.make({ row: Row, principal, always: gate(typed), rules: () => ({ edit: Expr.lit(true) }) })
const refined = (typed: boolean) =>
  Row.pipe(Expr.refine(row => (typed ? one(row.x) : one(Path.of<typeof Row.Type>().x))))

it.each([true, false])('keeps both policies guarded when the first read is typed=%s', typed => {
  const a = Policy.make({
    row: Row,
    principal,
    always: gate(typed),
    rules: () => ({ read: Expr.lit(true) }),
  })
  const b = right(!typed)
  expect(Policy.allow(a, a.rules.read, env)).toBe(typed)
  expect(Policy.allow(b, b.rules.edit, env)).toBe(!typed)
  expect(() => Policy.compose(a, b)).toThrow(
    'colliding always rule "gate" with different expressions',
  )
  const combined = Policy.compose(a, right(typed))
  expect(Policy.allow(combined, combined.rules.read, env)).toBe(typed)
  expect(Policy.allow(combined, combined.rules.edit, env)).toBe(typed)
})

it.each([true, false])(
  'compares refinements by how their paths read when the first is typed=%s',
  typed => {
    const a = refined(typed)
    const b = refined(!typed)
    expect(Schema.is(a)(env.row)).toBe(typed)
    expect(Schema.is(b)(env.row)).toBe(!typed)
    expect(sameValues(a.ast, b.ast)._tag).toBe('Differs')
    expect(sameValues(a.ast, refined(typed).ast)._tag).toBe('Same')
  },
)

it('does not accept a copied node as proof of a refinement', () => {
  const copied = { ...Path.nodeOf(one(Path.of<typeof Row.Type>().x)) }
  const fake = Row.check(
    Schema.makeFilter<typeof Row.Type>(() => false, { [REFINEMENT_ANNOTATION_KEY]: copied }),
  )
  const genuine = refined(true)
  expect(Schema.is(fake)(env.row)).toBe(false)
  expect(Schema.is(genuine)(env.row)).toBe(true)
  expect(sameValues(fake.ast, genuine.ast)._tag).toBe('Unknown')
})
