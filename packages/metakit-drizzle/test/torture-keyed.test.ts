/**
 * Torture: a keyed list (`Arr.keyed` with `Key.by`) kept as a table of its
 * own on Postgres (PGlite) and SQLite (`node:sqlite`). The row's Schema, the
 * fields its key takes, the rows and the patches are drawn. After each patch
 * run by `Sql.toKeyedUpdate` the table, read by `toKeyedTable`'s order, holds
 * the list `Transition.step` leaves in `Key.order`; `Sql.toKeyWhere` finds
 * the row `Arr.byKey` finds; and a second row of a key is refused by both. A
 * door declines a shape by name or answers as evaluation does.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * draws. Broken in turn:
 * `pnpm mutate packages/metakit-drizzle/test/torture-keyed.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Path, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Sql from '@doeixd/metakit/sql'
import { dialects, shown, wellFormed } from '../../metakit/test/support/sqlStress.js'
import {
  hardNames,
  hostileText,
  open,
  reasonOf,
  reportCounts,
  seedOf,
  seeded,
  tally,
  times,
  type Database,
  type Dialect,
  type Draw,
} from './support/tortureRows.js'

const SEED = seedOf(20261225)
const TABLES = times(40)
const ROWS = 10
const PATCHES = 30

type Row = Readonly<Record<string, unknown>>
/** A term whose type is drawn, so known only at run time. */
type Any = ReturnType<typeof Reflect.get>

const words = [
  '',
  'a',
  'A',
  'a ',
  'b',
  'é',
  'e\u0301',
  '\u{1F600}',
  '\uE000',
  'a,b',
  '["a"]',
  ...hostileText,
].filter(text => Schema.is(Text.wellFormed)(text) && text.length < 100)
const ints = [0, 1, 2, -1, 7, 10, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER]

/** A field of the row: its Schema, the wider one an input gives it by, and its columns. */
interface Field {
  readonly kind: string
  readonly schema: Schema.Top
  readonly loose: Schema.Top
  readonly pool: ReadonlyArray<unknown>
  readonly wide: ReadonlyArray<unknown>
  readonly parts: ReadonlyArray<readonly [path: ReadonlyArray<string>, bool: boolean]>
}
const leafParts = [[[], false]] as const
const fieldKinds: ReadonlyArray<Field> = [
  {
    kind: 'text',
    schema: Text.wellFormed,
    loose: Schema.String,
    pool: words,
    wide: [...words, '\ud800', 'a\u0000'],
    parts: leafParts,
  },
  {
    kind: 'text',
    schema: Text.wellFormed,
    loose: Schema.String,
    pool: words,
    wide: words,
    parts: leafParts,
  },
  {
    kind: 'int',
    schema: Schema.Int,
    loose: Schema.Number,
    pool: ints,
    wide: [...ints, -0, 0.5, 2 ** 53, 1e300],
    parts: leafParts,
  },
  {
    kind: 'int',
    schema: Schema.Int,
    loose: Schema.Number,
    pool: ints,
    wide: ints,
    parts: leafParts,
  },
  {
    kind: 'bool',
    schema: Schema.Boolean,
    loose: Schema.Boolean,
    pool: [true, false],
    wide: [true, false],
    parts: [[[], true]],
  },
  {
    kind: 'literals',
    schema: Schema.Literals(['a', 'A', 'open']),
    loose: Schema.String,
    pool: ['a', 'A', 'open'],
    wide: ['a', 'A', 'open', 'b', ''],
    parts: leafParts,
  },
  {
    kind: 'bounded',
    schema: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
    loose: Schema.Number,
    pool: [0, 1, 2, 7, 10],
    wide: [0, 7, 10, 11, -1],
    parts: leafParts,
  },
  {
    kind: 'struct',
    schema: Schema.Struct({ p: Text.wellFormed, q: Schema.Int }),
    loose: Schema.Struct({ p: Text.wellFormed, q: Schema.Int }),
    pool: words.flatMap(p => [
      { p, q: 1 },
      { p, q: -1 },
    ]),
    wide: [{ p: 'a', q: 1 }],
    parts: [
      [['p'], false],
      [['q'], false],
    ],
  },
  {
    kind: 'tuple',
    schema: Schema.Tuple([Schema.Int, Text.wellFormed]),
    loose: Schema.Tuple([Schema.Int, Text.wellFormed]),
    pool: words.flatMap(word => [
      [1, word],
      [2, word],
    ]),
    wide: [[1, 'a']],
    parts: [
      [['0'], false],
      [['1'], false],
    ],
  },
]

interface List {
  readonly fields: ReadonlyArray<readonly [string, Field]>
  readonly shape: 'tuple' | 'struct' | 'field'
  readonly key: ReadonlyArray<string>
}

const drawList = ({ pick, next }: Draw): List => {
  const names = new Set<string>()
  const count = pick([3, 4, 5])
  while (names.size < count) names.add(pick(hardNames))
  const fields = [...names].map(name => [name, pick(fieldKinds)] as const)
  const whole = fields.find(([, { kind }]) => kind === 'struct' || kind === 'tuple')
  if (whole !== undefined && next() < 0.4) return { fields, shape: 'field', key: [whole[0]] }
  return {
    fields,
    shape: pick(['tuple', 'struct'] as const),
    key: [...names].slice(0, pick([1, 2, 2])).reverse(),
  }
}

const declare = ({ fields, shape, key }: List) => {
  const row = Schema.Struct(Object.fromEntries(fields.map(([name, { schema }]) => [name, schema])))
  const select = (each: object): Any =>
    shape === 'field'
      ? Reflect.get(each, key[0]!)
      : shape === 'tuple'
        ? key.map(name => Reflect.get(each, name))
        : Object.fromEntries(key.map((name, at) => [`k${at}`, Reflect.get(each, name)]))
  const of = new Map(fields)
  const keySchema: Schema.Top =
    shape === 'field'
      ? of.get(key[0]!)!.schema
      : shape === 'tuple'
        ? Schema.Tuple(key.map(name => of.get(name)!.schema))
        : Schema.Struct(Object.fromEntries(key.map((name, at) => [`k${at}`, of.get(name)!.schema])))
  const rows: Any = Arr.keyed(row, Key.by(select as Any)) // cast: the fields are drawn
  return { row, rows, keySchema, state: Schema.Struct({ list: rows }), keyOf: select }
}

type Value =
  | { readonly k: 'input' | 'lit'; readonly value: unknown }
  | { readonly k: 'copy'; readonly of: string }
  | { readonly k: 'chosen'; readonly value: unknown; readonly other: unknown }
  | { readonly k: 'refusing' }
interface Patch {
  readonly key: unknown
  readonly guard: 'none' | 'met' | 'not met' | 'refusing'
  readonly set: ReadonlyArray<readonly [string, Value]>
}

const drawPatch = (
  list: List,
  held: ReadonlyArray<unknown>,
  draw: Draw,
  row: () => Row,
  keyOf: (row: Row) => unknown,
): Patch => {
  const { pick, next } = draw
  const free = list.fields.filter(([name]) => !list.key.includes(name))
  const from = next() < 0.05 || free.length === 0 ? list.fields : free
  const set = new Map<string, Value>()
  for (let count = pick([1, 1, 2, 3]); count > 0; count--) {
    const [name, field] = pick(from)
    const roll = next()
    const same = list.fields.filter(
      ([other, each]) => other !== name && each.schema === field.schema,
    )
    set.set(
      name,
      roll < 0.4
        ? { k: 'input', value: pick(field.wide) }
        : roll < 0.6
          ? { k: 'lit', value: pick(field.pool) }
          : roll < 0.8 && same.length > 0
            ? { k: 'copy', of: pick(same)[0] }
            : roll < 0.9 || field.kind !== 'int'
              ? { k: 'chosen', value: pick(field.pool), other: pick(field.pool) }
              : { k: 'refusing' },
    )
  }
  return {
    key: next() < 0.8 ? pick(held) : keyOf(row()),
    guard: pick(['none', 'none', 'none', 'met', 'not met', 'refusing'] as const),
    set: [...set],
  }
}

/** The patch as a transition with the input it is asked with. */
const transitionOf = (list: List, made: ReturnType<typeof declare>, patch: Patch) => {
  const field = new Map(list.fields)
  const inputs = patch.set.flatMap(([name, value], at) =>
    value.k === 'input' ? [[`v${at}`, field.get(name)!.loose, value.value] as const] : [],
  )
  const transition: Any = Transition.make({
    state: made.state,
    input: Schema.Struct({
      key: made.keySchema,
      yes: Schema.Boolean,
      zero: Schema.Int,
      ...Object.fromEntries(inputs.map(([name, schema]) => [name, schema])),
    }),
    ...(patch.guard === 'none'
      ? {}
      : {
          when: ({ input }: Any) =>
            patch.guard === 'met'
              ? input.yes
              : patch.guard === 'not met'
                ? Expr.not(input.yes)
                : Num.gt(Num.div(1, input.zero, { rounding: 'floor' }), 0),
        }),
    apply: ({ state, input }: Any) => [
      Transition.patch(state.list, input.key, (row: Any) =>
        Object.fromEntries(
          patch.set.map(([name, value], at) => {
            switch (value.k) {
              case 'input':
                return [name, input[`v${at}`]]
              case 'lit':
                return [name, value.value]
              case 'copy':
                return [name, row[value.of]]
              case 'chosen':
                return [name, Expr.when(input.yes, { then: value.value, else: value.other } as Any)]
              case 'refusing':
                return [name, Num.div(1, input.zero, { rounding: 'floor' })]
            }
          }),
        ),
      ),
    ],
  } as Any)
  const input = {
    key: patch.key,
    yes: true,
    zero: 0,
    ...Object.fromEntries(inputs.map(([name, , value]) => [name, value])),
  }
  return { transition, input }
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`
const columnsOf = (list: List) =>
  list.fields.flatMap(([name, { parts }]) =>
    parts.map(([path, bool]) => ({ name: [name, ...path].join('_'), at: [name, ...path], bool })),
  )

/**
 * Open fault ST-3: two columns whose names Postgres cuts to the same 63 bytes.
 * `toKeyedTable` gives a table Postgres then refuses to make.
 */
const cutToOne = (list: List): boolean => {
  const cut = columnsOf(list).map(({ name }) =>
    new TextDecoder().decode(new TextEncoder().encode(name).slice(0, 63)),
  )
  return new Set(cut).size < cut.length
}

const plain = (value: unknown): unknown =>
  typeof value === 'string' ? wellFormed(value) : value === 0 ? 0 : value

describe.each(dialects)('%s', dialect => {
  let db: Database
  beforeAll(async () => {
    db = await open(dialect)
  }, 60_000)
  afterAll(() => db.close())

  it('a keyed table holds the list its patches leave, found and ordered by its key', async () => {
    const draw = seeded(SEED + (dialect === 'postgres' ? 21 : 22))
    const { pick } = draw
    const counts = tally()
    const declined = tally()
    const found: Array<string> = []
    for (let n = 0; n < TABLES; n++) {
      const list = drawList(draw)
      const made = declare(list)
      const label = `seed ${SEED} ${dialect} { ${list.fields.map(([name, { kind }]) => `${JSON.stringify(name)}: ${kind}`).join(', ')} } by ${list.shape} ${JSON.stringify(list.key)}`
      if (dialect === 'postgres' && cutToOne(list)) {
        counts.add('open fault ST-3')
        continue
      }
      const said = Sql.toKeyedTable('kept', made.rows, { dialect })
      if (Result.isFailure(said)) {
        declined.add(`table: ${reasonOf(said.failure.message)}`)
        continue
      }
      const table: Any = said.success
      counts.add('table')
      counts.add(`key ${list.shape}`)
      const columns = columnsOf(list)
      await db.exec('DROP TABLE IF EXISTS "kept"')
      const created = await db.run(table.create)
      if (Result.isFailure(created)) {
        found.push(`${label}\n  ${table.create}\n  ${created.failure}`)
        continue
      }
      const drawRow = (): Row =>
        Object.fromEntries(list.fields.map(([name, { pool }]) => [name, pick(pool)]))
      const same: Any = Key.equivalence(made.keySchema as Any)
      const order: Any = Key.order(made.keySchema as Any)
      const insert = (row: Row) =>
        db.run(
          `INSERT INTO "kept" (${columns.map(({ name }) => quoted(name)).join(', ')}) VALUES (${columns.map((_, at) => (dialect === 'postgres' ? `$${at + 1}` : '?')).join(', ')})`,
          columns.map(({ at }) => {
            const value = at.reduce<Any>((each, name) => Reflect.get(Object(each), name), row)
            return dialect === 'sqlite' && typeof value === 'boolean' ? Number(value) : value
          }),
        )
      const rows: Array<Row> = []
      for (let at = 0; at < ROWS; at++) {
        const row = drawRow()
        const twice = rows.some(each => same(made.keyOf(each), made.keyOf(row)))
        const stored = await insert(row)
        if (twice === Result.isSuccess(stored)) {
          found.push(
            `${label}\n  ${twice ? 'took a second row of a key' : `lost a row: ${Result.isFailure(stored) ? stored.failure : ''}`} ${shown(row)}`,
          )
        }
        if (twice) counts.add('second row of a key')
        else rows.push(row)
      }
      let state: Any = { list: Keyed.make(made.rows, rows) }
      const read = async (where: string, params: ReadonlyArray<unknown>) =>
        Result.map(
          await db.run(
            `SELECT ${columns.map(({ name }, at) => `${quoted(name)} AS "c${at}"`).join(', ')} FROM "kept" ${where}`,
            params,
          ),
          got =>
            got.map(row =>
              columns.map(({ bool }, at) => {
                const value = row[`c${at}`]
                return bool ? Boolean(value) : typeof value === 'bigint' ? Number(value) : value
              }),
            ),
        )
      const flat = (row: Row) =>
        columns.map(({ at }) =>
          plain(at.reduce<Any>((each, name) => Reflect.get(Object(each), name), row)),
        )
      const wanted = () =>
        Array.from(Keyed.toArray(state.list) as ReadonlyArray<Row>)
          .sort((a, b) => order(made.keyOf(a), made.keyOf(b)))
          .map(flat)
      const env: Any = Path.forEnv({ list: made.rows, key: made.keySchema } as Any)
      for (let step = 0; step < PATCHES; step++) {
        const patch = drawPatch(
          list,
          rows.map(row => made.keyOf(row)),
          draw,
          drawRow,
          made.keyOf,
        )
        const row = Result.getOrThrow(
          Expr.evalResult(Arr.byKey(env.list, env.key), {
            list: state.list,
            key: patch.key,
          } as Any),
        ) as Row | null
        const where = Sql.toKeyWhere(table, patch.key as Any)
        if (Result.isFailure(where)) declined.add(`where: ${reasonOf(where.failure.message)}`)
        else {
          counts.add(row === null ? 'where, no row' : 'where, a row')
          const got = await read(`WHERE ${where.success.text}`, where.success.params)
          const want = row === null ? [] : [flat(row)]
          if (Result.isFailure(got) || shown(got.success) !== shown(want)) {
            found.push(
              `${label}\n  key ${shown(patch.key)}\n  ${where.success.text}\n  evaluation ${shown(want)}, database ${shown(got)}`,
            )
          }
        }
        const { transition, input } = transitionOf(list, made, patch)
        const stepped: Any = Transition.step(transition, state, input)
        const lowered: Any = Sql.toKeyedUpdate(table, transition, input)
        if (Result.isFailure(lowered)) {
          const failure: Any = lowered.failure
          declined.add(`update: ${reasonOf(String(failure.message))}`)
          continue
        }
        const before = wanted()
        if (Result.isSuccess(stepped)) state = (stepped.success as Any).state
        const want = wanted()
        counts.add('update')
        if (Result.isFailure(stepped)) counts.add('update the step refuses')
        else if (shown(before) !== shown(want)) counts.add('update that changes a row')
        const { text, params }: Any = lowered.success
        const ran = await db.run(text, params)
        const got = await read(table.orderBy, [])
        if (Result.isFailure(ran) || Result.isFailure(got) || shown(got.success) !== shown(want)) {
          found.push(
            [
              label,
              `patch ${shown(patch)}`,
              `sql ${text} -- ${shown(params)}`,
              `step ${Result.isSuccess(stepped) ? 'answers' : `refuses (${(stepped.failure as Any).message})`}`,
              `before     ${shown(before)}`,
              `evaluation ${shown(want)}`,
              `database   ${Result.isFailure(ran) ? ran.failure : shown(got)}`,
            ].join('\n  '),
          )
          break
        }
      }
    }
    reportCounts({
      file: 'keyed',
      dialect,
      seed: SEED,
      counts: counts.all(),
      declined: declined.all(),
    })
    expect(
      found.length === 0
        ? ''
        : `${found.length} faults\n${found.slice(0, 8).join('\n').slice(0, 9000)}`,
    ).toBe('')
    for (const [name, least] of [
      ['key tuple', 4],
      ['key struct', 4],
      ['key field', 2],
      ['second row of a key', 5],
      ['where, a row', 200],
      ['where, no row', 40],
      ['update that changes a row', 100],
    ] as const) {
      expect(counts.of(name), name).toBeGreaterThan(least)
    }
  }, 600_000)
})

// Open fault ST-3, reported to the owner of packages/metakit/src/sqlKeyed.ts.
it.fails('two columns Postgres cuts to one name are refused, as every other door refuses them', () => {
  const long = 'n'.repeat(70)
  const row = Schema.Struct({
    id: Text.wellFormed,
    [`${long}1`]: Schema.Int,
    [`${long}2`]: Schema.Int,
  })
  const rows = Arr.keyed(
    row,
    Key.by(each => [Reflect.get(each, 'id')]),
  )
  expect(Result.isFailure(Sql.toKeyedTable('kept', rows, { dialect: 'postgres' }))).toBe(true)
})
