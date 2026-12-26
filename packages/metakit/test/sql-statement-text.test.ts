/**
 * The text and parameters of a wide sample of statements, and the words of
 * every refusal among them, held to `fixtures/sql-statement-text.txt`. A stored
 * statement (`/sql/stored`) is found by the lowering's version, so text that
 * changes without a bump of it (`sqlLowerPass`) serves the old statement beside
 * the new. A named statement is written out; a generated one is its digest.
 *
 * A changed line is a changed statement, and a bump alone changes none: bump the version, then rewrite the
 * file with `npx vitest run packages/metakit/test/sql-statement-text.test.ts -u`.
 *
 * Broken in turn: `pnpm mutate packages/metakit/test/sql-statement-text.mutations.ts`.
 */
import { createHash } from 'node:crypto'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Rec, Str, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as AggregatesSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Key from '@doeixd/metakit/key'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as Stored from '@doeixd/metakit/sql/stored'
import {
  bool,
  dialects,
  grid,
  num,
  open,
  rowMatches,
  rowPath,
  terms,
  txt,
  type Dialect,
} from './support/sqlStress.js'

type Written = Result.Result<
  string | { readonly text: string; readonly params: ReadonlyArray<unknown> },
  { readonly message: string }
>

/**
 * One line for a statement or a refusal, the lowering's version in a refusal's
 * words left out, so a bump moves no line: every character that is not printable ASCII escaped. */
const lineOf = (written: Written): string =>
  (Result.isFailure(written)
    ? `refused: ${written.failure.message.replaceAll('\n', '\\n')}`
    : typeof written.success === 'string'
      ? written.success
      : `${written.success.text}  <- ${JSON.stringify(written.success.params)}`
  )
    .replace(/metakit\.sql\.lower@\d+/g, 'metakit.sql.lower@*')
    .replace(/[^\x20-\x7e]/g, each => `\\u${each.charCodeAt(0).toString(16).padStart(4, '0')}`)

const digest = (line: string): string =>
  createHash('sha256').update(line).digest('hex').slice(0, 16)

const Reading = Schema.Struct({ n: Schema.Int })
/** Refused past the safe range: the test of refusal is written before the value, and each binds 2 and 5. */
const grown = (n: Expr.Expr<typeof Reading.Type, number>) => Num.add(Num.mul(n, 2), 5)
const ordered = {
  sum: Aggregates.sum(Reading, $ => Num.add(Num.mul($.n, 3), 7)),
  min: Aggregates.min(Reading, $ => grown($.n)),
  any: Aggregates.any(Reading, $ => Ord.gt(grown($.n), 22)),
  every: Aggregates.every(Reading, $ => Ord.lt(grown($.n), 24)),
}

const Company = Schema.Struct({ id: Schema.String, dept: Schema.String, least: Schema.Int })
const Job = Schema.Struct({
  id: Schema.String,
  company: Schema.String,
  dept: Schema.String,
  score: Schema.Int,
  rate: Schema.Number,
})
const Task = Schema.Struct({ id: Schema.String, job: Schema.String, weight: Schema.Int })
const Jobs = Relation.define({
  name: 'Job.company',
  from: Job,
  to: Company,
  by: job => job.company,
  key: each => each.id,
})
const Tasks = Relation.define({
  name: 'Task.job',
  from: Task,
  to: Job,
  by: task => task.job,
  key: job => job.id,
})
const Peers = Relation.define({
  name: 'Company.peer',
  from: Company,
  to: Company,
  by: peer => peer.dept,
  key: each => each.dept,
})
const company = Path.forEnv({ row: Company }).row

/** An operation whose lowering writes its first argument twice and its second first. */
const Mix = Operation.define({
  id: 'sample.mix',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
})
const foreign = lowerings(
  lowering(Mix, {
    sqlite: (a, b) => piece`${b} + ${a} * ${a}`,
    postgres: (a, b) => piece`${b} + ${a} * ${a}`,
  }),
)

const relations: Sql.RelationTables = [
  [Jobs, { table: 'jobs', foreignKey: 'company' }],
  [Tasks, { table: 'tasks', foreignKey: 'job', key: 'id' }],
  [Peers, { table: 'companies', foreignKey: ['dept', 'least'], key: ['dept', 'least'] }],
]

const related = {
  any: Relation.any(company, Jobs, job => Ord.gt(job.score, company.least)),
  every: Relation.every(company, Jobs, job => Ord.gt(job.score, 3)),
  count: Ord.gt(
    Relation.count(company, Jobs, job => Eq.is(job.dept, 'x')),
    2,
  ),
  sum: Ord.gt(
    Relation.sum(
      company,
      Jobs,
      job => Num.add(job.score, 7),
      job => Eq.is(job.dept, company.dept),
    ),
    10,
  ),
  nested: Relation.any(company, Jobs, job =>
    Ord.gt(
      Relation.count(job, Tasks, task => Ord.gt(task.weight, job.score)),
      company.least,
    ),
  ),
  rootInside: Relation.any(company, Jobs, job =>
    Relation.any(company, Jobs, other => Bool.not(Eq.is(other.id, job.id))),
  ),
  sumOfTwo: Ord.gt(
    Relation.sum(
      company,
      Jobs,
      job => Num.add(Num.mul(job.score, 3), 7),
      job => Ord.lt(job.score, 50),
    ),
    10,
  ),
  peers: Relation.any(company, Peers, peer => Bool.not(Eq.is(peer.id, company.id))),
}

const Ledger = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  note: Schema.NullOr(Schema.String),
  open: Schema.Boolean,
})
const Deposit = Transition.make({
  state: Ledger,
  input: Schema.Struct({ amount: Schema.Int, note: Schema.NullOr(Schema.String) }),
  when: ({ state, input }) =>
    Bool.and(state.open, Ord.lte(Num.add(state.balance, input.amount), 1000)),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
    Transition.set(state.note, input.note),
    Transition.set(state.open, Ord.lt(state.balance, 900)),
  ],
})
/** What a stored statement takes: an input that is never null. */
const Credit = Transition.make({
  state: Ledger,
  input: Schema.Struct({ amount: Schema.Int, note: Schema.String }),
  when: ({ state, input }) => Ord.lte(Num.add(state.balance, input.amount), 1000),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
    Transition.set(state.note, input.note),
  ],
})
const Between = Ledger.pipe(
  Expr.refine(row => Ord.gte(row.balance, 10)),
  Expr.refine(row => Bool.or(row.open, Eq.is(row.note, "it's closed"))),
)
/** Its input is written to a checked place and sought in a list, so each asks whether a parameter is null. */
const Retag = Transition.make({
  state: Schema.Struct({
    tag: Schema.NullOr(Schema.NonEmptyString),
    tags: Schema.NullOr(Schema.Array(Text.schema)),
  }),
  input: Schema.Struct({ tag: Text.schema }),
  when: ({ state, input }) => Arr.has(state.tags, input.tag),
  apply: ({ state, input }) => [Transition.set(state.tag, input.tag)],
})
const Patterned = Schema.Struct({ code: Schema.String.check(Schema.isPattern(/^a/)) })

const Held = Schema.Literals(['open', 'held'])
const Booking = Schema.Struct({ room: Text.wellFormed, slot: Text.wellFormed, state: Held })
const room = 'r1'
const slot = 's1'
const Bookings = Schema.Struct({
  bookings: Arr.keyed(
    Booking,
    Key.by(row => [row.room, row.slot]),
  ),
})
const Move = Transition.make({
  state: Bookings,
  input: Schema.Struct({ room: Text.wellFormed, slot: Text.wellFormed, to: Held }),
  apply: ({ state, input }) => [
    Transition.patch(
      state.bookings,
      Arr.make(Schema.Tuple([Text.wellFormed, Text.wellFormed]), [input.room, input.slot]),
      () => ({ state: input.to }),
    ),
  ],
})

const Next = Schema.Struct({ id: Schema.String, cents: Schema.Int, tier: Schema.String })
const migration = Migration.make({
  from: Ledger,
  to: Next,
  when: ({ from }) => Ord.lte(from.balance, 500),
  transform: ({ from }) =>
    Rec.make(Next, {
      id: from.id,
      cents: Num.mul(from.balance, 100),
      tier: Expr.when(from.open, { then: 'open', else: 'shut' }),
    }),
})

const env = Path.forEnv({ row: Company, limit: Schema.Int, names: Schema.Array(Schema.String) })

/** The statements written out, each with its name. */
const named = (dialect: Dialect): ReadonlyArray<readonly [string, Written]> => {
  const given = { dialect, foreign, table: 'companies', relations } as const
  const sum = Aggregates.sum(Ledger, $ => $.balance)
  const twice = Mix(company.least, 5)
  const keyed = Sql.toKeyedTable('bookings', Bookings.fields.bookings, { dialect })
  const aggregate = <Row>(name: string, of: Aggregates.Aggregate<Row>) => {
    const written = AggregatesSql.toSql(of, {
      dialect,
      sqliteSum: { maxRows: 4, maxAbsContribution: 4_000_000_000 },
    })
    return [
      [`aggregate ${name}`, Result.map(written, each => each.value)],
      [
        `aggregate ${name} refused`,
        Result.map(written, each =>
          each.refused._tag === 'Some' ? each.refused.value : 'none refused',
        ),
      ],
    ] as const
  }
  return [
    ...Object.entries(related).map(
      ([name, expr]) => [`related ${name}`, Sql.toWhere(expr, given)] as const,
    ),
    ['related, no table', Sql.toWhere(related.any, { dialect, relations })],
    ['related, no relation', Sql.toWhere(related.any, { dialect, table: 'companies' })],
    [
      'related, no key column',
      Sql.toWhere(related.any, {
        dialect,
        table: 'companies',
        relations: [[Jobs, { table: 'jobs', foreignKey: [] }]],
      }),
    ],
    [
      'related, keys of two lengths',
      Sql.toWhere(related.any, {
        dialect,
        table: 'companies',
        relations: [[Jobs, { table: 'jobs', foreignKey: ['a', 'b'], key: 'id' }]],
      }),
    ],
    [
      'related, a NUL in a table',
      Sql.toWhere(related.any, {
        dialect,
        table: 'companies',
        relations: [[Jobs, { table: 'jo\u0000bs', foreignKey: 'company' }]],
      }),
    ],
    [
      'related, a lone surrogate in a key',
      Sql.toWhere(related.any, {
        dialect,
        table: 'companies',
        relations: [[Jobs, { table: 'jobs', foreignKey: 'c\ud800' }]],
      }),
    ],
    ['a NUL in the table', Sql.toWhere(related.any, { ...given, table: 'a\u0000' })],
    ['an alias taken', Sql.toWhere(related.any, { ...given, table: '__REL_0' })],
    ['foreign', Sql.toWhere(Ord.gt(twice, 4), given)],
    ['foreign value', Sql.toValue(twice, given)],
    ['foreign, no lowering', Sql.toValue(twice, { dialect })],
    [
      'env',
      Sql.toWhere(Bool.and(Ord.lt(env.row.least, env.limit), Arr.has(env.names, env.row.dept)), {
        dialect,
        env: { limit: 3_000_000_000, names: ['a', "b'"] },
      }),
    ],
    ['one of two literals', Sql.toWhere(Eq.in(company.dept, ['a', "b'"]), { dialect })],
    [
      'columns named by the caller',
      Sql.toWhere(Eq.is(company.dept, company.id), {
        dialect,
        column: at => `c.${at.join('$')}`,
      }),
    ],
    [
      'two paths, one column',
      Sql.toWhere(Eq.is(company.dept, company.id), { dialect, column: () => '"same"' }),
    ],
    ['list value', Sql.toValue(Expr.lit(['a', 'b']), { dialect })],
    ['empty list value', Sql.toValue(Expr.lit([]), { dialect })],
    ['check', Sql.toCheck(Between, { dialect })],
    ['check, partial', Result.map(Sql.toCheckPartial(Patterned, { dialect }), each => each.sql)],
    ['check refused', Sql.toCheck(Patterned, { dialect })],
    ['update', Sql.toUpdate('ledgers', Deposit, { amount: 5, note: 'n' }, { dialect })],
    [
      'update by id',
      Sql.toUpdate(
        'led"gers',
        Deposit,
        { amount: 5, note: null },
        { dialect, whereId: { field: state => state.id, value: 'l1' } },
      ),
    ],
    [
      'update of a null note',
      Sql.toUpdate(
        'ledgers',
        Deposit,
        { amount: 5, note: 'x' },
        { dialect, whereId: { field: state => state.note, value: null } },
      ),
    ],
    ['update, empty table', Sql.toUpdate('', Deposit, { amount: 5, note: 'n' }, { dialect })],
    ['keyed create', Result.map(keyed, table => table.create)],
    ['keyed order', Result.map(keyed, table => table.orderBy)],
    ['keyed where', Result.flatMap(keyed, table => Sql.toKeyWhere(table, [room, slot]))],
    [
      'keyed update',
      Result.flatMap(keyed, table => Sql.toKeyedUpdate(table, Move, { room, slot, to: 'held' })),
    ],
    ['migration preflight', Sql.migrationPreflight('ledgers', migration, { dialect })],
    ['migration select', Sql.migrationSelect('ledgers', migration, { dialect })],
    ['migration update', Sql.migrationUpdate('ledgers', migration, { dialect })],
    ...aggregate('sum', sum),
    ...aggregate('of two values, sum', ordered.sum),
    ...aggregate('of two values, min', ordered.min),
    ...aggregate('of two values, any', ordered.any),
    ...aggregate('of two values, every', ordered.every),
    ...aggregate(
      'any',
      Aggregates.any(Ledger, $ => Str.startsWith($.id, 'a')),
    ),
    ...aggregate(
      'count',
      Aggregates.count(Ledger, $ => Ord.gt(Num.div($.balance, 7, { rounding: 'floor' }), 1)),
    ),
    ...aggregate(
      'min',
      Aggregates.min(Ledger, $ => Num.add($.balance, 11)),
    ),
  ]
}

const stored = (
  dialect: Dialect,
): Effect.Effect<ReadonlyArray<readonly [string, Written]>, unknown> =>
  Effect.gen(function* () {
    const statements = [
      yield* Stored.toWhere(related.nested, { dialect, table: 'companies', relations }),
      yield* Stored.toValue(Num.mul(company.least, 3), { dialect }),
      yield* Stored.toUpdate('ledgers', Credit, { amount: 5, note: 'n' }, { dialect }),
      yield* Stored.toUpdate(
        'ledgers',
        Credit,
        { amount: 6, note: 'm' },
        { dialect, whereId: { field: state => state.id, value: 'l1' } },
      ),
      yield* Stored.toCheck(Between, { dialect }),
      yield* Stored.toUpdate('tagged', Retag, { tag: 'b' }, { dialect }),
    ]
    return statements.map((each, index) => [`stored ${index}`, Result.succeed(each.sql)] as const)
  }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory))

/** Every one-operation term of `grid` and a seeded draw of deeper ones, as predicates and as values. */
const generated = (dialect: Dialect): ReadonlyArray<readonly [string, Written]> => {
  const cells = grid(dialect)
  const drawn = terms(306, dialect)
  const draws = Array.from({ length: 400 }, () => drawn.predicate().spec)
  return [
    ...cells.predicate.map(
      (spec, index) =>
        [
          `grid predicate ${index}`,
          Sql.toWhere(bool(spec, rowPath, rowMatches), { dialect }),
        ] as const,
    ),
    ...cells.numeric.map(
      (spec, index) =>
        [`grid number ${index}`, Sql.toValue(num(spec, rowPath, rowMatches), { dialect })] as const,
    ),
    ...cells.textual.map(
      (spec, index) =>
        [`grid text ${index}`, Sql.toValue(txt(spec, rowPath, rowMatches), { dialect })] as const,
    ),
    ...draws.flatMap((spec, index) => {
      const term = bool(spec, rowPath, rowMatches)
      return [
        [`drawn ${index} where`, Sql.toWhere(term, { dialect })],
        [`drawn ${index} value`, Sql.toValue(term, { dialect })],
      ] as const
    }),
  ]
}

it('writes the statements it wrote', async () => {
  const lines: Array<string> = []
  for (const dialect of dialects) {
    const kept = await Effect.runPromise(stored(dialect))
    for (const [name, written] of [...named(dialect), ...kept]) {
      lines.push(`${dialect} ${name}: ${lineOf(written)}`)
    }
    for (const [name, written] of generated(dialect)) {
      lines.push(`${dialect} ${name}: ${digest(lineOf(written))}`)
    }
  }
  expect(new Set(lines.map(line => line.slice(0, line.indexOf(':')))).size).toBe(lines.length)
  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot('./fixtures/sql-statement-text.txt')
})

describe.each(dialects)('on %s, an aggregate that repeats and reorders two values', dialect => {
  it.each([
    ['answers', [2, 3, 9]],
    ['refuses', [2, Number.MAX_SAFE_INTEGER, 3]],
    ['is settled by one row beside a refused one', [Number.MAX_SAFE_INTEGER, 9, 6]],
  ] as const)(
    '%s as evaluation does',
    async (_, values) => {
      const db = await open(dialect)
      try {
        await db.exec(`CREATE TABLE "readings" ("n" BIGINT NOT NULL);
        INSERT INTO "readings" VALUES ${values.map(n => `(${n})`).join(', ')}`)
        const answer = async <Row>(of: Aggregates.Aggregate<Row>) => {
          const { value, refused } = Result.getOrThrow(
            AggregatesSql.toSql(of, {
              dialect,
              sqliteSum: { maxRows: 3, maxAbsContribution: 1000 },
            }),
          )
          const flag = Option.getOrThrow(refused)
          const rows = Result.getOrThrow(
            await db.run(`SELECT ${value.text} AS "v", ${flag.text} AS "r" FROM "readings"`, [
              ...value.params,
              ...flag.params,
            ]),
          )
          const [found] = rows
          return Number(found?.['r']) === 1 ? 'refused' : Number(found?.['v'])
        }
        const rows = values.map(n => ({ n }))
        const wanted = (evaluate: () => number | boolean | Option.Option<number>) => {
          const read = Result.try(evaluate)
          if (Result.isFailure(read)) return 'refused'
          return Number(
            Option.isOption(read.success) ? Option.getOrThrow(read.success) : read.success,
          )
        }
        expect({
          sum: await answer(ordered.sum),
          min: await answer(ordered.min),
          any: await answer(ordered.any),
          every: await answer(ordered.every),
        }).toEqual({
          sum: wanted(() => Aggregates.evaluate(ordered.sum, rows)),
          min: wanted(() => Aggregates.evaluate(ordered.min, rows)),
          any: wanted(() => Aggregates.evaluate(ordered.any, rows)),
          every: wanted(() => Aggregates.evaluate(ordered.every, rows)),
        })
      } finally {
        await db.close()
      }
    },
    60_000,
  )
})
