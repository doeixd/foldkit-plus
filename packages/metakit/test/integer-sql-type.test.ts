import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Node, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps, evalNode, wrap } from '@doeixd/metakit/build'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import { isAlwaysInteger } from '../src/ops/integerTerm.js'

/**
 * What the lowering takes for an integer, Postgres must type as one. An arm typed `double precision`
 * makes its whole `CASE` one, and a cast of that to `numeric` keeps 15 digits: 9007199254740991 is
 * then read as 9007199254740990. And the other way: a null beside a fraction must leave the fraction
 * its digits.
 */
const Row = Schema.Struct({
  x: Schema.Int,
  n: Schema.NullOr(Schema.Int),
  f: Schema.Finite,
  b: Schema.Boolean,
  t: Schema.String,
})
const $ = Path.forSchema(Row)
/** The fraction has 17 digits, which a cast to `numeric` does not keep. */
const row = { x: -9007199254740991, n: null, f: 0.1 + 0.2, b: true, t: 'a' }

const lit = (value: unknown) => Node.Lit({ value })
const call = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>) =>
  Node.Call({ op: coreOps[id], args })

const leaves: Readonly<Record<string, Node.Node>> = {
  null: lit(null),
  one: lit(1),
  half: lit(0.5),
  x: $.x.node,
  n: $.n.node,
  f: $.f.node,
}

const binary = [
  'num.add',
  'num.sub',
  'num.mul',
  'time.addDays',
  'time.addMonths',
  'time.daysBetween',
  'null.coalesce',
] as const
const unary = ['num.neg', 'time.startOfMonth'] as const

type Terms = ReadonlyArray<readonly [name: string, node: Node.Node]>

const over = (operands: Terms): Terms => [
  ...unary.flatMap(id => operands.map(([name, a]) => [`${id}(${name})`, call(id, a)] as const)),
  ...binary.flatMap(id =>
    operands.flatMap(([left, a]) =>
      operands.map(([right, b]) => [`${id}(${left}, ${right})`, call(id, a, b)] as const),
    ),
  ),
  ...operands.flatMap(([left, a]) =>
    operands.flatMap(([right, b]) => [
      [`If(b, ${left}, ${right})`, Node.If({ cond: $.b.node, then: a, otherwise: b })] as const,
      [
        `Match(t, 'a': ${left}, ${right})`,
        Node.Match({ on: $.t.node, cases: [['a', a]], otherwise: Option.some(b) }),
      ] as const,
    ]),
  ),
]

const flat: Terms = Object.entries(leaves)
const first = over(flat)
/** Each operation beside each leaf once more: what a wrong type is joined to. */
const second: Terms = first.flatMap(([name, a]) => [
  [`num.neg(${name})`, call('num.neg', a)] as const,
  [`num.neg(coalesce(${name}, x))`, call('num.neg', call('null.coalesce', a, $.x.node))] as const,
  [`num.neg(coalesce(${name}, f))`, call('num.neg', call('null.coalesce', a, $.f.node))] as const,
  [
    `num.neg(If(b, x, ${name}))`,
    call('num.neg', Node.If({ cond: $.b.node, then: $.x.node, otherwise: a })),
  ] as const,
  [
    `num.neg(If(b, f, ${name}))`,
    call('num.neg', Node.If({ cond: $.b.node, then: $.f.node, otherwise: a })),
  ] as const,
])

describe('postgres', () => {
  let db: PGlite
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(
      'CREATE TABLE "r" ("x" bigint, "n" bigint, "f" double precision, "b" boolean, "t" text)',
    )
    await db.query('INSERT INTO "r" VALUES ($1, $2, $3, $4, $5)', [
      row.x,
      row.n,
      row.f,
      row.b,
      row.t,
    ])
  }, 60_000)
  afterAll(() => db.close())

  const ask = async (terms: Terms) => {
    const wrong: Array<string> = []
    const compared = { integers: 0, fractions: 0 }
    for (const [name, node] of terms) {
      const lowered = Sql.toValue(wrap<typeof Row.Type, unknown>(node), {
        dialect: 'postgres',
        rowPrefix: Path.root(),
      })
      if (Result.isFailure(lowered)) continue
      const { text, params } = lowered.success
      const { rows } = await db.query<{ readonly type: string; readonly held: string | null }>(
        `SELECT pg_typeof(${text})::text AS "type", (${text})::text AS "held" FROM "r"`,
        [...params],
      )
      const { type, held } = rows[0]!
      const whole = isAlwaysInteger(node)
      compared[whole ? 'integers' : 'fractions']++
      const said = evalNode(node, row)
      // A bare NULL has no type, and gives an arm beside it none.
      if (whole && !['bigint', 'integer', 'unknown'].includes(type)) wrong.push(`${name}: ${type}`)
      // A refusal is NULL in SQL, as a null is.
      const want = Node.isRefusal(said) || said === null ? null : Number(said)
      if ((held === null ? null : Number(held)) !== want)
        wrong.push(`${name}: ${held}, not ${want}`)
    }
    return { wrong, compared }
  }

  it('compares every integer and most fractions, and most are right', async () => {
    const all = [...first, ...second]
    const { wrong, compared } = await ask(all)
    const integers = all.filter(([, node]) => isAlwaysInteger(node)).length
    expect(compared.integers).toBe(integers)
    // The rest it declines by name: a day or a month of a fraction.
    expect(compared.fractions).toBeGreaterThan((all.length - integers) * 0.7)
    expect(wrong.length).toBeLessThan(all.length / 5)
  }, 60_000)

  // Open (#1006, lowering 27, TERMINAL): `isIntegerOperand` takes a literal null for no integer and
  // `isAlwaysInteger` takes it for one, so `null + x` is a double inside integer arithmetic.
  // Seed 194311251 of the long run.
  it.fails('an operation taken for an integer has an integer type', async () => {
    expect((await ask(first)).wrong).toEqual([])
  }, 60_000)

  it.fails('and is held exactly by the operation around it', async () => {
    expect((await ask(second)).wrong).toEqual([])
  }, 60_000)

  // The same fault where it writes. `Sql.toUpdate` folds `null + x` away, and must keep
  // `null + (x + 1)`, whose sum may be refused; a stored statement keeps both.
  const negated = -row.x
  const plain = (x: Node.Node) => call('num.add', lit(null), x)
  const summed = (x: Node.Node) => call('num.add', lit(null), call('num.add', x, lit(1)))
  const negatedOver = (arm: typeof plain) => (x: Node.Node) =>
    wrap<unknown, number>(call('num.neg', call('null.coalesce', arm(x), x)))

  const input = Schema.Struct({})
  const writing = (value: ReturnType<typeof negatedOver>) =>
    Transition.make({
      state: Row,
      input,
      apply: ({ state }) => [Transition.set(state.n, value(state.x.node))],
    })
  const guarded = (value: ReturnType<typeof negatedOver>) =>
    Transition.make({
      state: Row,
      input,
      when: ({ state }) => Eq.is(value(state.x.node), negated),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
  type Step = ReturnType<typeof writing>

  const doors = {
    'Sql.toUpdate': (step: Step) =>
      Effect.fromResult(Sql.toUpdate('r', step, {}, { dialect: 'postgres' })),
    'SqlStored.toUpdate': (step: Step) =>
      SqlStored.toUpdate('r', step, {}, { dialect: 'postgres' }).pipe(
        Effect.map(({ sql }) => sql),
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
  }

  /** What `step` by `door` leaves in the row's `n`. */
  const left = async (door: keyof typeof doors, step: Step) => {
    const { text, params } = await Effect.runPromise(doors[door](step))
    return db.transaction(async tx => {
      await tx.query(text, [...params])
      const { rows } = await tx.query<{ readonly n: string | null }>('SELECT "n"::text FROM "r"')
      await tx.rollback()
      return rows[0]!.n
    })
  }

  const cases = [
    ['Sql.toUpdate', summed],
    ['SqlStored.toUpdate', plain],
    ['SqlStored.toUpdate', summed],
  ] as const

  // Each writes 9007199254740990.
  it.fails.each(cases)('%s writes what the step does: %o', async (door, arm) => {
    const step = writing(negatedOver(arm))
    expect(Transition.step(step, row, {})).toMatchObject(Result.succeed({ state: { n: negated } }))
    expect(await left(door, step)).toBe(String(negated))
  })

  // Each leaves the row alone.
  it.fails.each(cases)('%s takes the row its guard holds of: %o', async (door, arm) => {
    const step = guarded(negatedOver(arm))
    expect(Transition.step(step, row, {})).toMatchObject(Result.succeed({ state: { n: 1 } }))
    expect(await left(door, step)).toBe('1')
  })
})
