/** Kinds of value a place holds, and the ways a path may read one, for tests that hold two readings of it together. */
import { Arr, Bool, Eq, Expr, Node, Opt, Path, Sets } from '@doeixd/metakit'
import { Option, Schema } from 'effect'
import { inspect } from 'node:util'
import { HELD_READS } from '../../src/readPlan.js'
import * as Keyed from '../../src/keyedList.js'

export const some = Option.some
export const none = Option.none()
const { Int, String: Text, Struct, NullOr } = Schema
export const MaybeInt = Schema.Option(Int)
const Held = Struct({ v: MaybeInt })
export const Rows = Arr.keyed(Struct({ id: Text, v: MaybeInt }), row => row.id)
export const rows = Keyed.make(Rows, [
  { id: 'a', v: some(1) },
  { id: 'b', v: none },
])

export interface Kind {
  readonly field: Schema.Codec<any, any>
  readonly values: ReadonlyArray<unknown>
  /** Places inside the value, read beside the value whole. */
  readonly inside?: ReadonlyArray<ReadonlyArray<string>>
  /** More to ask of a typed read of it. */
  readonly asks?: Readonly<
    Record<string, (read: Expr.Expr<any, ReadonlyArray<any>>) => Expr.Expr<any, any>>
  >
}
export const kinds: Readonly<Record<string, Kind>> = {
  'an Option': { field: MaybeInt, values: [none, some(1)] },
  'null or an Option': { field: NullOr(MaybeInt), values: [null, none, some(1)] },
  'undefined or null': {
    field: Schema.UndefinedOr(NullOr(Int)),
    values: [undefined, null, 1],
  },
  'a list of numbers': { field: Schema.Array(Int), values: [[], [1]] },
  'a list of Options': {
    field: Schema.Array(MaybeInt),
    values: [[], [some(1)], [none, some(2)]],
    asks: {
      empty: read => Arr.count(read, (each: any) => Opt.isNone(each)),
      total: read => Arr.sum(read, (each: any) => Opt.getOrElse(each, 5)),
    },
  },
  'a list of records': {
    field: Schema.Array(Held),
    values: [[], [{ v: none }, { v: some(3) }]],
    asks: { empty: read => Arr.any(read, (each: any) => Opt.isNone(each.v)) },
  },
  'a keyed list': {
    field: Rows,
    values: [rows],
    asks: {
      empty: read => Arr.count(read, (row: any) => Opt.isNone(row.v)),
      found: read =>
        Arr.any(read, (row: any) => Bool.and(Eq.is(row.id, 'b'), Opt.isNone(row.v)) as any),
    },
  },
  'a set of numbers': {
    field: Sets.of(Int),
    values: [new Set([2, 1])],
    asks: { count: read => Arr.count(read) },
  },
  'a set of text': { field: Sets.of(Text), values: [new Set(['a'])] },
  'a record': { field: Held, values: [{ v: none }, { v: some(1) }], inside: [['v']] },
  'a record with a field that may be left out': {
    field: Struct({ a: Int, c: Schema.optionalKey(Int) }),
    values: [{ a: 1 }, { a: 1, c: 2 }],
    inside: [['a'], ['c']],
  },
  'a record in a record': {
    field: Struct({ r: Struct({ v: MaybeInt, l: Schema.Array(MaybeInt) }) }),
    values: [{ r: { v: some(1), l: [some(1)] } }, { r: { v: none, l: [] } }],
    inside: [['r'], ['r', 'v'], ['r', 'l']],
  },
  'any value': { field: Schema.Unknown, values: [null, 1, { a: some(1) }] },
  'a tuple': {
    field: Schema.Tuple([MaybeInt, Int]),
    values: [
      [some(1), 1],
      [none, 2],
    ],
    inside: [['0'], ['1']],
  },
  'an Option of a record': {
    field: Schema.Option(Struct({ v: Int })),
    values: [none, some({ v: 1 })],
    inside: [['v']],
  },
  'an Option of a record that holds one': {
    field: Schema.Option(Held),
    values: [none, some({ v: some(1) })],
    inside: [['v']],
  },
  text: { field: Text, values: ['a', '', '\uD800'] },
  'a number': { field: Int, values: [0, -0, 1] },
}

export interface Read {
  readonly name: string
  /** The read of `inside` under `root` (`b` when it is left out), a place of `field`. */
  readonly at: (
    field: Schema.Top,
    inside: ReadonlyArray<string>,
    root?: string,
  ) => Expr.Expr<any, any>
}
const down = (from: any, segments: ReadonlyArray<string>): any =>
  segments.reduce((at, segment) => at[segment], from)
export const typed: Read = {
  name: 'typed',
  at: (field, inside, root = 'b') => down(Path.from(Struct({ [root]: field })), [root, ...inside]),
}
export const reads: ReadonlyArray<Read> = [
  typed,
  { name: 'with no Schema', at: (_, inside, root = 'b') => down(Path.of(), [root, ...inside]) },
  ...HELD_READS.flatMap(position =>
    (['declared', 'logical'] as const).map((terminal): Read => ({
      name: `${position}, ${terminal}`,
      at: (_, inside, root = 'b') => {
        const segments = [root, ...inside]
        const positions = [...segments.map((): Node.HeldRead => 'storage'), position]
        const forms = { positions, terminal }
        return Expr.fromNode(Node.Path({ segments, ast: Option.none(), forms }))
      },
    })),
  ),
]

/** What `ask` gives, as text two answers are compared by. */
export const answer = (ask: () => unknown): string => {
  try {
    const given = ask()
    return Keyed.isKeyed(given) ? answer(() => Keyed.toArray(given)) : inspect(given, { depth: 9 })
  } catch {
    return 'refused'
  }
}
