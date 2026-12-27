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
 * then read as 9007199254740990.
 */
const Row = Schema.Struct({
  x: Schema.Int,
  n: Schema.NullOr(Schema.Int),
  b: Schema.Boolean,
  t: Schema.String,
})
const $ = Path.forSchema(Row)
const row = { x: -9007199254740991, n: null, b: true, t: 'a' }

const lit = (value: unknown) => Node.Lit({ value })
const call = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>) =>
  Node.Call({ op: coreOps[id], args })

const leaves: Readonly<Record<string, Node.Node>> = {
  null: lit(null),
  one: lit(1),
  x: $.x.node,
  n: $.n.node,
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
  [
    `num.neg(If(b, x, ${name}))`,
    call('num.neg', Node.If({ cond: $.b.node, then: $.x.node, otherwise: a })),
  ] as const,
])

describe('postgres', () => {
  let db: PGlite
  beforeAll(async () => {
    db = new PGlite()
    await db.exec('CREATE TABLE "r" ("x" bigint, "n" bigint, "b" boolean, "t" text)')
    await db.query('INSERT INTO "r" VALUES ($1, $2, $3, $4)', [row.x, row.n, row.b, row.t])
  }, 60_000)
  afterAll(() => db.close())

  const ask = async (terms: Terms) => {
    const wrong: Array<string> = []
    let compared = 0
    for (const [name, node] of terms) {
      if (!isAlwaysInteger(node)) continue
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
      compared++
      const said = evalNode(node, row)
      // A bare NULL has no type, and gives an arm beside it none.
      if (!['bigint', 'integer', 'unknown'].includes(type)) wrong.push(`${name}: ${type}`)
      // A refusal is NULL in SQL, as a null is.
      const want = Node.isRefusal(said) || said === null ? null : String(said)
      if (held !== want) wrong.push(`${name}: ${held}, not ${want}`)
    }
    return { wrong, compared }
  }

  it('compares every term, and most are typed right', async () => {
    const all = [...first, ...second]
    const { wrong, compared } = await ask(all)
    expect(compared).toBe(all.length)
    expect(wrong.length).toBeLessThan(all.length / 5)
  }, 60_000)

  // Open (#951, lowering 28, PLACES): `isIntegerOperand` takes a literal null for no integer and
  // `isAlwaysInteger` takes it for one, so `null + x` is a double inside integer arithmetic.
  // Seed 194311251 of the long run.
  it.fails('an operation taken for an integer has an integer type', async () => {
    expect((await ask(first)).wrong).toEqual([])
  }, 60_000)

  it.fails('and is held exactly by the operation around it', async () => {
    expect((await ask(second)).wrong).toEqual([])
  }, 60_000)

  // The same fault where it writes: a stored statement keeps the null that `Sql.toUpdate` folds away.
  const negated = -row.x
  const after = async (step: ReturnType<typeof writing>) => {
    const { sql } = await Effect.runPromise(
      SqlStored.toUpdate('r', step, {}, { dialect: 'postgres' }).pipe(
        Effect.provide(Artifact.EvidenceStore.layerMemory),
      ),
    )
    return db.transaction(async tx => {
      await tx.query(sql.text, [...sql.params])
      const { rows } = await tx.query<{ readonly n: string | null }>('SELECT "n"::text FROM "r"')
      await tx.rollback()
      return rows[0]!.n
    })
  }
  const nullable = (x: Node.Node) =>
    wrap<unknown, number>(call('num.neg', call('null.coalesce', call('num.add', lit(null), x), x)))
  const writing = (place: 'write' | 'guard') =>
    Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: ({ state }) =>
        place === 'guard'
          ? Eq.is(nullable(state.x.node), negated)
          : wrap<unknown, boolean>(lit(true)),
      apply: ({ state }) => [
        Transition.set(state.n, place === 'write' ? nullable(state.x.node) : 1),
      ],
    })

  // It writes 9007199254740990.
  it.fails('a stored update writes what the step does', async () => {
    const step = writing('write')
    expect(Transition.step(step, row, {})).toMatchObject(Result.succeed({ state: { n: negated } }))
    expect(await after(step)).toBe(String(negated))
  }, 60_000)

  // It leaves the row alone.
  it.fails('a stored update takes the row its guard holds of', async () => {
    const step = writing('guard')
    expect(Transition.step(step, row, {})).toMatchObject(Result.succeed({ state: { n: 1 } }))
    expect(await after(step)).toBe('1')
  }, 60_000)
})
