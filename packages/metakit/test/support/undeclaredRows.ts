import { Option, Schema } from 'effect'
import { Arr, Eq, type Expr, Opt, Path, Sets } from '@doeixd/metakit'

const { Array: List, Int, Option: Optional, Struct, Tuple } = Schema
const members = Struct({ rows: Sets.of(Schema.Unknown) })
const wrapped = Struct({ rows: Sets.of(Optional(Schema.Unknown)) })
const scalar = Struct({ rows: List(Int) })
const record = Struct({ rows: List(Struct({ x: Int })) })
const declared = Struct({ rows: List(Optional(Int)) })
const open = Struct({ rows: List(Optional(Schema.Unknown)) })
const alternatives = Struct({
  rows: List(Schema.Union([Optional(Struct({ n: Optional(Int) })), Struct({ n: Schema.Unknown })])),
})
const tuple = Struct({ rows: Tuple([Int, Int]) })
const mixed = Struct({ rows: Tuple([Int, Optional(Int)]), index: Int })
const reversed = Struct({ rows: Tuple([Optional(Int), Int]), index: Int })
const tail = Struct({ rows: Schema.TupleWithRest(Tuple([]), [Int, Optional(Int)]), index: Int })
const free = Path.of<typeof scalar.Type>()

export const undeclared = Symbol('undeclared Option')

/** Both positions hold the very same Option. Only the position's Schema tells a reader what it means. */
export const rowReads = [Option.some(7), Option.none<number>()].flatMap(held => {
  const opened = Option.getOrNull(held)
  const example = (
    label: string,
    schema: Schema.Top,
    env: { readonly rows: ReadonlyArray<unknown> | ReadonlySet<unknown>; readonly index?: number },
    term: Expr.Expr<never, unknown>,
    expected:
      | typeof undeclared
      | number
      | boolean
      | null
      | Option.Option<number>
      | { readonly n: Option.Option<number> | number | null },
  ) => ({ label: `${label} with ${held._tag}`, schema, env, node: Path.nodeOf(term), expected })
  const one = { rows: [held] }
  const set = { rows: new Set([held]) }
  const xs = Path.forSchema(members).rows
  const ys = Path.forSchema(wrapped).rows
  const { rows } = Path.forSchema(scalar)
  const options = Path.forSchema(declared).rows
  const records = Path.forSchema(record).rows
  const unknowns = Path.forSchema(open).rows
  const present = Arr.any(unknowns, row => Opt.isSome(row))
  const find = Arr.find(unknowns, () => true)
  const nested = { rows: [Option.some(held)] }
  const absent = { rows: [Option.map(held, () => null)] }
  const choose = Arr.find(Path.forSchema(alternatives).rows, () => true)
  const member = { n: held }
  const first = Arr.find(Path.forSchema(tuple).rows, () => true)
  const rest = Path.forSchema(tail)
  const second = Arr.at(rest.rows, rest.index)
  const matching = Arr.find(rows, row => Eq.is(row, 99))
  return [
    example('set at', members, set, Arr.at(xs, 0), undeclared),
    example(
      'set find',
      members,
      set,
      Arr.find(xs, () => true),
      undeclared,
    ),
    example(
      'set predicate',
      members,
      set,
      Arr.any(xs, x => Opt.isSome(x)),
      undeclared,
    ),
    example(
      'set ignored member',
      members,
      set,
      Arr.any(xs, () => true),
      true,
    ),
    example(
      'set declared outer Option',
      wrapped,
      { rows: new Set([Option.some(held)]) },
      Arr.find(ys, () => true),
      held,
    ),
    example('scalar at', scalar, one, Arr.at(rows, 0), undeclared),
    example('tuple find', tuple, { rows: [held, 3] }, first, undeclared),
    example('tuple find ignores unselected', tuple, { rows: [3, held] }, first, 3),
    example('tail at', tail, { rows: [0, held], index: 1 }, second, opened),
    example('rest at', tail, { rows: [0, held, Option.some(3)], index: 1 }, second, undeclared),
    example('find before match', scalar, { rows: [held, 99] }, matching, undeclared),
    example(
      'scalar find',
      scalar,
      one,
      Arr.find(rows, () => true),
      undeclared,
    ),
    example(
      'record find',
      record,
      { rows: [Option.map(held, x => ({ x }))] },
      Arr.find(records, () => true),
      undeclared,
    ),
    example('declared at', declared, one, Arr.at(options, 0), opened),
    example(
      'record presence',
      record,
      { rows: [{ x: held }] },
      Arr.any(records, row => Opt.isSome(row)),
      true,
    ),
    example('open value found', open, nested, find, held),
    example('open value present', open, nested, present, true),
    example('open absence found', open, absent, find, null),
    example('open absence present', open, absent, present, false),
    example('unwrapped alternative', alternatives, { rows: [member] }, choose, member),
    example('wrapped alternative', alternatives, { rows: [Option.some(member)] }, choose, {
      n: opened,
    }),
    example(
      'declared find',
      declared,
      one,
      Arr.find(options, () => true),
      opened,
    ),
    example('free at', scalar, one, Arr.at(free.rows, 0), opened),
    example(
      'free find',
      scalar,
      one,
      Arr.find(free.rows, () => true),
      opened,
    ),
    example('unselected', scalar, { rows: [held, 3] }, Arr.at(rows, 1), 3),
    example('count', scalar, one, Arr.count(rows), 1),
    example(
      'no match',
      scalar,
      one,
      Arr.find(rows, () => false),
      null,
    ),
    ...[mixed, reversed].flatMap((schema, plain) => {
      const pair = Path.forSchema(schema)
      const label = `tuple with scalar at ${plain}`
      const any = Arr.any(pair.rows, row => Eq.is(row, 99))
      const both = { rows: [held, held], index: 0 }
      const match = Option.some(99)
      return [
        ...[0, 1].map(index =>
          example(
            `${label}, read ${index}`,
            schema,
            { rows: [held, held], index },
            Arr.at(pair.rows, pair.index),
            index === plain ? undeclared : opened,
          ),
        ),
        example(`${label}, any`, schema, both, any, undeclared),
        example(
          `${label}, any past a refusal`,
          schema,
          { rows: plain === 0 ? [held, match] : [match, held], index: 0 },
          any,
          true,
        ),
        example(
          `${label}, declared any`,
          schema,
          { rows: plain === 0 ? [0, held] : [held, 0], index: 0 },
          any,
          false,
        ),
      ]
    }),
  ]
})
