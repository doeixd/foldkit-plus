/**
 * A relation is known by its own symbol in one process and by its digest on
 * the wire, and by its name nowhere: a fold reads the rows of the relation it
 * was built from, a row that holds rows it cannot mean is refused rather than
 * read as holding none, and an artifact names one relation whatever others of
 * that name the receiver holds (row 310).
 * `pnpm mutate packages/metakit/test/related-rows-identity.mutations.ts`
 */
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { evalNode } from '@doeixd/metakit/build'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { hashTable } from '../src/artifactCalls.js'
import { settledState, stateDifference } from '../src/journalHead.js'
import { withoutSecrets } from '../src/journalRedactNormalize.js'
import { countFold } from '../src/ops/folds.js'
import { holdsValue } from '../src/ops/kind.js'
import { Elements, elementsOf } from '../src/ops/rows.js'
import { relationDigest } from '../src/relationHash.js'

const Order = Schema.Struct({ id: Schema.Int })
const Line = Schema.Struct({ order: Schema.Int, qty: Schema.Int })
const Env = Schema.Struct({ row: Order })
type Env = typeof Env.Type
const { row } = Path.forSchema(Env)

const define = (name: string) =>
  Relation.define({ name, from: Line, to: Order, by: line => line.order, key: order => order.id })
const Lines = define('lines')
/** The same declaration run again, as a reloaded module runs it. */
const Again = define('lines')
/** Another relation of the same name: its rows are found by another field. */
const Other = Relation.define({
  name: 'lines',
  from: Line,
  to: Order,
  by: line => line.qty,
  key: order => order.id,
})
const Made = Relation.make('lines', Line)

const rows = [
  { order: 1, qty: 2 },
  { order: 1, qty: 3 },
]
const total = Relation.sum(row, Lines, line => line.qty)
const answer = (expr: Expr.Expr<Env, unknown>, env: Env) => Result.merge(Expr.evalResult(expr, env))
const detailOf = (value: unknown): string => {
  if (!Node.isRefusal(value)) throw new Error(`not refused: ${String(value)}`)
  return value.detail
}

/** Rows a fold over `Lines` cannot read, and what it says of each. */
const misplaced = [
  ['under the name of the relation', { id: 1, '<lines': { rows, whole: true } }, 'no place for'],
  [
    'of a second run of its declaration',
    Relation.withRows({ id: 1 }, Again, rows),
    'another relation',
  ],
  [
    'of another relation of its name',
    Relation.withRows({ id: 1 }, Other, rows),
    'another relation',
  ],
  [
    'of a relation made without its other end',
    Relation.withRows({ id: 1 }, Made, rows),
    'another relation',
  ],
] as const

describe('a fold reads the rows of the relation it was built from', () => {
  it('and of no other of the same name', () => {
    const both = Relation.withRows(Relation.withRows({ id: 1 }, Lines, rows), Other, [])
    expect(answer(total, { row: both })).toBe(5)
    expect(answer(Relation.count(row, Other), { row: both })).toBe(0)
    expect(Node.key(Path.nodeOf(total))).not.toBe(
      Node.key(Path.nodeOf(Relation.sum(row, Other, l => l.qty))),
    )
    expect(Node.key(Path.nodeOf(total))).toBe(
      Node.key(Path.nodeOf(Relation.sum(row, Lines, l => l.qty))),
    )
  })

  it.each(misplaced)('refusing rows held %s', (_, held, says) => {
    const refused = answer(total, { row: held })
    expect(detailOf(refused)).toContain(says)
    expect(detailOf(refused)).toContain('Relation.withRows')
    expect(holdsValue(Node.RowsOver.Related({ of: Path.nodeOf(row), relation: Lines }), held)).toBe(
      false,
    )
  })

  it('in a list read with no Schema, as in one read with it', () => {
    const list = [
      Relation.withRows({ id: 1 }, Lines, rows),
      Relation.withRows({ id: 2 }, Lines, []),
    ]
    const owners = {
      schema: Path.nodeOf(Path.forSchema(Schema.Struct({ owners: Schema.Array(Order) })).owners),
    }
    for (const node of [owners.schema, Node.Path({ segments: ['owners'], ast: Option.none() })]) {
      const binder = Node.binder()
      const owned = Node.Rows({
        fold: countFold,
        over: Node.RowsOver.Related({
          of: Node.Path({ segments: [], ast: Option.none(), bound: binder }),
          relation: Lines,
        }),
        where: Option.none(),
        value: Option.none(),
        set: [],
        binder: Node.binder(),
      })
      const having = Node.Rows({
        fold: countFold,
        over: Node.RowsOver.List({ list: node }),
        where: Option.some(Path.nodeOf(Eq.is(Expr.fromNode<unknown, number>(owned), rows.length))),
        value: Option.none(),
        set: [],
        binder,
      })
      expect(evalNode(having, { owners: list })).toBe(1)
    }
  })

  it('reading null where nobody gave rows, and beside the rows of another name', () => {
    const others = Relation.withRows({ id: 1 }, define('notes'), rows)
    for (const held of [{ id: 1 }, others]) {
      expect(answer(total, { row: held })).toBe(null)
      expect(
        holdsValue(Node.RowsOver.Related({ of: Path.nodeOf(row), relation: Lines }), held),
      ).toBe(true)
    }
    const caller = { id: 1, [Symbol('lines')]: 1 }
    const key = Node.key(Node.Lit({ value: caller }))
    expect(Node.key(Node.Lit({ value: caller }))).toBe(key)
    expect(answer(total, { row: caller })).toBe(null)
  })

  it.each(misplaced)('leaving a partly known row open where they are held %s', (_, held) => {
    const big = Relation.any(row, Lines, line => Eq.is(line.qty, 3))
    // A partial path can defer before the fold sees the owner. Check the fold
    // itself when it receives that same owner as an already known value.
    const fold = Path.nodeOf(big)
    if (!Node.$is('Rows')(fold)) throw new Error('expected a related fold')
    expect(elementsOf(fold, held, true)).toEqual(Elements.Absent())
    const partial = { row: held }
    expect(Verdict.isUnknown(Expr.judge(big, partial))).toBe(true)
    // What is left refuses the row as it stands, and reads the rows a completion gives it.
    const left = Expr.residualize(big, partial)
    expect(detailOf(answer(left, partial))).toContain('Relation.withRows')
    expect(answer(left, { row: Relation.withRows(held, Lines, rows) })).toBe(true)
  })

  it('leaving a row open whose rows of any relation are told in part', () => {
    const same = Eq.is(row, Expr.lit({ id: 1 }))
    // No Schema says when a related row is whole, so only no rows at all are.
    const judged = (whole: boolean) =>
      Expr.judge(same, { row: Relation.withRows({ id: 1 }, Other, [], { whole }) })
    expect(Verdict.isTrue(judged(true))).toBe(true)
    expect(Verdict.isUnknown(judged(false))).toBe(true)
  })
})

const encode = (expr: Expr.Expr<Env, unknown>) => Effect.runSync(Artifact.encodeExpr(expr))
const decode = (wire: unknown, relations?: ReadonlyArray<Relation.Top>) =>
  Effect.runSync(
    Effect.result(
      Artifact.decodeForSchema(wire, {
        schema: Env,
        result: Schema.NullOr(Schema.Finite),
        ...(relations === undefined ? {} : { relations }),
      }),
    ),
  )
const sent = encode(total)
const failureOf = (decoded: ReturnType<typeof decode>): string => {
  if (Result.isSuccess(decoded)) throw new Error('decoded')
  return decoded.failure.message
}
/** `sent` with the relation its fold names written over. */
const forged = (over: Readonly<Record<string, unknown>>) => {
  const wire = JSON.parse(JSON.stringify(sent))
  const fold = wire.nodes.find((entry: { readonly _tag: string }) => entry._tag === 'Rows')
  fold.over = Object.fromEntries(
    Object.entries({ ...fold.over, ...over }).filter(([, value]) => value !== undefined),
  )
  return wire
}

describe('an artifact names a relation by its digest', () => {
  it('and decodes to the one relation it was sent with', () => {
    const digest = Effect.runSync(relationDigest(Lines))
    const fold = sent.nodes.find(entry => entry._tag === 'Rows')
    expect(fold).toMatchObject({ over: { _tag: 'Related', relation: 'lines', id: digest } })
    const decoded = Result.getOrThrow(decode(sent, [Made, Other, Lines]))
    expect(answer(decoded, { row: Relation.withRows({ id: 1 }, Lines, rows) })).toBe(5)
    // Another process runs the declaration itself: one digest, its own symbol.
    const received = Result.getOrThrow(decode(sent, [Again]))
    expect(answer(received, { row: Relation.withRows({ id: 1 }, Again, rows) })).toBe(5)
  })

  it.each([
    ['nothing given', undefined, 'no relation "lines" is given'],
    ['only another name', [define('notes')], 'no relation "lines" is given'],
    ['another relation of its name', [Other], "is another one than the sender's"],
    ['one that does not say both ends', [Made], "is another one than the sender's"],
    ['one declaration run twice', [Lines, Again], 'declared twice'],
  ] as const)('refusing it over %s', (_, relations, says) => {
    expect(failureOf(decode(sent, relations))).toContain(says)
  })

  it('taking one relation given twice as one', () => {
    expect(Result.isSuccess(decode(sent, [Lines, Lines, Lines]))).toBe(true)
  })

  it('uses one own-data snapshot of relations even when the caller would supply a different list on a reread', () => {
    let optionReads = 0
    let itemReads = 0
    const list = new Proxy([Lines], {
      getOwnPropertyDescriptor(target, key) {
        if (key === '0') {
          itemReads++
          return {
            configurable: true,
            enumerable: true,
            writable: true,
            value: itemReads === 1 ? Lines : Other,
          }
        }
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    const options = new Proxy(
      { schema: Env, result: Schema.NullOr(Schema.Finite), relations: list },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'relations') {
            optionReads++
            return {
              configurable: true,
              enumerable: true,
              writable: true,
              value: optionReads === 1 ? list : [Other],
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
        get(target, key, receiver) {
          if (key === 'relations') return [Other]
          return Reflect.get(target, key, receiver)
        },
      },
    )
    const decoded = Effect.runSync(Effect.result(Artifact.decodeForSchema(sent, options)))
    expect(Result.isSuccess(decoded)).toBe(true)
    expect(optionReads).toBe(1)
    expect(itemReads).toBe(1)
  })

  it('refuses an accessor or a forged relation at the receiver option boundary', () => {
    const result = Schema.NullOr(Schema.Finite)
    const accessor = {
      schema: Env,
      result,
      get relations(): ReadonlyArray<Relation.Top> {
        throw new Error('not read')
      },
    }
    for (const options of [accessor, { schema: Env, result, relations: [new Proxy(Lines, {})] }]) {
      const decoded = Effect.runSync(Effect.result(Artifact.decodeForSchema(sent, options)))
      expect(Result.getFailure(decoded)).toMatchObject({
        value: { _tag: 'ArtifactDecodeError', phase: 'schema', path: 'options.relations' },
      })
    }
  })

  const zeros = `sha256:${'0'.repeat(64)}`
  it.each([
    ['none', { id: undefined }, 'id'],
    ['a number', { id: 7 }, 'id'],
    ['an object', { id: { toString: 'x' } }, 'id'],
    ['no digest', { id: 'lines' }, 'is not "sha256:"'],
    ['upper case', { id: `sha256:${'A'.repeat(64)}` }, 'is not "sha256:"'],
    ['a digit more', { id: `${zeros}0` }, 'is not "sha256:"'],
    ['a line after it', { id: `${zeros}\n` }, 'is not "sha256:"'],
    ['past every string', { id: `sha256:${'0'.repeat(1_000_000)}` }, 'string'],
    ['one no relation has', { id: zeros }, "is another one than the sender's"],
    ['a name not its own', { relation: 'notes' }, 'is the relation "lines"'],
    ['a cardinality', { cardinality: 'many' }, 'cardinality'],
  ])('refusing a forged digest: %s', (_, over, says) => {
    expect(failureOf(decode(forged(over), [Lines]))).toContain(says)
  })

  it('held to the limit of a string, as every text of an artifact', () => {
    const under = (maxStringLength: number) =>
      Effect.runSync(
        Effect.result(
          Artifact.decodeForSchema(sent, {
            schema: Env,
            result: Schema.NullOr(Schema.Finite),
            relations: [Lines],
            limits: { maxStringLength },
          }),
        ),
      )
    const digest = 'sha256:'.length + 64
    expect(Result.isSuccess(under(digest))).toBe(true)
    expect(Result.getFailure(under(digest - 1))).toMatchObject({
      value: { _tag: 'ArtifactLimitError', kind: 'string', actual: digest },
    })
  })

  it('and is not written, nor hashed, for one that has none', () => {
    const made = Relation.sum(row, Made, line => line.qty)
    const written = Effect.runSync(Effect.result(Artifact.encodeExpr(made)))
    const hashed = Effect.runSync(Effect.result(Artifact.fingerprint(made)))
    for (const refused of [Result.getFailure(written), Result.getFailure(hashed)]) {
      expect(Option.getOrThrow(refused)).toMatchObject({
        reason: 'unidentified',
        detail: expect.stringContaining('Relation.define'),
      })
    }
  })

  it('and is evaluated all the same, prepared with no fingerprint', () => {
    const prepared = Effect.runSync(Interpreter.prepare(Relation.sum(row, Made, line => line.qty)))
    expect(prepared.fingerprint).toEqual(Option.none())
    expect(prepared.evaluateSync({ row: Relation.withRows({ id: 1 }, Made, rows) })).toBe(5)
  })

  it('so two relations of one name are two hashes, and one run twice is one', () => {
    const hash = (relation: typeof Lines) =>
      Effect.runSync(Artifact.fingerprint(Relation.sum(row, relation, line => line.qty)))
    expect(hash(Lines)).not.toBe(hash(Other))
    expect(hash(Lines)).toBe(hash(Again))
  })
})

it('a term that folds no related rows keeps the hash it had', () => {
  const table = Effect.runSync(hashTable([Path.nodeOf(Eq.is(row.id, 1))]))
  expect(table.hashes.at(-1)).toBe(
    // As codec version 4 wrote it.
    'sha256:0df8ef050e6262f920c5d570c9cb5422a8eefa9a48d780b06c2d3f614c77ee61',
  )
})

it('an Expr.refine rule that folds related rows has no hash: a decoded value holds none', () => {
  const Counted = Order.pipe(
    Expr.refine(order => Eq.is(Relation.count(order, Lines), 0), { message: 'no lines' }),
  )
  const read = Path.forSchema(Schema.Struct({ row: Counted })).row
  const written = Effect.runSync(Effect.result(Artifact.fingerprint(Eq.is(read, read))))
  expect(Result.isFailure(written) && written.failure).toMatchObject({
    detail: expect.stringContaining('no related rows'),
  })
})

it('a relation is made once: two of one name are two', () => {
  const one = Node.relationRef('lines')
  expect(one.slot).not.toBe(Node.relationRef('lines').slot)
  const held = Node.withRelated({ id: 1 }, one, rows, true)
  const count = Node.Rows({
    fold: countFold,
    over: Node.RowsOver.Related({ of: Path.nodeOf(row), relation: one }),
    where: Option.none(),
    value: Option.none(),
    set: [],
    binder: Node.binder(),
  })
  expect(answer(Expr.fromNode(count), { row: held })).toBe(2)
})

describe('a history leaves the related rows of a state out', () => {
  // Every key of a record is declared, so a row stored here keeps what it was given.
  const State = Schema.Struct({ row: Schema.Record(Schema.String, Schema.Int) })
  const machine = Machine.make({
    state: State,
    transitions: {
      Tell: Transition.opaque({
        name: 'Tell',
        state: State,
        input: Schema.Struct({}),
        reads: ({ state }) => [state.row],
        writes: ({ state }) => [state.row],
        run: state => ({ ...state, row: Relation.withRows({ id: 1 }, Lines, rows) }),
      }),
      Put: Transition.make({
        state: State,
        input: State,
        apply: ({ state, input }) => [Transition.set(state.row, input.row)],
      }),
    },
  })
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
  const budget = { steps: 10, evaluations: 1_000 }
  const verified = async (
    start: typeof State.Type,
    message: Machine.MessageOf<typeof machine.transitions>,
  ) => {
    const opened = Result.getOrThrow(History.recording(machine, start))
    const { recording } = Result.getOrThrow(History.record(opened, message))
    const text = await run(History.encode(machine, await run(History.finish(recording))))
    const read = await run(History.decode(machine, text, { maxBytes: 10_000, maxDepth: 64 }))
    if (read._tag !== 'Recorded') throw new Error(read._tag)
    return { text, said: await run(History.verify(machine, read, History.runner, { budget })) }
  }

  it('and finds the step that gave them the same as its record', async () => {
    const { text, said } = await verified({ row: { id: 1 } }, { _tag: 'Tell', input: {} })
    expect(text).not.toContain('qty')
    expect(said.run).toMatchObject({ _tag: 'Agreed', compared: 1 })
  })

  it('and gives one text and one hash whatever rows its start was given', async () => {
    const put = { _tag: 'Put', input: { row: { id: 2 } } } as const
    const plain = await verified({ row: { id: 1 } }, put)
    for (const given of [rows, []]) {
      const told = await verified({ row: Relation.withRows({ id: 1 }, Lines, given) }, put)
      expect(told.text).toBe(plain.text)
      expect(Result.getOrThrow(told.said.verified).hash).toBe(
        Result.getOrThrow(plain.said.verified).hash,
      )
    }
  })
})

describe('a journal takes no state that holds related rows', () => {
  const State = Schema.Struct({ rows: Schema.Array(Schema.Record(Schema.String, Schema.Int)) })
  type State = typeof State.Type
  const machine = Machine.make({
    state: State,
    transitions: {
      Tell: Transition.opaque({
        name: 'Tell',
        state: State,
        input: Schema.Struct({}),
        reads: ({ state }) => [state.rows],
        writes: ({ state }) => [state.rows],
        run: () => ({ rows: [Relation.withRows({ id: 1 }, Lines, rows)] }),
      }),
    },
  })
  const plain: State = { rows: [{ id: 1 }] }
  const told = (given: typeof rows): State => ({
    rows: [Relation.withRows({ id: 1 }, Lines, given)],
  })
  const says =
    'rows.0 holds the rows of "lines" that Relation.withRows gave it; they are not recorded, so a replay could decide otherwise. Give the row without them'
  const run = <A, E>(effect: Effect.Effect<A, E, Journal.JournalStore>) =>
    Effect.gen(function* () {
      const store = yield* Journal.makeMemoryStore
      return yield* Effect.provideService(effect, Journal.JournalStore, store)
    }).pipe(Effect.runPromise)

  it('at its start, naming the rows and where they came from', async () => {
    const opened = Journal.open(Journal.stream('one'), machine, told(rows))
    const refused = await run(Effect.flip(opened))
    expect(refused).toMatchObject({ _tag: 'HistoryEncodeError', detail: says })
    expect(JSON.stringify(refused)).not.toContain('qty')
  })

  it('masks keys supplied as data when naming a related row', async () => {
    const state = Schema.Struct({ items: Schema.Record(Schema.String, Order) })
    const value = { items: { privateKey: Relation.withRows({ id: 1 }, Lines, rows) } }
    const refused = await Effect.runPromise(Effect.flip(settledState(state, value)))
    expect(refused).toMatchObject({ detail: expect.stringContaining('items.* holds') })
    expect(JSON.stringify(refused)).not.toContain('privateKey')
  })

  it('nor from a step, whose write leaves them out of a record of any keys as of a struct', async () => {
    const stream = Journal.stream('two')
    const appended = Effect.andThen(
      Journal.open(stream, machine, plain),
      Journal.append(stream, machine, { _tag: 'Tell', input: {} }),
    )
    const { state } = await run(appended)
    expect(Reflect.ownKeys(state.rows[0]!)).toEqual(['id'])
  })

  it('and a state that holds them is compared with none, not even itself', async () => {
    for (const [a, b] of [
      [plain, told(rows)],
      [told(rows), told([])],
      [told(rows), told(rows)],
    ] as const) {
      expect(await Effect.runPromise(stateDifference(State, a, b))).toEqual(Option.none())
    }
    expect(await Effect.runPromise(stateDifference(State, plain, { ...plain }))).toEqual(
      Option.some([]),
    )
  })

  it('and no member of a union reads such a row when secrets are taken out', () => {
    const Pin = Schema.Option(Schema.Redacted(Schema.String))
    const Card = Schema.Struct({ id: Schema.Int, pin: Pin })
    const Held = Schema.Struct({ card: Schema.Union([Card, Schema.Struct({ ...Card.fields })]) })
    const card = { id: 1, pin: Option.some(Redacted.make('SENTINEL')) }
    expect(withoutSecrets({ card }, Held.ast)).toEqual(
      Result.succeed({ card: { id: 1, pin: Option.none() } }),
    )
    const given = { card: Relation.withRows(card, Lines, rows) }
    expect(Result.isFailure(withoutSecrets(given, Held.ast))).toBe(true)
  })
})

describe('SQL takes the table of the relation a fold was built from', () => {
  const where = Relation.any(row, Lines, line => Ord.gt(line.qty, 1))
  const table = (name: string) => ({ table: name, foreignKey: 'owner' })
  const options = { dialect: 'postgres', table: 'orders' } as const

  it.each([
    ['a second run of its declaration', Again],
    ['another relation of its name', Other],
    ['a relation made without its other end', Made],
  ])('and refuses the table of %s', (_, given) => {
    const refused = Sql.toWhere(where, { ...options, relations: [[given, table('lines')]] })
    expect(Result.isFailure(refused) && refused.failure.message).toContain(
      'for another relation of that name',
    )
  })

  it('and gives two relations of one name a table each', () => {
    const other = Relation.any(row, Other, line => Ord.gt(line.qty, 1))
    const lowered = Sql.toWhere(Bool.and(where, other), {
      ...options,
      relations: [
        [Lines, table('its_lines')],
        [Other, table('other_lines')],
      ],
    })
    const { text } = Result.getOrThrow(lowered)
    expect(text).toContain('its_lines')
    expect(text).toContain('other_lines')
  })
})
