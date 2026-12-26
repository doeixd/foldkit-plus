/**
 * The readers the five laws of equality do not ask (`small-agreement-equality.test.ts`
 * asks six), each with a whole value read, compared, written or handed on:
 * step E's agreement rows of the equality design
 * (`docs/design/metakit-equality-congruence-DESIGN.md`). What each must answer
 * is written out as the design says it, so a row needs no reader but its own.
 *
 * A row marked `apart` answers otherwise today, and must until step F gives a
 * term logical values: the switch may land only when no row is apart. A row
 * without the mark guards that step.
 *
 * A guard's explanation is held in `explain-redaction.test.ts`, and an
 * absent optional field in the first half's own laws.
 *
 * `pnpm mutate packages/metakit/test/small-agreement-logical-readers.mutations.ts`.
 */
import { isDeepStrictEqual } from 'node:util'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path, Rec, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { coreOps } from '@doeixd/metakit/build'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'

// ---------------------------------------------------------------------------
// One state, as it is stored and as a term reads it

const Held = Schema.Struct({ tags: Sets.of(Schema.String), a: Schema.Option(Schema.Int) })
const Row = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.Int) })
const Rows = Arr.keyed(Row, row => row.id)
class Card extends Schema.Class<Card>('Card')({ n: Schema.Int, m: Schema.Option(Schema.Int) }) {}

const State = Schema.Struct({
  p: Held,
  q: Held,
  r: Row,
  rows: Rows,
  list: Schema.Array(Row),
  n: Schema.Int,
})
const five = { id: 1, note: Option.some(5) }
const none = { id: 2, note: Option.none<number>() }
const state: typeof State.Type = {
  p: { tags: new Set(['b', 'a']), a: Option.some(1) },
  q: { tags: new Set(['a', 'b']), a: Option.some(1) },
  r: five,
  rows: Keyed.make(Rows, [five, none]),
  list: [five, none],
  n: 0,
}
const read = {
  p: { tags: ['a', 'b'], a: 1 },
  five: { id: 1, note: 5 },
  rows: [
    { id: 1, note: 5 },
    { id: 2, note: null },
  ],
}
const $ = Path.forSchema(State)

type Env = typeof state

/** A logical value as a term of whatever type stands beside it: until step F the types say it is stored. */
const lit = (value: unknown) => Expr.fromNode<unknown, never>(Node.Lit({ value }))
const asked = (term: Expr.Expr<Env, boolean | null>) => term

/** A term that adds a row to a list, which no public constructor writes in a guard. */
const added = (list: Expr.Expr<Env, unknown>, row: unknown) =>
  Expr.fromNode<Env, ReadonlyArray<unknown>>(
    Node.Call({ op: coreOps['arr.append'], args: [list.node, Node.Lit({ value: row })] }),
  )

const isP = asked(Eq.is($.p, lit(read.p)))
const isRow = asked(Eq.is($.r, lit(read.five)))
const notRow = asked(Eq.isNot($.r, lit(read.five)))

interface Asked {
  readonly reader: string
  readonly label: string
  readonly want: unknown
  readonly ask: () => unknown
  /** What parts them today, for step F to end. */
  readonly apart?: string
}

const shallow = 'a whole record is read as it is stored below its top'

// ---------------------------------------------------------------------------
// The rows
const evaluated = (term: Expr.Expr<Env, unknown>): unknown =>
  Result.merge(Expr.evalResult(term, state))

/** What a verdict claims of the state here: the truth, a falsehood, or nothing. */
const claim = (goal: Expr.Expr<Env, boolean | null>, verdict: Verdict.Verdict<unknown>): string => {
  if (Verdict.isUnknown(verdict)) return 'claims nothing'
  return Verdict.isTrue(verdict) && evaluated(goal) !== true ? 'a falsehood' : 'the truth'
}
const neverFalse = (said: string): string =>
  said === 'a falsehood' ? said : 'the truth, or claims nothing'

const goals = {
  'a record is its literal': isRow,
  'a record is not its literal': notRow,
  'a record holding a set is not its literal': asked(Eq.isNot($.p, lit(read.p))),
  'a part of the record is the read of the part': asked(
    Eq.is(
      Rec.get($.r, each => each.note),
      $.r.note,
    ),
  ),
  'no row is a literal the list holds': asked(
    Arr.every($.rows, row => Eq.isNot(row, lit(read.five))),
  ),
  'two sets filled in two orders are two sets': asked(Eq.isNot($.p.tags, $.q.tags)),
  'a keyed list given a second row of one key counts it': asked(
    Eq.is(Arr.count(added($.rows, read.five)), 3),
  ),
  'a keyed list given a second row of one key does not': asked(
    Eq.is(Arr.count(added($.rows, read.five)), 2),
  ),
  'a keyed list given what is no row counts it': asked(Eq.is(Arr.count(added($.rows, 7)), 3)),
  'a keyed list is not the plain list of its rows': asked(Eq.isNot($.rows, $.list)),
}

const provers: ReadonlyArray<Asked> = Object.entries(goals).flatMap(([label, goal]) => [
  {
    reader: 'Abstract.checkInvariant',
    label,
    want: 'the truth, or claims nothing',
    ask: () => neverFalse(claim(goal, Abstract.checkInvariant(State, goal))),
  },
  {
    reader: 'Prove.invariant',
    label,
    want: 'the truth, or claims nothing',
    ask: async () =>
      neverFalse(
        claim(goal, await Effect.runPromise(Prove.invariant(State, goal, { timeoutMs: 2000 }))),
      ),
  },
])

const Spare = Schema.Struct({ spare: Schema.NullOr(Schema.Int).pipe(Schema.optionalKey) })
const noSpare = Eq.is(Path.forSchema(Spare).spare, null)

const partial: ReadonlyArray<Asked> = [
  {
    reader: 'Expr.judge',
    label: 'a record is its literal',
    want: 'True',
    ask: () => Expr.judge(isP, state)._tag,
    apart: shallow,
  },
  ...[{}, { p: state.p }, { n: 0 }, state].map((known): Asked => ({
    reader: 'Expr.residualize',
    label: `a record is its literal, knowing ${Object.keys(known).join(', ') || 'nothing'}`,
    want: true,
    ask: () => evaluated(Expr.residualize(isP, known)),
    apart: shallow,
  })),
  ...[{ p: state.p }, { q: state.q }].map((known): Asked => ({
    reader: 'Expr.residualize',
    label: `two records filled in two orders, knowing ${Object.keys(known).join()}`,
    want: true,
    ask: () => evaluated(Expr.residualize(asked(Eq.is($.p, $.q)), known)),
  })),
  // A key left out is one the judge was not told: nothing marks a state as whole.
  {
    reader: 'Expr.judge',
    label: 'a state known in part, its optional key left out',
    want: 'Unknown',
    ask: () => Expr.judge(noSpare, {})._tag,
  },
  {
    reader: 'Expr.judge',
    label: 'an optional key told to hold nothing',
    want: 'True',
    ask: () => Expr.judge(noSpare, { spare: null })._tag,
  },
  {
    reader: 'the identity of a term',
    label: 'one place read with its Schema and without it is two terms, one key',
    want: { key: true, term: false },
    ask: () => {
      const free = Path.of<Env>().r.note.node
      return {
        key: Node.key($.r.note.node) === Node.key(free),
        term: Node.sameTerm($.r.note.node, free),
      }
    },
  },
]

const Mapped = Kept.pipe(
  Schema.Array(Row),
  Kept.map(Row, row => Rec.make(Row, { id: row.id, note: row.note })),
  Kept.filter(Row, row => Eq.is(row, lit(read.five))),
)
const Noted = Kept.pipe(
  Schema.Array(Row),
  Kept.map(Row, row => Rec.make(Row, { id: row.id, note: row.note })),
  Kept.map(Row, row => row.note),
)
/** A map that answers a logical value, not one read from the row before. */
const Given = Kept.pipe(
  Schema.Array(Row),
  Kept.map(Row, () => Expr.fromNode<unknown, typeof Row.Type>(Node.Lit({ value: read.five }))),
  Kept.filter(Row, row => Eq.isNot(row.note, null)),
)
const entries = state.list.map(row => [row.id, row] as const)

const kept: ReadonlyArray<Asked> = [
  {
    reader: 'Kept, two stages',
    label: 'a mapped row is its literal in the next stage',
    want: 1,
    ask: () => {
      const outcome = Kept.evaluatePipeline(Mapped, entries)
      return outcome._tag === 'Value' ? outcome.value.length : outcome._tag
    },
    apart: shallow,
  },
  {
    reader: 'Kept, two stages',
    label: "a mapped row's Option is read in the next stage",
    want: { _tag: 'Value', value: [5, null] },
    ask: () => Kept.evaluatePipeline(Noted, entries),
  },
  {
    reader: 'Kept, two stages',
    label: 'a logical row is held in the forms the next stage declares',
    want: { _tag: 'Value', value: [five, five] },
    ask: () => Kept.evaluatePipeline(Given, entries),
  },
]

const See = Operation.validate(
  Operation.define({ id: 'logical-readers.see', args: [Row], returns: Schema.Int }),
)
/** Answers only where its argument is held as its parameter's Schema declares. */
const foreign = Operation.implementations(
  'logical-readers',
  Operation.implement(See, row =>
    Option.isOption(row.note) ? Option.getOrElse(row.note, () => -1) : -99,
  ),
)
/** Its identity is a key left out: a claimed identity holding an Option is refused where it is defined. */
const Total = Schema.Struct({ n: Schema.optionalKey(Schema.Option(Schema.Int)) })
const Added = Operation.define({
  id: 'logical-readers.add',
  args: [Total, Total],
  returns: Total,
  claims: { commutative: true, associative: true, identity: { value: {}, side: 'both' } },
})
/** A total, or -99 where an Option is handed as what it holds. */
const totalOf = ({ n }: typeof Total.Type): number =>
  n === undefined ? 0 : Option.isOption(n) ? Option.getOrElse(n, () => 0) : -99
const adding = Operation.implementations(
  'logical-readers.adding',
  Operation.implement(Added, (a, b) => ({ n: Option.some(totalOf(a) + totalOf(b)) })),
)
const handed: ReadonlyArray<Asked> = [
  { label: 'a read', term: See($.r), want: 5 },
  { label: 'a logical literal', term: See(lit(read.five)), want: 5 },
  { label: 'a row of a keyed list', term: See(Arr.at($.rows, 1)), want: -1 },
  { label: 'each row of a sum', term: Arr.sum($.rows, row => See(row)), want: 4 },
  { label: 'a record built here', term: See(Rec.make(Row, { id: 1, note: $.r.note })), want: 5 },
].map(({ label, term, want }) => ({
  reader: 'a foreign argument',
  label,
  want,
  ask: () => Result.merge(Expr.evalResult(term, state, { foreign })),
}))

const reduced: ReadonlyArray<Asked> = [
  {
    reader: 'rows.reduce',
    label: 'each row and the total are handed in their declared form',
    want: 10,
    ask: () => {
      const five = Expr.fromNode<unknown, typeof Total.Type>(Node.Lit({ value: { n: 5 } }))
      const total = Arr.reduce($.rows, Added, () => five)
      const answer = Result.merge(Expr.evalResult(total, state, { foreign: adding }))
      return Schema.is(Total)(answer) ? totalOf(answer) : answer
    },
  },
]

const Bump = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state: at }) => [Transition.set(at.n, 1)],
  emits: ({ state: at }) => [
    Transition.emit('Told', { p: at.p, first: Arr.at(at.rows, 0), rows: at.rows }),
  ],
})
/** Emits values alone, no whole record: a form every reader agrees on today. */
const Plain = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state: at }) => [Transition.set(at.n, 1)],
  emits: ({ state: at }) => [Transition.emit('Told', { note: at.r.note, tags: at.p.tags })],
})
const machine = Machine.make({ state: State, transitions: { Bump, Plain } })

/** One step recorded, written as text, read back and verified. */
const verified = (arm: 'Bump' | 'Plain') =>
  Effect.gen(function* () {
    const opened = yield* Effect.fromResult(History.recording(machine, state))
    const { recording } = yield* Effect.fromResult(History.record(opened, { _tag: arm, input: {} }))
    const text = yield* History.encode(machine, yield* History.finish(recording))
    const back = yield* History.decode(machine, text, { maxBytes: 100_000, maxDepth: 64 })
    return (yield* History.verify(machine, back, History.runner)).run._tag
  }).pipe(
    Effect.catch(error => Effect.succeed(error._tag)),
    Effect.runPromise,
  )
const told = { _tag: 'Told', p: read.p, first: read.five, rows: read.rows }

/** One step appended to a journal in memory, and the journal verified. */
const journalled = (arm: 'Bump' | 'Plain') => {
  const stream = Journal.stream(`logical-readers-${arm}`)
  return Effect.gen(function* () {
    yield* Journal.open(stream, machine, state)
    yield* Journal.append(stream, machine, { _tag: arm, input: {} })
    return Journal.passed(
      yield* Journal.verify(stream, machine, { budget: { steps: 50, evaluations: 500 } }),
    )
  }).pipe(
    Effect.provide(Journal.memoryStore),
    Effect.catch(error => Effect.succeed(error._tag)),
    Effect.runPromise,
  )
}

const emitted: ReadonlyArray<Asked> = [
  {
    reader: 'an emitted record',
    label: 'through a journal',
    want: true,
    ask: () => journalled('Bump'),
    apart: 'a keyed list, or a row picked from a list, is no value of the Schema derived for it',
  },
  {
    reader: 'an emitted record',
    label: 'of an Option and a set, through a journal',
    want: true,
    ask: () => journalled('Plain'),
  },
  {
    reader: 'an emitted record',
    label: 'as the step gives it',
    want: [told],
    ask: () => {
      const given = Result.getOrThrow(Transition.step(Bump, state, {})).emitted
      return given.map(each => ({
        ...each,
        // A keyed list is a logical value: compared as its rows.
        rows: Keyed.isKeyed(each.rows) ? each.rows.toArray() : each.rows,
      }))
    },
    apart: shallow,
  },
  {
    reader: 'an emitted record',
    label: 'through the text of a history and its verification',
    want: 'Agreed',
    ask: () => verified('Bump'),
    apart: 'a keyed list, or a row picked from a list, is no value of the Schema derived for it',
  },
  {
    reader: 'an emitted record',
    label: 'of an Option and a set, through a history and its verification',
    want: 'Agreed',
    ask: () => verified('Plain'),
  },
]

const Child = Machine.make({
  state: Row,
  transitions: {
    Seen: Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: ({ state: row }) => Eq.is(row, lit(read.five)),
      apply: ({ state: row }) => [Transition.set(row.note, 6)],
    }),
    Opaque: Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: ({ state: row }) =>
        Expr.opaque({ name: 'is five', reads: [row] }, env =>
          isDeepStrictEqual(env.state, read.five),
        ),
      apply: ({ state: row }) => [Transition.set(row.note, 6)],
    }),
    OpaqueId: Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: ({ state: row }) =>
        Expr.opaque({ name: 'is the first', reads: [row.id] }, env => env.state.id === 1),
      apply: ({ state: row }) => [Transition.set(row.note, 6)],
    }),
    Noted: Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: ({ state: row }) => Eq.is(row.note, 5),
      apply: ({ state: row }) => [Transition.set(row.note, 6)],
    }),
  },
})
const each = Machine.each($.rows, Child).transitions
const six = { id: 1, note: Option.some(6) }

const rowsAfter = <I>(step: Transition.Transition<Env, I, unknown>, input: I): unknown =>
  Result.match(Transition.step(step, state, input), {
    onFailure: ({ why }) => why._tag,
    onSuccess: ({ state: next }) => Keyed.toArray(next.rows),
  })

const children: ReadonlyArray<Asked> = [
  {
    reader: 'Machine.each',
    label: 'a child guarded by its whole row',
    want: [six, none],
    ask: () => rowsAfter(each.Seen, { id: 1 }),
    apart: shallow,
  },
  {
    reader: 'Machine.each',
    label: 'a child guarded by an opaque body over its whole row',
    want: [six, none],
    ask: () => rowsAfter(each.Opaque, { id: 1 }),
    apart: 'an opaque body is handed its state as it is stored',
  },
  {
    reader: 'Machine.each',
    label: 'a child guarded by an opaque body over its key',
    want: [six, none],
    ask: () => rowsAfter(each.OpaqueId, { id: 1 }),
  },
  {
    reader: 'Machine.each',
    label: 'a child guarded by an Option of its row',
    want: [six, none],
    ask: () => rowsAfter(each.Noted, { id: 1 }),
  },
]

const Written = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state: at }) => [
    Transition.set(at.p, lit(read.p)),
    Transition.set(at.rows, Arr.with(at.rows, 0, lit({ id: 1, note: 6 }))),
  ],
})
const written: ReadonlyArray<Asked> = [
  {
    reader: 'a whole value written',
    label: 'a logical record is stored in the forms its place declares',
    want: { tags: new Set(['a', 'b']), a: Option.some(1) },
    ask: () => Result.getOrThrow(Transition.step(Written, state, {})).state.p,
  },
  {
    reader: 'a whole value written',
    label: 'a logical row is stored in the forms its place declares',
    want: [six, none],
    ask: () => rowsAfter(Written, {}),
  },
  {
    reader: 'a whole value written',
    label: 'a row the write only carried is the same object',
    want: true,
    ask: () => {
      const next = Result.getOrThrow(Transition.step(Written, state, {})).state
      return Keyed.toArray(next.rows)[1] === Keyed.toArray(state.rows)[1]
    },
    apart: 'a write of a whole list copies each row',
  },
]

const Open = Schema.Struct({ o: Schema.Struct({ u: Schema.Unknown }), card: Card })
const open: typeof Open.Type = {
  o: { u: new Set(['b', 'a']) },
  card: new Card({ n: 1, m: Option.some(2) }),
}
const at = Path.forSchema(Open)
const places: ReadonlyArray<Asked> = [
  {
    reader: 'a keyed list beside a plain one',
    label: 'of the same rows',
    want: true,
    ask: () => evaluated(asked(Eq.is($.rows, $.list))),
  },
  {
    reader: 'a keyed list beside a plain one',
    label: 'each beside the literal of its rows',
    want: [true, true],
    ask: () => [$.rows, $.list].map(list => evaluated(asked(Eq.is(list, lit(read.rows))))),
    apart: shallow,
  },
  {
    reader: 'an Unknown place below a struct',
    label: 'a set in it, read with the struct',
    want: { u: ['a', 'b'] },
    ask: () => Expr.evaluate(at.o, open),
    apart: shallow,
  },
  {
    reader: 'an Unknown place below a struct',
    label: 'the struct beside its literal',
    want: true,
    ask: () => Expr.evaluate(Eq.is(at.o, lit({ u: ['a', 'b'] })), open),
  },
  {
    reader: 'a Schema.Class',
    label: 'read whole is its declared fields',
    want: { n: 1, m: 2 },
    ask: () => Expr.evaluate(at.card, open),
    apart: 'an instance is read as it is stored',
  },
  {
    reader: 'a Schema.Class',
    label: 'beside its literal',
    want: true,
    ask: () => Result.getOrNull(Expr.evalResult(Eq.is(at.card, lit({ n: 1, m: 2 })), open)),
    apart: 'an instance is of no kind equality compares',
  },
]

const column = Path.forSchema(Schema.Struct({ row: Schema.Struct({ held: Row }) }))
const sql: ReadonlyArray<Asked> = (['sqlite', 'postgres'] as const).map(dialect => ({
  reader: 'Sql.toWhere',
  label: `a whole record beside its literal is refused by name, ${dialect}`,
  want: 'a read of the struct "row.held"',
  ask: () =>
    Result.match(Sql.toWhere(Eq.is(column.row.held, lit(read.five)), { dialect }), {
      onFailure: ({ parts }) => parts[0].detail.split(':')[0],
      onSuccess: ({ text }) => text,
    }),
}))

const rows = [
  ...partial,
  ...provers,
  ...sql,
  ...kept,
  ...handed,
  ...reduced,
  ...emitted,
  ...children,
  ...written,
  ...places,
]

describe('a value a term holds is logical, whichever reader is asked', () => {
  it.each(rows.map(row => [`${row.reader}: ${row.label}`, row] as const))('%s', async (_, row) => {
    const got = await row.ask()
    if (row.apart === undefined) expect(got).toStrictEqual(row.want)
    else
      expect(
        isDeepStrictEqual(got, row.want),
        `agrees now ("${row.apart}" is over): drop \`apart\``,
      ).toBe(false)
  })

  it('the provers are asked something they can decide', async () => {
    const held = asked(Eq.is($.n, $.n))
    expect(claim(held, await Effect.runPromise(Prove.invariant(State, held)))).toBe('the truth')
  })
})
