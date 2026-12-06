import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { keepFold } from '../src/ops/folds.js'
import { evalNode } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'

// Rule 24: a keyed list and the array of its rows give every fold and every
// list write the same answer, the same refusal and the same reason; where the
// array's answer holds two rows of one key, the keyed list refuses it with
// `duplicate-key`. The terms are evaluated by the reference evaluator over an
// environment holding the list each way.
// `qty` is an integer, so a conjunct over it cannot refuse and pins the key beside it.
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int, on: Schema.Boolean })
type Line = typeof Line.Type
const Lines = Arr.keyed(Line, each => each.id)
const Input = Schema.Struct({
  id: Schema.NullOr(Schema.String),
  qty: Schema.Number,
  at: Schema.Number,
})
const $ = Path.forSchema(Schema.Struct({ lines: Lines, input: Input }))

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const ids = ['a', 'b', 'c', 'd', 'e', 'f']
const pick = <A>(draw: (below: number) => number, from: ReadonlyArray<A>): A =>
  from[draw(from.length)]!

/** Rows with unique keys in a shuffled order, and an input whose key a row holds, none holds, or none may hold. */
const draws = (seed: number) => {
  const draw = prng(seed)
  const rows: Array<Line> = []
  for (const id of ids) {
    if (draw(3) === 0) continue
    rows.push({ id, qty: pick(draw, [-1, 0, 1, 2, 5, 9]), on: draw(2) === 0 })
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = draw(i + 1)
    ;[rows[i], rows[j]] = [rows[j]!, rows[i]!]
  }
  const input = {
    id: pick(draw, [...ids, 'z', null, 'bad\u0000', '\uD800']),
    qty: pick(draw, [0, 1, 3, Number.NaN]),
    at: pick(draw, [0, 1, 2, 5, -1]),
  }
  return { rows, input }
}

/** What a reader compares of an answer: a keyed list as the array of its rows; a refusal as its reason. */
const seen = (value: unknown): unknown =>
  Node.isRefusal(value)
    ? { refused: value.reason }
    : Keyed.isKeyed(value)
      ? Keyed.toArray(value)
      : value

/** The refusal a keyed list gives a list of rows the array holds: of a key no row may hold (as `eq.is` refuses it), then of two rows of one key. */
const refusedRows = (value: unknown): unknown => {
  if (!Array.isArray(value)) return undefined
  const keys: Array<unknown> = value.map(row => row.id)
  if (keys.some(key => typeof key === 'string' && key.includes('\u0000')))
    return { refused: 'unportable' }
  return new Set(keys.map(key => (typeof key === 'string' ? Node.wellFormed(key) : key))).size !==
    keys.length
    ? { refused: 'duplicate-key' }
    : undefined
}

const agree = (
  node: Node.Node,
  env: (held: { input: typeof Input.Type; lines: unknown }) => unknown,
  seeds: ReadonlyArray<number>,
) => {
  for (const seed of seeds) {
    const { rows, input } = draws(seed)
    const held = Keyed.make(Lines, rows)
    const plain = evalNode(node, env({ input, lines: rows }))
    const keyed = evalNode(node, env({ input, lines: held }))
    expect(seen(keyed), `seed ${seed}`).toEqual(refusedRows(plain) ?? seen(plain))
    // A list the array leaves as it was, the keyed list leaves as it was too; one it changes stays keyed.
    if (plain === rows) expect(keyed, `seed ${seed}`).toBe(held)
    else if (Array.isArray(plain) && refusedRows(plain) === undefined)
      expect(Keyed.isKeyed(keyed), `seed ${seed}`).toBe(true)
  }
}

const pinned = (row: Path.PathAccessor<unknown, Line>) => Eq.is(row.id, $.input.id)

const folds = {
  'any, pinned': Arr.any($.lines, pinned),
  'any, pinned in a conjunction, either side': Arr.any($.lines, row =>
    Bool.and(Ord.lt(row.qty, 5), Eq.is($.input.id, row.id)),
  ),
  // `false and x` is refused where `x` is: a conjunct that may refuse is read on every row.
  'any, pinned beside a conjunct that may refuse': Arr.any($.lines, row =>
    Bool.and(Eq.is(row.id, $.input.id), Ord.lt(Num.add(row.qty, $.input.qty), 5)),
  ),
  'any, not pinned': Arr.any($.lines, row => row.on),
  'every, pinned': Arr.every($.lines, pinned),
  'every, pinned in a conjunction': Arr.every($.lines, row =>
    Bool.and(Eq.is(row.id, $.input.id), Ord.gte(row.qty, 0)),
  ),
  'count, pinned': Arr.count($.lines, pinned),
  'count, not pinned': Arr.count($.lines, row => Ord.gt(row.qty, $.input.qty)),
  'sum, pinned': Arr.sum($.lines, row => row.qty, pinned),
  'min, pinned': Arr.min($.lines, row => Num.add(row.qty, $.input.qty), pinned),
  'max, not pinned': Arr.max($.lines, row => row.qty),
  'find, pinned': Arr.find($.lines, pinned),
  'find, pinned, a value': Arr.find($.lines, pinned, row => row.qty),
  'keep, pinned': Arr.keep($.lines, pinned),
  'keep, the rest': Arr.keep($.lines, row => Bool.not(Eq.is(row.id, $.input.id))),
  'keep, the rest and the pinned row unless it is on': Arr.keep($.lines, row =>
    Bool.not(Bool.and(Eq.is(row.id, $.input.id), row.on)),
  ),
  'keep, not pinned': Arr.keep($.lines, row => row.on),
  byKey: Arr.byKey($.lines, $.input.id),
  'count of the list': Arr.count($.lines),
  isEmpty: Arr.isEmpty($.lines),
  at: Arr.at($.lines, $.input.at),
  with: Arr.with($.lines, $.input.at, { id: 'b', qty: 1, on: true }),
}

const State = Schema.Struct({ lines: Lines })
const WriteInput = Schema.Struct({
  id: Schema.String,
  qty: Schema.Number,
  at: Schema.Number,
  row: Line,
})
/** The value node of a transition's one write. */
const written = (transition: {
  readonly writes: ReadonlyArray<{ readonly value: { readonly node: Node.Node } }>
}) => transition.writes[0]!.value.node

const writes = {
  patch: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, input.qty) })),
      ],
    }),
  ),
  'patch of a key': written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.patch(state.lines, 'a', () => ({ id: input.id }))],
    }),
  ),
  patchWhere: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.lines,
          row => Ord.gt(row.qty, input.qty),
          row => ({ on: Bool.not(row.on) }),
        ),
      ],
    }),
  ),
  'patchWhere of a key': written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.lines,
          row => row.on,
          () => ({ id: input.id }),
        ),
      ],
    }),
  ),
  remove: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
    }),
  ),
  removeWhere: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state }) => [Transition.removeWhere(state.lines, row => row.on)],
    }),
  ),
  insert: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.insert(state.lines, { id: input.id, qty: input.qty, on: true }),
      ],
    }),
  ),
  append: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [
        Transition.append(state.lines, { id: input.id, qty: input.qty, on: false }),
      ],
    }),
  ),
  move: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.move(state.lines, input.id, input.at)],
    }),
  ),
  setAt: written(
    Transition.make({
      state: State,
      input: WriteInput,
      apply: ({ state, input }) => [Transition.setAt(state.lines, input.at, input.row)],
    }),
  ),
}

describe('a keyed list agrees with the array of its rows', () => {
  const seeds = Array.from({ length: 80 }, (_, i) => i + 1)

  it.each(Object.entries(folds))('%s', (_, expr) =>
    agree(expr.node, ({ input, lines }) => ({ input, lines }), seeds),
  )

  it.each(Object.entries(writes))('the write %s', (_, node) =>
    agree(
      node,
      ({ input, lines }) => ({
        state: { lines },
        input: {
          ...input,
          id: input.id ?? 'z',
          row: { id: input.id ?? 'b', qty: input.qty, on: true },
        },
        supplied: {},
      }),
      seeds,
    ),
  )

  it('non-boolean cannotRefuse conjunct in bool.and refuses ill-typed identically on array and scalar Keyed', () => {
    const binder = Node.binder()
    const each = Path.accessor<unknown, Line>([], Option.some(Line.ast), {
      binder,
      open: () => true,
      name: 'agree',
    })
    const fold = Node.Rows({
      fold: keepFold,
      over: Node.RowsOver.List({ list: $.lines.node }),
      where: Option.some(
        Node.Call({
          op: Bool.andOp,
          args: [Node.Call({ op: Eq.isOp, args: [each.id.node, $.input.id.node] }), each.qty.node],
        }),
      ),
      value: Option.none(),
      set: [],
      binder,
    })
    agree(fold, ({ input, lines }) => ({ input, lines }), seeds)
  })

  it('draws keys a row holds, none holds, null, and one no row may hold', () => {
    const kinds = new Set(
      seeds.map(seed => {
        const { rows, input } = draws(seed)
        if (input.id === null) return 'null'
        if (input.id.includes('\u0000')) return 'nul'
        return rows.some(row => row.id === input.id) ? 'held' : 'absent'
      }),
    )
    expect([...kinds].sort()).toEqual(['absent', 'held', 'nul', 'null'])
  })
})

describe('a structured keyed list agrees with the array and the lowered step', () => {
  const Stock = Schema.Struct({
    tenant: Text.wellFormed,
    product: Schema.Int,
    qty: Schema.Int,
    on: Schema.Boolean,
  })
  type Stock = typeof Stock.Type
  const TupleRows = Arr.keyed(
    Stock,
    Key.by(each => [each.tenant, each.product]),
  )
  const StructRows = Arr.keyed(
    Stock,
    Key.by(each => ({ tenant: each.tenant, sku: each.product })),
  )
  const TupleKey = Schema.Tuple([Text.wellFormed, Schema.Int])
  const StructKey = Schema.Struct({ tenant: Text.wellFormed, sku: Schema.Int })
  const TupleState = Schema.Struct({ rows: TupleRows })
  const TupleInput = Schema.Struct({
    key: TupleKey,
    row: Stock,
    at: Schema.Int,
  })
  const $t = Path.forSchema(Schema.Struct({ rows: TupleRows, input: TupleInput }))
  const $s = Path.forSchema(Schema.Struct({ rows: StructRows, key: StructKey }))

  const tenants = ['a,b', 'a/b', '']
  const products = [0, 1, 2]
  const drawStructured = (seed: number) => {
    const draw = prng(seed + 1000)
    const rows: Array<Stock> = []
    for (const tenant of tenants) {
      for (const product of products) {
        if (draw(3) !== 0) continue
        rows.push({ tenant, product, qty: pick(draw, [0, 1, 4, 9]), on: draw(2) === 0 })
      }
    }
    for (let i = rows.length - 1; i > 0; i--) {
      const j = draw(i + 1)
      ;[rows[i], rows[j]] = [rows[j]!, rows[i]!]
    }
    const tenant = pick(draw, [...tenants, 'missing', 'bad\u0000', '\uD800'])
    const product = pick(draw, [...products, 9])
    const nextProduct = pick(draw, [...products, 9])
    return {
      rows,
      input: {
        key: [tenant, product] as const,
        row: { tenant, product: nextProduct, qty: pick(draw, [0, 2, 7]), on: draw(2) === 0 },
        at: pick(draw, [0, 1, 2, 5, -1]),
      },
    }
  }

  const structuredSeeds = Array.from({ length: 40 }, (_, i) => i + 1)

  const tupleFolds = {
    'any, pinned by conjunction': Arr.any($t.rows, row =>
      Bool.and(Eq.is(row.product, $t.input.key[1]), Eq.is(row.tenant, $t.input.key[0])),
    ),
    'every, pinned beside extra test': Arr.every($t.rows, row =>
      Bool.and(
        Bool.and(Eq.is(row.tenant, $t.input.key[0]), Eq.is(row.product, $t.input.key[1])),
        row.on,
      ),
    ),
    'count, pinned': Arr.count($t.rows, row =>
      Bool.and(Eq.is(row.tenant, $t.input.key[0]), Eq.is(row.product, $t.input.key[1])),
    ),
    'sum, pinned': Arr.sum(
      $t.rows,
      row => row.qty,
      row => Bool.and(Eq.is(row.tenant, $t.input.key[0]), Eq.is(row.product, $t.input.key[1])),
    ),
    'find, byKey': Arr.byKey($t.rows, $t.input.key),
    'keep, negated pin': Arr.keep($t.rows, row =>
      Bool.not(Bool.and(Eq.is(row.tenant, $t.input.key[0]), Eq.is(row.product, $t.input.key[1]))),
    ),
    'count, partial key region': Arr.count($t.rows, row => Eq.is(row.tenant, $t.input.key[0])),
  }

  it.each(Object.entries(tupleFolds))('tuple fold %s agrees with array', (_, expr) => {
    for (const seed of structuredSeeds) {
      const { rows, input } = drawStructured(seed)
      const held = Keyed.make(TupleRows, rows)
      expect(seen(evalNode(expr.node, { rows: held, input })), `seed ${seed}`).toEqual(
        seen(evalNode(expr.node, { rows, input })),
      )
    }
  })

  it('non-boolean cannotRefuse conjunct in bool.and refuses ill-typed identically on array and tuple Keyed', () => {
    const binder = Node.binder()
    const each = Path.accessor<unknown, Stock>([], Option.some(Stock.ast), {
      binder,
      open: () => true,
      name: 'agree',
    })
    const fold = Node.Rows({
      fold: keepFold,
      over: Node.RowsOver.List({ list: $t.rows.node }),
      where: Option.some(
        Node.Call({
          op: Bool.andOp,
          args: [
            Node.Call({
              op: Bool.andOp,
              args: [
                Node.Call({ op: Eq.isOp, args: [each.tenant.node, $t.input.key[0].node] }),
                Node.Call({ op: Eq.isOp, args: [each.product.node, $t.input.key[1].node] }),
              ],
            }),
            each.qty.node,
          ],
        }),
      ),
      value: Option.none(),
      set: [],
      binder,
    })
    for (const seed of structuredSeeds) {
      const { rows, input } = drawStructured(seed)
      const held = Keyed.make(TupleRows, rows)
      expect(seen(evalNode(fold, { rows: held, input })), `seed ${seed}`).toEqual(
        seen(evalNode(fold, { rows, input })),
      )
    }
  })

  it('struct key folds agree with array', () => {
    const byStruct = Arr.byKey($s.rows, $s.key)
    const countStruct = Arr.count($s.rows, row =>
      Bool.and(Eq.is(row.product, $s.key.sku), Eq.is(row.tenant, $s.key.tenant)),
    )
    for (const seed of structuredSeeds) {
      const { rows, input } = drawStructured(seed)
      const held = Keyed.make(StructRows, rows)
      const key = { tenant: input.key[0], sku: input.key[1] }
      for (const expr of [byStruct, countStruct]) {
        expect(seen(evalNode(expr.node, { rows: held, key })), `seed ${seed}`).toEqual(
          seen(evalNode(expr.node, { rows, key })),
        )
      }
    }
  })

  const structuredTransitions = {
    patch: Transition.make({
      state: TupleState,
      input: TupleInput,
      apply: ({ state, input }) => [
        Transition.patch(state.rows, input.key, () => ({
          product: input.row.product,
          qty: input.row.qty,
        })),
      ],
    }),
    append: Transition.make({
      state: TupleState,
      input: TupleInput,
      apply: ({ state, input }) => [Transition.append(state.rows, input.row)],
    }),
    insert: Transition.make({
      state: TupleState,
      input: TupleInput,
      apply: ({ state, input }) => [Transition.insert(state.rows, input.row)],
    }),
    remove: Transition.make({
      state: TupleState,
      input: TupleInput,
      apply: ({ state, input }) => [Transition.remove(state.rows, input.key)],
    }),
    move: Transition.make({
      state: TupleState,
      input: TupleInput,
      apply: ({ state, input }) => [Transition.move(state.rows, input.key, input.at)],
    }),
    setAt: Transition.make({
      state: TupleState,
      input: TupleInput,
      apply: ({ state, input }) => [Transition.setAt(state.rows, input.at, input.row)],
    }),
  }

  it.each(Object.entries(structuredTransitions))(
    'write %s agrees across array, Keyed and lowered step',
    async (_, definition) => {
      const compiled = Compile.transition(definition)
      const folder = mkdtempSync(join(import.meta.dirname, '.keyed-agree-'))
      const file = join(folder, 'step.mjs')
      writeFileSync(file, Compile.source(compiled))
      try {
        const { default: lowered }: { readonly default: typeof compiled } = await import(
          pathToFileURL(file).href
        )
        for (const seed of structuredSeeds) {
          const { rows, input } = drawStructured(seed)
          const before = { rows: Keyed.make(TupleRows, rows) }
          const stepped = Transition.step(definition, before, input)
          const printed = lowered(before, input)
          // Exercise the same write against unheld rows. The step holds its result
          // by the declared key, so it must also refuse a duplicate produced by the array.
          const arrayState = { rows } as unknown as typeof before
          const arrayStep = Transition.step(definition, arrayState, input)
          if (Result.isSuccess(stepped)) {
            expect(printed.ok, `seed ${seed}`).toBe(true)
            expect(Result.map(arrayStep, result => Keyed.toArray(result.state.rows))).toEqual(
              Result.succeed(Keyed.toArray(stepped.success.state.rows)),
            )
            if (printed.ok) {
              expect(printed.state.rows.toArray(), `seed ${seed}`).toEqual(
                Keyed.toArray(stepped.success.state.rows),
              )
            }
            const plain = evalNode(definition.writes[0]!.value.node, { state: { rows }, input })
            expect(Keyed.toArray(stepped.success.state.rows), `seed ${seed}`).toEqual(plain)
          } else {
            const why = stepped.failure.why
            expect(Result.isFailure(arrayStep) && arrayStep.failure.why).toMatchObject({
              _tag: why._tag,
              ...(Transition.Why.$is('Evaluation')(why)
                ? { refusal: { reason: why.refusal.reason } }
                : {}),
            })
            expect(printed, `seed ${seed}`).toMatchObject({
              ok: false,
              why: {
                _tag: why._tag,
                ...(Transition.Why.$is('Evaluation')(why)
                  ? { refusal: { reason: why.refusal.reason } }
                  : {}),
              },
            })
          }
          expect(Keyed.toArray(before.rows), `seed ${seed}`).toEqual(rows)
        }
      } finally {
        unlinkSync(file)
        rmdirSync(folder)
      }
    },
  )
})
