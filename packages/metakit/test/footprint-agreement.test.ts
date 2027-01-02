/**
 * A footprint against what a step does: over states and inputs drawn from
 * their Schemas, every place a step's evaluation reads is a place its
 * footprint reads (or a field a patch carries over), every place read on
 * every step it takes was read, and every write it made is a place its
 * footprint writes. Reads are counted by a proxy on every record of the state
 * and the input (`get` and descriptor reads of each field), as
 * `keyed-reads.test.ts` counts a row's.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { valuesForSchema } from '../src/conformanceValues.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'
import { evalNode, evaluateWith } from '../src/ops/eval.js'
import { isHeldList, type HeldList } from '../src/pathStore.js'
import { isPlainObject } from '../src/platform.js'
import { Bump, BumpInner, Freeze, Reopen, ReopenAndBump, UpdateCounter } from './corpus/rules.js'
import { unchecked } from './support/unchecked.js'

interface Read {
  readonly path: ReadonlyArray<string>
  readonly value: unknown
  readonly evaluating: boolean
}

const rowSegment = (list: HeldList, row: unknown): string =>
  list.structured !== undefined
    ? (list.structured.encode(list.structured.read(row)) ?? String(row))
    : String(isPlainObject(row) ? row[list.keyField] : row)

/** `value` with every record in it behind a proxy, logging each read of a field under `path`. */
const instrument = (
  value: unknown,
  path: ReadonlyArray<string>,
  log: Array<Read>,
  evaluating: () => boolean,
): unknown => {
  if (isHeldList(value)) {
    const rows = value
      .toArray()
      .map(row => instrument(row, [...path, rowSegment(value, row)], log, evaluating))
    const held = keyedFromRows(value, rows)
    // Building the index reads every key, which is not the step's read.
    log.length = 0
    return held
  }
  if (Array.isArray(value))
    return value.map((each, at) => instrument(each, [...path, String(at)], log, evaluating))
  if (!isPlainObject(value)) return value
  // Each field read, by `get` or by its descriptor, is logged; a getter would be refused unread.
  const out: Record<string, unknown> = {}
  const raws: Record<string, unknown> = {}
  for (const [field, raw] of Object.entries(value)) {
    out[field] = instrument(raw, [...path, field], log, evaluating)
    raws[field] = raw
  }
  const read = (key: PropertyKey): void => {
    if (typeof key === 'string' && Object.hasOwn(raws, key))
      log.push({ path: [...path, key], value: raws[key], evaluating: evaluating() })
  }
  return new Proxy(out, {
    get: (held, key, receiver) => (read(key), Reflect.get(held, key, receiver)),
    getOwnPropertyDescriptor: (held, key) => (
      read(key),
      Reflect.getOwnPropertyDescriptor(held, key)
    ),
  })
}

/** The element of a list `list` the concrete segment `at` names: a held list's by key, an array's by index. */
const elementAt = (list: unknown, at: string): unknown =>
  isHeldList(list)
    ? list.toArray().find(row => rowSegment(list, row) === at)
    : Array.isArray(list)
      ? list[Number(at)]
      : isPlainObject(list)
        ? list[at]
        : undefined

/** Whether two keys are one, as `Eq.is` compares them: text by its well-formed form. */
const sameKey = (a: unknown, b: unknown): boolean =>
  typeof a === 'string' && typeof b === 'string'
    ? Node.wellFormed(a) === Node.wellFormed(b)
    : Object.is(a, b)

/** Whether `place` names the field a step changed of the row whose key it names. */
const coversRow = (
  place: Graph.Place,
  write: {
    readonly path: ReadonlyArray<string>
    readonly key: { readonly field: string; readonly value: unknown }
    readonly field: string
  },
  env: unknown,
): boolean => {
  const list = ['state', ...write.path]
  if (place.length < list.length || !meets(place.slice(0, list.length), list, env)) return false
  if (place.length === list.length) return true
  const segment = place[list.length]!
  const held = Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(list), env))
  const named =
    typeof segment === 'string'
      ? segment === Path.EVERY
      : Graph.Dynamic.$match(segment, {
          Key: ({ field, value }) =>
            field === write.key.field &&
            (isHeldList(held) && held.structured !== undefined
              ? Option.getOrUndefined(held.keyOf(write.key.value)) ===
                Option.getOrUndefined(held.keyOf(evalNode(value, env)))
              : sameKey(write.key.value, evalNode(value, env))),
          Region: ({ binder, test }) => {
            const rows = isHeldList(held) ? held.toArray() : Array.isArray(held) ? held : []
            const row = rows.find(
              each =>
                isPlainObject(each) &&
                (isHeldList(held) && held.structured !== undefined
                  ? Option.getOrUndefined(held.keyOf(write.key.value)) ===
                    Option.getOrUndefined(held.keyOf(held.structured.read(each)))
                  : sameKey(write.key.value, each[write.key.field])),
            )
            if (row === undefined) return true
            return evalNode(test, Object.assign({}, env, { [binder.slot]: row })) !== false
          },
          At: () => true,
          // Which rows there are and their order are not a field of one of them.
          Membership: () => false,
          Order: () => false,
        })
  return named && (place.length === list.length + 1 || place[list.length + 1] === write.field)
}

/**
 * Whether `place` and the concrete `path` name one place, one at or under the
 * other: a found segment is read in `env` and names the element whose key
 * holds its value, or the one at its index.
 */
const meets = (place: Graph.Place, path: ReadonlyArray<string>, env: unknown): boolean => {
  let value: unknown = env
  for (let at = 0; at < Math.min(place.length, path.length); at++) {
    const segment = place[at]!
    const concrete = path[at]!
    // A list's membership is how many elements it holds, and nothing under one of them.
    if (typeof segment !== 'string' && Graph.Dynamic.$is('Membership')(segment))
      return path[at + 1] === undefined
    const element = elementAt(value, concrete)
    const named =
      typeof segment === 'string'
        ? segment === concrete || segment === Path.EVERY
        : Graph.Dynamic.$match(segment, {
            Key: ({ field, value: key }) =>
              isHeldList(value) && value.structured !== undefined
                ? Option.exists(value.keyOf(evalNode(key, env)), k => k === concrete)
                : isPlainObject(element) && sameKey(element[field], evalNode(key, env)),
            Region: ({ binder, test }) =>
              isPlainObject(element) &&
              evalNode(test, Object.assign({}, env, { [binder.slot]: element })) !== false,
            At: ({ index }) =>
              (isHeldList(value) ? value.toArray() : Array.isArray(value) ? value : []).indexOf(
                element,
              ) === evalNode(index, env),
            // Answered above: a membership or order ends the place.
            Membership: () => true,
            Order: () => true,
          })
    if (!named) return false
    value = element
  }
  return true
}

/** The concrete paths a place read on every step names in `env`, each with whether it stops at a missing value. */
const expand = (
  place: Graph.Place,
  value: unknown,
  prefix: ReadonlyArray<string>,
): ReadonlyArray<{ readonly path: ReadonlyArray<string>; readonly short: boolean }> => {
  if (place.length === 0) return [{ path: prefix, short: false }]
  if (value === null || value === undefined || typeof value !== 'object')
    return [{ path: prefix, short: true }]
  const [segment, ...rest] = place
  // Which elements a list holds is read where the list is.
  if (typeof segment !== 'string' && Graph.Dynamic.$is('Membership')(segment))
    return [{ path: prefix, short: false }]
  if (typeof segment !== 'string')
    throw new Error('a place read on every step has no found segment')
  if (segment === Path.EVERY) {
    const rows = isHeldList(value)
      ? value.toArray().map(row => [rowSegment(value, row), row] as const)
      : Array.isArray(value)
        ? value.map((row, at) => [String(at), row] as const)
        : []
    return rows.flatMap(([at, row]) => expand(rest, row, [...prefix, at]))
  }
  return expand(rest, isPlainObject(value) ? value[segment] : undefined, [...prefix, segment])
}

const startsWith = (path: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean =>
  prefix.length <= path.length && prefix.every((segment, at) => path[at] === segment)

interface Tally {
  steps: number
  taken: number
  exact: number
}

/**
 * Checks `transition`'s footprint against its steps over states drawn from
 * `state` and inputs drawn from `input` and from `around(state)`.
 */
const agreesOver = <S, I, E>(
  transition: Transition.Transition<S, I, E>,
  state: Schema.Codec<S, unknown>,
  input: Schema.Codec<I, unknown>,
  around: (state: S) => ReadonlyArray<I> = () => [],
  keyable: (input: I) => boolean = () => true,
): Tally => {
  const footprint = Transition.footprint(transition)
  const reads = [...footprint.reads.must, ...Option.getOrElse(footprint.reads.may, () => [])]
  const writes = [...footprint.writes.must, ...footprint.writes.may]
  // A patch changes a row by copying it: its other fields are carried, not read.
  const carried = footprint.writes.may.map(place => place.slice(0, -1))
  // A state as its Schema holds it, a list declared keyed decoded to a held list; one it refuses is no state.
  const decode = Schema.decodeUnknownOption(state)
  const encode = Schema.encodeUnknownOption(state)
  const states = valuesForSchema(state, { seed: 7, count: 25 }).values.flatMap(raw =>
    Option.toArray(Option.orElse(decode(raw), () => Option.flatMap(encode(raw), decode))),
  )
  const drawn = valuesForSchema(input, { seed: 11, count: 8 }).values
  const tally: Tally = { steps: 0, taken: 0, exact: Graph.exact(footprint.reads) ? 1 : 0 }
  for (const raw of states) {
    for (const given of [...drawn, ...around(raw)].filter(keyable)) {
      const env = { state: raw, input: given, supplied: {} }
      const log: Array<Read> = []
      let depth = 0
      const evaluating = () => depth > 0
      const held = instrument(env, [], log, evaluating)
      // As a step evaluates: a write's list is an edit of the one held, whose other rows are not read.
      const evaluate: Node.Evaluate = (node, at, takes) => {
        depth++
        try {
          return evaluateWith()(node, at, takes)
        } finally {
          depth--
        }
      }
      // cast: `instrument` gives the value it was given, each record behind a counting proxy
      const { state: s, input: i } = held as { readonly state: S; readonly input: I }
      // The whole check reads the state whole: evaluation's reads are counted on a step with none,
      // and the step is taken where the plain one is.
      const counted = Transition.stepWith(evaluate, unchecked(transition), s, i, undefined)
      const stepped = Result.flatMap(counted, () => Transition.step(transition, raw, given))
      tally.steps++
      for (const read of log.filter(each => each.evaluating)) {
        const covered =
          Option.isNone(footprint.reads.may) ||
          reads.some(place => meets(place, read.path, env)) ||
          carried.some(
            place =>
              place.length <= read.path.length &&
              meets(place, read.path.slice(0, place.length), env),
          )
        expect(covered, `${read.path.join('.')} read outside the footprint`).toBe(true)
      }
      if (Result.isFailure(stepped)) continue
      tally.taken++
      for (const place of footprint.reads.must) {
        for (const { path, short } of expand(place, env, [])) {
          const read = log.some(
            each =>
              startsWith(each.path, path) ||
              (short && each.path.length === path.length && startsWith(path, each.path)),
          )
          expect(read, `${path.join('.')} must be read and was not`).toBe(true)
        }
      }
      const observed = Machine.stepObserved(transition, raw, given)
      expect(Result.isSuccess(observed)).toBe(true)
      for (const write of Result.isSuccess(observed) ? observed.success.writes : []) {
        const covered =
          write.kind === 'keyed-field'
            ? writes.some(place => coversRow(place, write, env))
            : writes.some(place => meets(place, ['state', ...write.path], env))
        expect(covered, `${write.path.join('.')} written outside the footprint`).toBe(true)
      }
    }
  }
  return tally
}

const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int, stock: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines, open: Schema.Boolean })
const ById = Schema.Struct({ id: Schema.String })
const keysOf = (state: typeof Cart.Type): ReadonlyArray<{ readonly id: string }> =>
  Array.from(state.lines, line => ({ id: line.id }))
/**
 * A key a held list finds a row by: one holding a NUL is none, and a fold
 * pinned to it asks its test of every row, each answer refused or false
 * whatever the row holds (the last test here shows it).
 */
const keyable = (input: { readonly id: string }): boolean => !input.id.includes('\u0000')

const SetQty = Transition.make({
  state: Cart,
  input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
  ],
})
const Add = Transition.make({
  state: Cart,
  input: ById,
  when: ({ state, input }) =>
    Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
  ],
})
const Remove = Transition.make({
  state: Cart,
  input: ById,
  apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
})
const Total = Transition.make({
  state: Cart,
  input: Schema.Struct({}),
  when: ({ state }) =>
    Bool.and(
      state.open,
      Ord.lte(
        Arr.sum(state.lines, row => row.qty),
        1000,
      ),
    ),
  apply: ({ state }) => [Transition.set(state.open, false)],
})
const Restock = Transition.make({
  state: Cart,
  input: Schema.Struct({ low: Schema.Int }),
  when: ({ state }) =>
    Expr.when(state.open, {
      then: Arr.every(state.lines, row => Ord.gte(row.stock, 0)),
      else: false,
    }),
  apply: ({ state, input }) => [
    Transition.patchWhere(
      state.lines,
      row => Ord.lt(row.stock, input.low),
      row => ({
        stock: Num.add(row.stock, input.low),
      }),
    ),
  ],
})

const Todo = Schema.Struct({ id: Schema.String, done: Schema.Boolean, title: Schema.String })
const Board = Schema.Struct({ todos: Schema.Array(Todo), cells: Schema.Array(Schema.Int) })
const Toggle = Transition.make({
  state: Board,
  input: ById,
  apply: ({ state, input }) => [
    Transition.patch(state.todos, input.id, row => ({ done: Bool.not(row.done) })),
  ],
})
const Mark = Transition.make({
  state: Board,
  input: Schema.Struct({ at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })) }),
  apply: ({ state, input }) => [Transition.setAt(state.cells, input.at, 1)],
})
const Child = Machine.make({
  state: Todo,
  transitions: {
    Rename: Transition.make({
      state: Todo,
      input: Schema.Struct({ title: Schema.String }),
      when: ({ state }) => Bool.not(state.done),
      apply: ({ input, state }) => [Transition.set(state.title, input.title)],
    }),
  },
})
const Todos = Schema.Struct({ todos: Arr.keyed(Todo, each => each.id) })
const Renamed = Machine.each(Path.from(Todos).todos, Child).transitions.Rename
const todoKeys = (state: typeof Todos.Type) =>
  Array.from(state.todos, todo => ({ id: todo.id, title: 'x' }))

const Doc = Schema.Struct({
  phase: Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft: Schema.String }),
  ]),
  inner: Schema.NullOr(Schema.Struct({ n: Schema.Int })),
})
const Counter = Schema.Struct({
  count: Schema.Int,
  limit: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
  note: Schema.NullOr(Schema.String),
})
const Stock = Schema.Struct({
  tenant: Text.wellFormed,
  product: Schema.Int,
  qty: Schema.Int,
})
const Inventory = Arr.keyed(
  Stock,
  Key.by(each => [each.tenant, each.product]),
)
const Warehouse = Schema.Struct({ stock: Inventory })
const StockKey = Schema.Tuple([Text.wellFormed, Schema.Int])
const SetStockQty = Transition.make({
  state: Warehouse,
  input: Schema.Struct({ key: StockKey, qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.stock, input.key, () => ({ qty: input.qty })),
  ],
})
const RenameStock = Transition.make({
  state: Warehouse,
  input: Schema.Struct({ key: StockKey, nextProduct: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.stock, input.key, () => ({ product: input.nextProduct })),
  ],
})

const Empty = Schema.Struct({})

describe('a footprint agrees with the steps it describes', () => {
  const total: Tally = { steps: 0, taken: 0, exact: 0 }
  const add = (tally: Tally): void => {
    expect(tally.taken).toBeGreaterThan(0)
    total.steps += tally.steps
    total.taken += tally.taken
    total.exact += tally.exact
  }

  it.each([
    [
      'UpdateCounter',
      () => agreesOver(UpdateCounter, Counter, UpdateCounter.inputSchema.pipe(Option.getOrThrow)),
    ],
    ['Freeze', () => agreesOver(Freeze, Counter, Empty)],
    ['Bump', () => agreesOver(Bump, Counter, Schema.Struct({ by: Schema.Int }))],
    ['Reopen', () => agreesOver(Reopen, Doc, Empty)],
    ['BumpInner', () => agreesOver(BumpInner, Doc, Empty)],
    ['ReopenAndBump', () => agreesOver(ReopenAndBump, Doc, Empty)],
    [
      'SetQty',
      () =>
        agreesOver(
          SetQty,
          Cart,
          SetQty.inputSchema.pipe(Option.getOrThrow),
          state => keysOf(state).map(key => ({ ...key, qty: 3 })),
          keyable,
        ),
    ],
    ['Add', () => agreesOver(Add, Cart, ById, keysOf, keyable)],
    ['Remove', () => agreesOver(Remove, Cart, ById, keysOf, keyable)],
    ['Total', () => agreesOver(Total, Cart, Empty)],
    ['Restock', () => agreesOver(Restock, Cart, Schema.Struct({ low: Schema.Int }))],
    [
      'Toggle',
      () => agreesOver(Toggle, Board, ById, state => state.todos.map(todo => ({ id: todo.id }))),
    ],
    ['Mark', () => agreesOver(Mark, Board, Mark.inputSchema.pipe(Option.getOrThrow))],
    [
      'Machine.each',
      () =>
        agreesOver(Renamed, Todos, Renamed.inputSchema.pipe(Option.getOrThrow), todoKeys, keyable),
    ],
    [
      'SetStockQty (structured key)',
      () =>
        agreesOver(SetStockQty, Warehouse, SetStockQty.inputSchema.pipe(Option.getOrThrow), state =>
          Array.from(state.stock, row => ({ key: [row.tenant, row.product] as const, qty: 4 })),
        ),
    ],
    [
      'RenameStock (structured key part write)',
      () =>
        agreesOver(RenameStock, Warehouse, RenameStock.inputSchema.pipe(Option.getOrThrow), state =>
          Array.from(state.stock, row => ({
            key: [row.tenant, row.product] as const,
            nextProduct: row.product + 1000,
          })),
        ),
    ],
  ] as const)('%s', (_, check) => add(check()))

  it('holds two structured patches differing in one part apart and classes a key part write as membership', () => {
    const $w = Path.forSchema(Warehouse)
    const patchOne = Transition.make({
      state: Warehouse,
      input: Schema.Struct({ tenant: Text.wellFormed }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.stock,
          each => Bool.and(Eq.is(each.tenant, input.tenant), Eq.is(each.product, 1)),
          () => ({ qty: 5 }),
        ),
      ],
    })
    const readsFor = (product: number) =>
      Graph.readsOf(
        Arr.find(
          $w.stock,
          each => Bool.and(Eq.is(each.tenant, 'acme'), Eq.is(each.product, product)),
          each => each.qty,
        ),
        Warehouse,
      )
    const writes = Graph.ofState(Transition.footprint(patchOne)).writes
    expect(Graph.disjoint(writes, readsFor(2))).toBe(true)
    expect(Graph.disjoint(writes, readsFor(1))).toBe(false)
    const renameWrites = Transition.footprint(RenameStock).writes
    expect(renameWrites.must).toEqual([])
    expect(renameWrites.may).toHaveLength(2)
    expect(
      renameWrites.may.every(
        place =>
          place.length === 3 && typeof place[2] !== 'string' && Graph.Dynamic.$is('Key')(place[2]),
      ),
    ).toBe(true)
  })

  it('a key no row may hold reads every row, and no answer depends on what they hold', () => {
    const rows = (qty: number) =>
      Keyed.make(Lines, [
        { id: 'a', qty, stock: 5 },
        { id: 'b', qty: 1, stock: 5 },
      ])
    const nul = { id: 'a\u0000' }
    expect(Transition.step(Add, { lines: rows(1), open: true }, nul)).toEqual(
      Transition.step(Add, { lines: rows(9), open: true }, nul),
    )
    expect(Result.isFailure(Transition.step(Add, { lines: rows(1), open: true }, nul))).toBe(true)
  })

  it('took steps, and some footprints were exact', () => {
    expect(total.steps).toBeGreaterThan(1000)
    expect(total.taken).toBeGreaterThan(100)
    expect(total.exact).toBeGreaterThan(2)
  })
})
