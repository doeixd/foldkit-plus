// @vitest-environment node
/**
 * In SQL a refusal and a null are both `NULL`, so conformance, which reads one operator's answer,
 * cannot tell them apart. A term around the operator can: `isNull` of a refusal is refused, and of
 * a null holds. Here each operator is asked under the terms that read a null as a value, with a null
 * and a refused operand in each place, and a `WHERE` must hold where evaluation gives true and
 * nowhere else (`docs/semantics.md` §1). A term the lowering declines by name answers nothing wrong,
 * and each operator must have been compared all the same (#992).
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Node, Path } from '@doeixd/metakit'
import { coreOps, evalNode, wrap } from '@doeixd/metakit/build'
import { toWhere } from '@doeixd/metakit/sql'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { operands } from '../src/conformanceSamples.js'

const Env = Schema.Struct({
  none: Schema.NullOr(Schema.Int),
  three: Schema.Int,
  most: Schema.Int,
  yes: Schema.Boolean,
  unknown: Schema.NullOr(Schema.Boolean),
  word: Schema.String,
  wordless: Schema.NullOr(Schema.String),
  words: Schema.Array(Schema.String),
  listless: Schema.NullOr(Schema.Array(Schema.String)),
})
const env = {
  none: null,
  three: 3,
  most: Number.MAX_SAFE_INTEGER,
  yes: true,
  unknown: null,
  word: 'ab',
  wordless: null,
  words: ['ab', 'x'],
  listless: null,
}
const $ = Path.forSchema(Env)
const lit = (value: unknown): Node.Node => Node.Lit({ value })
const of = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op: coreOps[id], args })

type Operand = (typeof operands)[Node.CoreOpId][number]
type Pool = Readonly<Record<string, Node.Node>>
/** Past the safe range, and what is made of it, refused in each kind. */
const past = of('num.add', Path.nodeOf($.most), Path.nodeOf($.three))
const pastTruth = of('ord.gt', past, lit(1))
const pastText = Node.If({ cond: pastTruth, then: Path.nodeOf($.word), otherwise: lit('x') })
const numbers: Pool = {
  null: lit(null),
  'a null field': Path.nodeOf($.none),
  'a field': Path.nodeOf($.three),
  'a refused sum': past,
}
const texts: Pool = {
  null: lit(null),
  'a null field': Path.nodeOf($.wordless),
  'a field': Path.nodeOf($.word),
  'a refused text': pastText,
}
const pools: Readonly<Record<Operand, Pool>> = {
  number: numbers,
  calendar: numbers,
  day: numbers,
  value: { ...numbers, text: Path.nodeOf($.word), 'a refused text': pastText },
  boolean: {
    null: lit(null),
    'a null field': Path.nodeOf($.unknown),
    'a field': Path.nodeOf($.yes),
    'a refused truth': pastTruth,
  },
  text: texts,
  items: { 'a null list': Path.nodeOf($.listless), 'a list': Path.nodeOf($.words) },
  candidates: { null: lit(null), none: lit([]), three: lit([3]), 'three or null': lit([3, null]) },
  shift: { two: lit(2) },
  rounding: { floor: lit('floor') },
  onZero: { refuse: lit('refuse'), null: lit('null') },
  record: {},
  place: {},
  fieldName: {},
}

type Named = readonly [name: string, arg: Node.Node]
const calls = (id: Node.CoreOpId): ReadonlyArray<Named> =>
  operands[id]
    .reduce<ReadonlyArray<ReadonlyArray<Named>>>(
      (chosen, kind) =>
        chosen.flatMap(prefix =>
          Object.entries(pools[kind]).map((each): ReadonlyArray<Named> => [...prefix, each]),
        ),
      [[]],
    )
    .map(chosen => [
      `${id}(${chosen.map(([named]) => named).join(', ')})`,
      of(id, ...chosen.map(([, arg]) => arg)),
    ])

/** SQL holds no whole list or record these answer, so its lowering declines each by name. */
const declined: ReadonlyArray<Node.CoreOpId> = [
  'arr.append',
  'arr.include',
  'arr.exclude',
  'arr.move',
  'arr.at',
  'arr.with',
  'set.union',
  'set.intersect',
  'set.difference',
  'rec.make',
  'rec.get',
  'value.as',
]
/** No operand of these is refused by one the pools hold, so there is no refusal to compare. */
const neverRefused: ReadonlyArray<Node.CoreOpId> = ['arr.count', 'arr.isEmpty']

const unknown = of('ord.gt', Path.nodeOf($.none), lit(1))
const around: Readonly<Record<string, (term: Node.Node) => Node.Node>> = {
  isNull: term => of('null.isNull', term),
  'not isNull': term => of('bool.not', of('null.isNull', term)),
  'or with isNull': term => of('bool.or', of('null.isNull', term), Path.nodeOf($.yes)),
  'isNull of a comparison with null': term =>
    of('null.isNull', of('bool.and', of('null.isNull', term), unknown)),
}

const columns = {
  sqlite: `select null as "none", 3 as "three", ${env.most} as "most", 1 as "yes", null as "unknown",
    'ab' as "word", null as "wordless", '["ab","x"]' as "words", null as "listless"`,
  postgres: `select null::bigint as "none", 3::bigint as "three", ${env.most}::bigint as "most",
    true as "yes", null::boolean as "unknown", 'ab'::text as "word", null::text as "wordless",
    array['ab','x']::text[] as "words", null::text[] as "listless"`,
}

describe.each(['sqlite', 'postgres'] as const)('%s', dialect => {
  const lite = new DatabaseSync(':memory:')
  const pg = new PGlite()
  beforeAll(() => pg.waitReady, 60_000)
  afterAll(() => pg.close())
  const holds = async (text: string, params: ReadonlyArray<unknown>): Promise<boolean> => {
    const asked = `select case when ${text} then 1 else 0 end as v from (${columns[dialect]}) as "row"`
    if (dialect === 'postgres')
      return (await pg.query<{ v: number }>(asked, [...params])).rows[0]!.v === 1
    const bound = params.map(each => (typeof each === 'boolean' ? Number(each) : each))
    return lite.prepare(asked).get(...(bound as Array<string | number | null>))!['v'] === 1
  }

  it.each(Object.values(coreOps).map(({ id }) => id))(
    '%s',
    async id => {
      const wrong: Array<string> = []
      let answered = 0
      let refused = 0
      for (const [called, term] of calls(id))
        for (const [wrapper, wrap_] of Object.entries(around)) {
          const asked = wrap_(term)
          const lowered = toWhere(wrap<unknown, boolean | null>(asked), {
            dialect,
            rowPrefix: Path.root(),
          })
          if (Result.isFailure(lowered)) continue
          const answer = evalNode(asked, env)
          if (Node.isRefusal(answer)) refused++
          else answered++
          const want = answer === true
          const got = await holds(lowered.success.text, lowered.success.params)
          if (got !== want) wrong.push(`${wrapper}: ${called} ${got ? 'holds' : 'does not hold'}`)
        }
      expect(wrong).toEqual([])
      const lowers = !declined.includes(id)
      expect({ answered: answered > 0, refused: refused > 0 }).toEqual({
        answered: lowers,
        refused: lowers && !neverRefused.includes(id),
      })
    },
    60_000,
  )
})
