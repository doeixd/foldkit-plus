/**
 * In what form a value leaves a term for somebody outside it: every way out, and what stands inside
 * the value, by one table. There are three forms. `read`: as a term reads it, an Option its value or
 * null, a set and a keyed list a list, a key left out or an undefined null. `held`: as the state held
 * it. `passed`: what is inside as it was held, and an Option or a set that is itself the value as a
 * term reads it. A way out says which it is, what it gave while only the value itself was read by its
 * Schema, and why. Anything else must be refused by name.
 *
 * The last test finds a way out nobody put in the table: only the modules listed there may take from
 * an evaluator a value it has not opened.
 *
 * `pnpm mutate packages/metakit/test/what-leaves-a-term.mutations.ts`.
 */
import { Arr, Eq, Expr, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Journal from '@doeixd/metakit/journal'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import { Effect, Option, Result, Schema } from 'effect'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BATCH_PROTOCOL_VERSION, inProcessHost } from '../src/hostBatch.js'
import { isTable, tableRows } from '../src/loweredTable.js'
import { rows, Rows } from './support/readKinds.js'

const { Int, NullOr, Struct, Unknown } = Schema
const List = Schema.Array

/** What stands in the value: its Schema and what the state holds of it. */
const parts: Readonly<Record<string, readonly [schema: any, held: unknown]>> = {
  'a some': [Schema.Option(Int), Option.some(2)],
  'a none': [Schema.Option(Int), Option.none()],
  'a some of null': [Schema.Option(NullOr(Int)), Option.some(null)],
  'a set': [Sets.of(Int), new Set([2, 1])],
  'a keyed list': [Rows, rows],
  'a key left out': [Schema.optionalKey(Int), undefined],
  'an undefined': [Schema.UndefinedOr(Int), undefined],
}

type Where =
  | 'itself'
  | 'in a record'
  | 'in a list'
  | 'in a record of a list'
  | 'in a record made'
  | 'in a list made'
interface Cell {
  readonly part: string
  readonly where: Where
  /** The Schema and the value of the place read. */
  readonly schema: any
  readonly held: any
  /** The term over that place, and the Schema and the value of what it stands for. */
  readonly term: (from: any) => any
  readonly to: any
  readonly whole: any
}
const same = (from: any): any => from

const cells: ReadonlyArray<Cell> = Object.entries(parts).flatMap(([part, [schema, value]]) => {
  const Record = Struct({ x: schema, k: Int })
  const isKey = part === 'a key left out'
  const record = isKey ? { k: 1 } : { x: value, k: 1 }
  const read = { schema: Record, held: record, to: Record, whole: record, term: same }
  const at = (where: Where, cell: Omit<Cell, 'part' | 'where'>): Cell => ({ part, where, ...cell })
  const alone = { schema, held: value, to: schema, whole: value, term: same }
  return [
    ...(isKey
      ? []
      : [
          at('itself', alone),
          at('in a list', {
            ...alone,
            schema: List(schema),
            held: [value],
            to: List(schema),
            whole: [value],
          }),
        ]),
    at('in a record', read),
    at('in a record of a list', {
      ...read,
      schema: List(Record),
      held: [record],
      to: List(Record),
      whole: [record],
    }),
    at('in a record made', { ...read, term: s => Rec.make(Record, { x: s.x, k: s.k } as any) }),
    at('in a list made', {
      ...read,
      to: List(Record),
      whole: [record],
      term: s => Arr.make(List(Record), [s] as any),
    }),
  ]
})

/** `value` as a term reads it by `cell`, a key left out being null. */
const read = (value: any): any => {
  if (Option.isOption(value)) return read(Option.getOrNull(value))
  if (value === undefined) return null
  if (isTable(value)) return tableRows(value)!.map(read)
  if (value instanceof Set) return [...value].sort().map(read)
  if (Array.isArray(value)) return value.map(read)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, read(each)]))
}
const filled = ({ part, whole }: Cell): any =>
  part !== 'a key left out' ? whole : Array.isArray(whole) ? [{ x: null, k: 1 }] : { x: null, k: 1 }

type Form = 'read' | 'held' | 'passed'
const inForm = (form: Form, cell: Cell): unknown => {
  if (form === 'read') return read(filled(cell))
  // A keyed list is one value however it is reached: no place takes it apart.
  return form === 'passed' && cell.where === 'itself' && cell.part !== 'a keyed list'
    ? read(cell.whole)
    : cell.whole
}
/** `value` with each keyed list as its rows under a name of its own, so a table is no list of the same rows. */
const plain = (value: any): any => {
  if (isTable(value)) return { table: tableRows(value)!.map(plain) }
  if (Array.isArray(value)) return value.map(plain)
  if (typeof value !== 'object' || value === null || Option.isOption(value) || value instanceof Set)
    return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(each)]))
}

const isMade = ({ where }: Cell): boolean =>
  where === 'in a record made' || where === 'in a list made'
const isSomeNull = ({ part }: Cell): boolean => part === 'a some of null'
/** A path cannot say a some of null, so one that ends at it is refused. */
const endsAtSomeNull = (cell: Cell): boolean =>
  isSomeNull(cell) && (cell.where === 'itself' || cell.where === 'in a record made')

/** A way out that hands over a value a term gave. */
interface Exit {
  readonly gives: Form
  /** What it gave while only the value itself was read by its Schema, where that was another form. */
  readonly before?: Form
  readonly why: string
  /** The cells it refuses by name; where it does not say, a path's own refusal of a some of null. */
  readonly refuses?: (cell: Cell) => boolean
  /** How many cells it gives a value of at the least, where few can stand there. */
  readonly least?: number
  /** The cells another form is given of, and why that one. */
  readonly but?: readonly [of: (cell: Cell) => boolean, form: Form, why: string]
  readonly run: (cell: Cell) => unknown
}

const run = <A>(program: any): Promise<A> => Effect.runPromise(program)
const got = (result: any): any => Result.getOrThrow(result)
const paged = (answer: any): any => {
  if (!answer.ok) throw new Error(JSON.stringify(answer))
  return answer
}
const source = ({ schema }: Cell): any => (Path.from(Struct({ src: schema })) as any).src
const env = ({ held }: Cell): any => ({ src: held })
/** What stands at `out` before: a value of its Schema. */
const first = (cell: Cell): any => (cell.where === 'in a list made' ? [] : cell.held)

/** A step that writes the term to `out` and emits it, each where it is asked for. */
const stepOf = (
  cell: Cell,
  out: any,
  does: 'writes' | 'emits' | 'both',
  from: 'state' | 'input' | 'supplied' = 'state',
): any =>
  Transition.make({
    state: Struct({ src: cell.schema, k: Int, out }),
    input: Struct(from === 'input' ? { src: cell.schema } : {}),
    supplied: from === 'supplied' ? { src: cell.schema } : {},
    apply: (at: any) => [
      Transition.set(at.state.k, 2),
      ...(does === 'emits' ? [] : [Transition.set(at.state.out, cell.term(at[from].src))]),
    ],
    emits: (at: any) =>
      does === 'writes' ? [] : [Transition.emit('Told', { item: cell.term(at[from].src) })],
  } as any)
const start = (cell: Cell, out: unknown): any => ({ src: cell.held, k: 1, out })
const machineOf = (cell: Cell, out: any, does: 'writes' | 'emits' | 'both'): any =>
  Machine.make({
    state: Struct({ src: cell.schema, k: Int, out }),
    transitions: { Go: stepOf(cell, out, does) },
  } as any)
const dispatch = (machine: any, state: unknown): any =>
  got((Machine.dispatch as any)(machine, state, { _tag: 'Go', input: {} }))

const eachRow = (cell: Cell, does: 'writes' | 'emits'): any => {
  const Row: any = Struct({ id: Schema.String, src: cell.schema, out: Unknown })
  const Held: any = Arr.keyed(Row, (row: any) => row.id)
  const child: any = Machine.make({
    state: Row,
    transitions: {
      Go: Transition.make({
        state: Row,
        input: Struct({}),
        apply: ({ state }: any) => [
          Transition.set(state.out, does === 'writes' ? cell.term(state.src) : 1),
        ],
        emits: ({ state }: any) =>
          does === 'writes' ? [] : [Transition.emit('Told', { item: cell.term(state.src) })],
      } as any),
    },
  } as any)
  const placed: any = Machine.each((Path.from(Struct({ rows: Held })) as any).rows, child)
  const state = { rows: Keyed.make(Held, [{ id: 'a', src: cell.held, out: 0 }] as any) }
  return got((Transition.step as any)(placed.transitions.Go, state, { id: 'a' }))
}

const migrating = (cell: Cell): any => {
  const To: any = Struct({ y: Unknown })
  return Migration.make({
    from: Struct({ src: cell.schema }),
    to: To,
    transform: ({ from }: any) => Rec.make(To, { y: cell.term(from.src) } as any),
  } as any)
}

const keptRows = (cell: Cell, operator: (row: any) => any): ReadonlyArray<any> => {
  const Row: any = Struct({ id: Schema.String, src: cell.schema })
  const Held: any = Arr.keyed(Row, (row: any) => row.id)
  const kept: any = Kept.evaluateOperator(Held, operator(Row), [
    ['a', { id: 'a', src: cell.held }],
  ] as any)
  if (kept._tag !== 'Value') throw new Error(`refused: ${JSON.stringify(kept)}`)
  return kept.value.map((entry: any) => (Array.isArray(entry) ? entry[1] : entry))
}

/** The step that stores what an operation of the caller's answers, run where that is `answers`. */
const asking = (
  cell: Cell,
  returns: any,
  answers: (given: unknown) => unknown,
  takes: any = cell.to,
): unknown => {
  const op: any = Operation.define({
    id: 'test/what-leaves',
    version: 1,
    args: [takes],
    returns,
    nulls: 'strict',
  } as any)
  const foreign: any = Operation.implementations('test', Operation.implement(op, answers as any))
  const step = stepOf({ ...cell, term: from => op(cell.term(from)) }, returns, 'writes')
  const before = returns === cell.to ? first(cell) : false
  return got((Transition.step as any)(step, start(cell, before), {}, {}, { foreign })).state.out
}
/** An operation that says `nulls: 'strict'` is not called with nothing, and answers null. */
const isNothing = ({ part, where }: Cell): boolean =>
  where === 'itself' && (part === 'a none' || part === 'an undefined')

/** A value the term makes says by its Schema what a place that declares nothing cannot hold as declared. */
const madeThere = (cell: Cell): boolean => isMade(cell) || isSomeNull(cell)
const undeclared = {
  gives: 'passed',
  why: 'what is passed on is stored as it was held; what a term makes is refused where it says more than the place',
  refuses: madeThere,
} as const
/** A function takes a keyed list as its rows, and refuses the table by its contract. */
const noTable = (cell: Cell): boolean => cell.part === 'a keyed list' || endsAtSomeNull(cell)
const selectedPart = (cell: Cell, receiver: boolean): unknown => {
  if (isMade(cell)) throw new Error('[metakit] a selection makes nothing')
  const part: Schema.Top = cell.schema
  const Row = Struct({ src: part, n: Int })
  const { xs } = Path.from(Struct({ xs: List(Row) }))
  const { pipeline } = Kept.fromExpr(Arr.keep(xs, () => true))
  if (pipeline._tag !== 'CollectionPipeline') throw new Error('expected a selection')
  const entries = [['a', { src: cell.held, n: 1 }]] as const
  const state = receiver
    ? Kept.initPipeline(
        Kept.pipeFold(
          pipeline,
          Kept.sum(Row, row => row.n),
        ),
        entries,
      )
    : Kept.initPipeline(pipeline, entries)
  const result = Kept.operatorEntries(state.stages.at(-1)!)
  if (result._tag !== 'Value') throw new Error(JSON.stringify(result))
  const row = result.value[0]![1]
  if (!row || typeof row !== 'object' || !('src' in row)) throw new Error('expected a row')
  return row.src
}

const asRead = {
  gives: 'read',
  before: 'passed',
  why: 'every reader of a term is given the same value',
} as const
const emitted = {
  gives: 'read',
  before: 'passed',
  why: 'an emitted record is read as a term reads it, and a log compares it so',
} as const

const exits: Readonly<Record<string, Exit>> = {
  'Expr.eval': { ...asRead, run: cell => Expr.eval(cell.term(source(cell)), env(cell) as never) },
  'Path.get': {
    ...asRead,
    refuses: cell => isMade(cell) || endsAtSomeNull(cell),
    run: cell => {
      if (isMade(cell)) throw new Error('[metakit] a term is no path')
      return Option.getOrThrow(Path.get(source(cell), env(cell) as never))
    },
  },
  'a residual': {
    ...asRead,
    run: cell =>
      Expr.eval(
        Expr.residualize(cell.term(source(cell)), env(cell) as never) as any,
        env(cell) as never,
      ),
  },
  'an artifact read back': {
    ...asRead,
    run: async cell => {
      const state: any = Struct({ src: cell.schema })
      const wire = JSON.parse(
        JSON.stringify(await run(Artifact.encodeExpr(cell.term(source(cell))))),
      )
      const back: any = await run(
        (Artifact.decodeForSchema as any)(wire, { schema: state, result: cell.to }),
      )
      return Expr.eval(back, env(cell) as never)
    },
  },
  'a compiled term': {
    ...asRead,
    run: cell => {
      const answer = (Compile.expr(cell.term(source(cell))) as any)(env(cell))
      return answer?.ok === true ? answer.value : answer
    },
  },
  'a function with no result declared': {
    ...asRead,
    refuses: noTable,
    run: cell =>
      got(
        Fn.runChecked(
          Fn.make({ b: cell.schema } as any, (({ b }: any) => cell.term(b)) as any) as any,
          { b: cell.held } as never,
        ),
      ),
  },
  'a function that declares its result': {
    gives: 'held',
    refuses: noTable,
    why: 'a result is given as its Schema stores it',
    run: cell =>
      got(
        Fn.runChecked(
          (
            Fn.make({ b: cell.schema } as any, (({ b }: any) => cell.term(b)) as any) as any
          ).returns(cell.to),
          { b: cell.held } as never,
        ),
      ),
  },
  "an operation's argument": {
    gives: 'held',
    why: 'an operation is given what the Schema of its argument holds',
    refuses: cell => isNothing(cell) || endsAtSomeNull(cell),
    run: cell => {
      let given: Option.Option<unknown> = Option.none()
      const calls = (value: unknown) => {
        given = Option.some(value)
        return true
      }
      if (isNothing(cell))
        throw new Error('[metakit] a strict operation is not called with nothing')
      asking(cell, Schema.Boolean, calls)
      return Option.getOrThrow(given)
    },
  },
  "an operation's argument that declares nothing": {
    ...undeclared,
    refuses: cell => isNothing(cell) || madeThere(cell),
    run: cell => {
      let given: Option.Option<unknown> = Option.none()
      if (isNothing(cell))
        throw new Error('[metakit] a strict operation is not called with nothing')
      const calls = (value: unknown) => {
        given = Option.some(value)
        return true
      }
      asking(cell, Schema.Boolean, calls, Unknown)
      return Option.getOrThrow(given)
    },
  },
  "an operation's answer, stored": {
    gives: 'held',
    why: 'the answer is stored as its Schema says',
    // An operation that gives a list, a set or an Option is refused at the call, as it was.
    refuses: cell =>
      endsAtSomeNull(cell) ||
      (!isNothing(cell) && cell.where !== 'in a record' && cell.where !== 'in a record made'),
    run: cell => asking(cell, cell.to, value => value),
  },
  'a write to a place that declares it': {
    gives: 'held',
    why: 'a write stores what its place declares',
    run: cell =>
      got(Transition.step(stepOf(cell, cell.to, 'writes'), start(cell, first(cell)), {} as never))
        .state.out,
  },
  'a write to a place that declares nothing': {
    ...undeclared,
    run: cell =>
      got(Transition.step(stepOf(cell, Unknown, 'writes'), start(cell, 0), {} as never)).state.out,
  },
  'the same, by a page': {
    ...undeclared,
    run: cell =>
      paged((Compile.transition(stepOf(cell, Unknown, 'writes')) as any)(start(cell, 0), {})).state
        .out,
  },
  'the same, of an input': {
    ...undeclared,
    run: cell =>
      got(
        (Transition.step as any)(stepOf(cell, Unknown, 'writes', 'input'), start(cell, 0), {
          src: cell.held,
        }),
      ).state.out,
  },
  'the same, of a supplied value': {
    ...undeclared,
    run: cell =>
      got(
        (Transition.step as any)(
          stepOf(cell, Unknown, 'writes', 'supplied'),
          start(cell, 0),
          {},
          { src: cell.held },
        ),
      ).state.out,
  },
  'the same, by a machine': {
    ...undeclared,
    run: cell => dispatch(machineOf(cell, Unknown, 'writes'), start(cell, 0)).state.out,
  },
  'the same, by a machine placed on a row': {
    ...undeclared,
    run: cell => (tableRows(eachRow(cell, 'writes').state.rows) as any)[0].out,
  },
  'the same, by a migration': {
    ...undeclared,
    but: [
      ({ part }) => part === 'an undefined',
      'held',
      'a migration keeps which absence its source held',
    ],
    run: cell => got(Migration.run(migrating(cell), env(cell) as never)).y,
  },
  'the same, by the page of a migration': {
    ...undeclared,
    but: [
      ({ part }) => part === 'an undefined',
      'held',
      'a migration keeps which absence its source held',
    ],
    run: cell => paged((Compile.migration(migrating(cell)) as any)(env(cell))).value.y,
  },
  'an emit': {
    ...emitted,
    run: cell =>
      (got(Transition.step(stepOf(cell, Unknown, 'emits'), start(cell, 0), {} as never)) as any)
        .emitted[0].item,
  },
  'an emit, by a page': {
    ...emitted,
    run: cell =>
      paged((Compile.transition(stepOf(cell, Unknown, 'emits')) as any)(start(cell, 0), {}))
        .emitted[0].item,
  },
  'an emit, by a machine': {
    ...emitted,
    run: cell => dispatch(machineOf(cell, Unknown, 'emits'), start(cell, 0)).emitted[0].item,
  },
  'an emit, by a machine placed on a row': {
    ...emitted,
    run: cell => eachRow(cell, 'emits').emitted[0].item,
  },
  'the state a history folds': {
    gives: 'held',
    why: 'a log folds the writes, each stored as its place declares',
    run: async cell => {
      const machine = machineOf(cell, cell.to, 'writes')
      const recording: any = got(History.recording(machine, start(cell, first(cell)) as never))
      const { recording: after }: any = got(
        (History.record as any)(recording, { _tag: 'Go', input: {} }),
      )
      return got(History.replay(machine, (await run(History.finish(after))) as never) as any).out
    },
  },
  'the state a journal folds': {
    gives: 'held',
    why: 'a log folds the writes, each stored as its place declares',
    run: cell => {
      const machine = machineOf(cell, cell.to, 'writes')
      const stream = Journal.stream('leaves')
      const program: any = Effect.gen(function* () {
        yield* Journal.open(stream, machine, start(cell, first(cell)) as never) as any
        yield* (Journal.append as any)(stream, machine, { _tag: 'Go', input: {} })
        const back: any = yield* Journal.replay(stream, { schema: machine.stateSchema }) as any
        return back.state.out
      } as any)
      return run(
        Effect.provideServiceEffect(program, Journal.JournalStore, Journal.makeMemoryStore) as any,
      )
    },
  },
  'a row a kept filter gives': {
    gives: 'held',
    why: 'a row passes a filter as it is',
    refuses: isMade,
    run: cell => {
      if (isMade(cell)) throw new Error('[metakit] a filter makes nothing')
      return keptRows(cell, Row => Kept.filter(Row, (($: any) => Eq.is($.id, 'a')) as any))[0].src
    },
  },
  'a row an extracted keep gives': {
    gives: 'read',
    before: 'held',
    why: 'the surviving list is the value of the expression',
    refuses: isMade,
    run: cell => selectedPart(cell, false),
  },
  'a row an extracted keep passes to a fold': {
    gives: 'held',
    why: 'the fold receives a complete row at its own declaration',
    refuses: isMade,
    run: cell => selectedPart(cell, true),
  },
  'a row a kept map gives': {
    gives: 'held',
    before: 'passed',
    why: 'the last map of a view stores its row by the Schema its term carries',
    but: [
      cell => cell.where === 'in a list made' || (isNothing(cell) && cell.part === 'an undefined'),
      'read',
      'Arr.make carries no Schema yet (#991), and the row kept what its items held; a row that is undefined is null, as its type says',
    ],
    run: cell => keptRows(cell, Row => Kept.map(Row, (($: any) => cell.term($.src)) as any))[0],
  },
}

/** Another value of each part's Schema, for a write to change. */
const others: Readonly<Record<string, unknown>> = {
  'a some': Option.none(),
  'a none': Option.some(9),
  'a some of null': Option.none(),
  'a set': new Set([7]),
  'a keyed list': Keyed.make(Rows, []),
  'a key left out': 9,
  'an undefined': 9,
}
const other = ({ part, where }: Cell): unknown => {
  const record = { x: others[part], k: 5 }
  if (where === 'itself') return others[part]
  if (where === 'in a list') return [others[part]]
  return where === 'in a record of a list' || where === 'in a list made' ? [record] : record
}

/** The command an upcast gives, whose input declares `y` as `to`. */
const upcast = (cell: Cell, to: any): any => {
  const State = Struct({ n: Int })
  const machine = (input: any): any =>
    Machine.make({
      state: State,
      transitions: {
        Go: Transition.make({
          state: State,
          input,
          apply: ({ state }: any) => [Transition.set(state.n, 1)],
        } as any),
      },
    } as any)
  const Sent: any = Struct({ y: to })
  const moving = (Migration.machine as any)({
    from: machine(Struct({ src: cell.schema })),
    to: machine(Sent),
    state: Migration.make({
      from: State,
      to: State,
      transform: ({ from }: any) => Rec.make(State, { n: from.n }),
    }),
    commands: ({ from, to: into }: any) => [
      (Migration.upcast as any)(from.Go, into.Go, {
        input: ({ input }: any) => Rec.make(Sent, { y: cell.term(input.src) } as any),
      }),
    ],
  })
  const command = { _tag: 'Sent', arm: 'Go', input: { src: cell.held }, supplied: {} }
  return got((History.upcastCommand as any)(moving, { n: 0 }, command)).input.y
}

const keptFold = (cell: Cell, fold: (row: any) => any): unknown => {
  const Row: any = Struct({ id: Schema.String, src: cell.schema })
  const rows = ['a', 'b'].map(id => [id, { id, src: cell.held }] as const)
  const outcome: any = Kept.foldOutcome(Kept.initFold(fold(Row), rows as any))
  if (outcome._tag !== 'Value') throw new Error(`refused: ${JSON.stringify(outcome)}`)
  return outcome.value
}

const hosted = async (program: any, call: any): Promise<any> => {
  const request: any = {
    version: BATCH_PROTOCOL_VERSION,
    identity: 'test',
    program,
    calls: [{ id: 'one', call }],
  }
  const { answers }: any = await run(inProcessHost().runBatch(request))
  return answers[0].answer
}

/** `value` of an observed write, which writes an undefined as a mark of its own, since JSON has none. */
const unmarked = (value: any): any => {
  if (Array.isArray(value)) return value.map(unmarked)
  if (typeof value !== 'object' || value === null) return value
  if (value._id === 'metakit/Undefined') return undefined
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, unmarked(each)]))
}

/** What an observed write says by name, since it carries JSON: an Option, a set or a table below the value itself. */
const notObserved = (cell: Cell): boolean =>
  madeThere(cell) ||
  cell.part === 'a keyed list' ||
  (cell.where !== 'itself' && ['a some', 'a none', 'a set'].includes(cell.part))
const observed = { ...undeclared, refuses: notObserved, least: 9 } as const

/** An operation's answer is a scalar or a record; a list, a set or an Option of its own is refused at the call. */
const noAnswer = (cell: Cell): boolean =>
  isSomeNull(cell) ||
  (!isNothing(cell) && cell.where !== 'in a record' && cell.where !== 'in a record made')

/** What a distinct compares: a scalar, or a record or a list of them. */
const notCompared = (cell: Cell): boolean =>
  isSomeNull(cell) ||
  cell.part === 'a keyed list' ||
  cell.where === 'in a record of a list' ||
  cell.where === 'in a list made' ||
  (cell.part === 'a set' && cell.where !== 'itself')

/** The ways out that stand further from a term: a view, a log's command, a host's answer. */
const further: Readonly<Record<string, Exit>> = {
  'the input an upcast gives, a place that declares it': {
    gives: 'held',
    why: 'the input is stored as the arm it is sent to declares',
    run: cell => upcast(cell, cell.to),
  },
  'the input an upcast gives, a place that declares nothing': {
    ...undeclared,
    but: [
      ({ part }) => part === 'an undefined',
      'held',
      'a migration keeps which absence its source held',
    ],
    run: cell => upcast(cell, Unknown),
  },
  'an observed write to a place that declares nothing': {
    ...observed,
    run: cell => {
      const step = stepOf(cell, Unknown, 'writes')
      const { writes } = got((Machine.stepObserved as any)(step, start(cell, 0), {}))
      return unmarked(writes.find(({ path }: any) => path[0] === 'out').value)
    },
  },
  'a state made of the observed writes': {
    gives: 'held',
    why: 'an observed write carries what was stored',
    run: cell => {
      const step = stepOf(cell, cell.to, 'writes')
      const before = start(cell, other(cell))
      const { writes } = got((Machine.stepObserved as any)(step, before, {}))
      return (Machine.applyObserved as any)(before, writes, {
        schema: Option.getOrThrow(step.stateSchema),
      }).out
    },
  },
  "a view's derived value": {
    ...asRead,
    run: cell => {
      const State: any = Struct({ src: cell.schema, k: Int, out: Unknown })
      const machine = (Machine.make as any)({ state: State, transitions: {} })
      const expr = cell.term((Path.from(State) as any).src)
      return ((Visible.make as any)(machine, start(cell, 0), { derived: { it: { expr } } }) as any)
        .derived.it
    },
  },
  'a prepared term': {
    ...asRead,
    run: async cell => {
      const prepared: any = await run(Interpreter.prepare(cell.term(source(cell))))
      return prepared.evaluateSync(env(cell))
    },
  },
  "a host's answer to a term": {
    ...asRead,
    run: async cell => {
      const answer = await hosted(
        { _tag: 'Expr', expr: cell.term(source(cell)) },
        { _tag: 'Expr', env: env(cell) },
      )
      if (answer._tag !== 'Value') throw new Error(JSON.stringify(answer))
      return answer.value
    },
  },
  "a host's answer to a step": {
    ...observed,
    run: async cell => {
      const program = { _tag: 'Transition', transition: stepOf(cell, Unknown, 'writes') }
      const answer = await hosted(program, { _tag: 'Step', state: start(cell, 0), input: {} })
      if (answer._tag !== 'Stepped') throw new Error(JSON.stringify(answer))
      return answer.state.out
    },
  },
  'the one row a kept fold finds': {
    ...asRead,
    run: cell =>
      keptFold(cell, Row =>
        Kept.the(Row, (($: any) => cell.term($.src)) as any, (($: any) => Eq.is($.id, 'a')) as any),
      ),
  },
  'what a kept reduce gives': {
    ...asRead,
    before: 'held',
    refuses: noAnswer,
    least: 14,
    run: cell => {
      const op: any = Operation.define({
        id: 'test/either',
        version: 1,
        args: [cell.to, cell.to],
        returns: cell.to,
        nulls: 'own',
        claims: { associative: true, commutative: true, identity: { value: null, side: 'both' } },
      } as any)
      const last = Operation.implementations(
        'test',
        Operation.implement(op, ((a: any, b: any) => b ?? a) as any),
      )
      return keptFold(cell, Row =>
        (Kept.reduce as any)(Row, op, ($: any) => cell.term($.src), last),
      )
    },
  },
  // A record or a list that holds an Option was refused, as no scalar; it is compared by what it reads as.
  'a value a kept distinct gives': {
    ...asRead,
    refuses: notCompared,
    run: cell =>
      keptRows(cell, Row => Kept.distinct(Row, (($: any) => cell.term($.src)) as any))[0],
  },
}

/** The words of a refusal that says what it refuses: ours, a test operation's, or an observed write's. */
const byName =
  /\[metakit|test\/what-leaves: expected|test\/either|"unobservable"|cannot be observed|kept\.distinct/

describe('what a term gives to somebody outside', () => {
  it.each(Object.entries({ ...exits, ...further }))('%s', async (_, exit) => {
    const wrong: Array<unknown> = []
    let given = 0
    for (const cell of cells) {
      const name = `${cell.part} ${cell.where}`
      const refuses = (exit.refuses ?? endsAtSomeNull)(cell)
      const form = exit.but?.[0](cell) === true ? exit.but[1] : exit.gives
      const answer = await Promise.resolve()
        .then(() => exit.run(cell))
        .then(
          value => ({ value }),
          (error: unknown) => ({ refused: String(error) }),
        )
      if ('refused' in answer) {
        if (!refuses || !byName.test(answer.refused)) wrong.push([name, answer.refused])
        continue
      }
      given++
      if (refuses) wrong.push([name, 'not refused', answer.value])
      else
        try {
          expect(plain(answer.value)).toStrictEqual(plain(inForm(form, cell)))
        } catch {
          wrong.push([name, form, plain(answer.value)])
        }
    }
    expect(wrong).toEqual([])
    expect(given).toBeGreaterThanOrEqual(exit.least ?? 15)
  })
})

/**
 * The modules that ask an evaluator for a value it has not opened, or say themselves in what form one
 * goes on, and the ways out above that reach each. Every other module asks `evalNode`, which opens
 * what it gives as `Expr.eval` does. It finds a module by the names of five functions, so it does not
 * see one that hands a value on by a helper of another name, nor what the lowering prints: a page is
 * held by the ways out above that run one.
 */
const takesUnopened: Readonly<Record<string, ReadonlyArray<string>>> = {
  // Runs a witness again by the step that `transitionRun.ts` runs, and gives a verdict.
  'abstract/replay.ts': ['a write to a place that declares it'],
  'fnRun.ts': ['a function with no result declared', 'a function that declares its result'],
  'historyMigrate.ts': [
    'the input an upcast gives, a place that declares it',
    'the input an upcast gives, a place that declares nothing',
  ],
  'keptOperators.ts': ['a row a kept map gives', 'a row an extracted keep gives'],
  'keptPositions.ts': ['a row a kept map gives', 'a row an extracted keep gives'],
  'keptReceive.ts': ['a row an extracted keep passes to a fold'],
  'keptSelection.ts': ['a row an extracted keep gives', 'a row an extracted keep passes to a fold'],
  'migrationRun.ts': ['the same, by a migration'],
  'migrationStore.ts': ['the same, by a migration'],
  'openedFor.ts': ["an operation's argument"],
  'ops/foreignArgument.ts': ["an operation's argument"],
  'ops/foreignCall.ts': ["an operation's answer, stored"],
  'ops/folds.ts': ['a write to a place that declares it'],
  'ops/partial.ts': ['a residual'],
  'ops/residualize.ts': ['a residual'],
  // A constant under a different declaration is placed before checking the target.
  'prove/implementsEmits.ts': ['a write to a place that declares it'],
  'transitionRun.ts': ['a write to a place that declares nothing', 'an emit'],
  'writeHoldRun.ts': ['a write to a place that declares it'],
  // The words of a refusal: the variant a write would have changed to.
  'writeStepChecks.ts': [],
}
/** Where the evaluator and the reading it keeps are. */
const theEvaluator = ['ops/eval.ts', 'termValue.ts']

it('has every module that may hand a value on unopened', () => {
  const src = join(import.meta.dirname, '../src')
  const calls = /\b(?:evaluateWith|evalTerm|storedRowOf|givenTo|openedFor)\(/
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && calls.test(readFileSync(join(src, file), 'utf8')))
    .filter(file => !theEvaluator.includes(file))
  expect([...found].sort()).toEqual(Object.keys(takesUnopened).sort())
  const unnamed = Object.values(takesUnopened).flatMap(names =>
    names.filter(name => !(name in exits || name in further)),
  )
  expect(unnamed).toEqual([])
})
