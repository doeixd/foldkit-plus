/**
 * Type tests for `For`: zero-annotation inference over constant tables,
 * fixed `Schema.Tuple` paths, `For.range`, and `For.fields`, plus negative
 * checks refusing `Schema.Array`, `Schema.TupleWithRest`, non-literal ranges,
 * and non-struct `For.fields`.
 */
import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as For from '../src/ops/for.js'
import * as Num from '../src/ops/num.js'
import * as Str from '../src/ops/str.js'
import * as Expr from '../src/expr.js'
import * as Path from '../src/path.js'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Board = Schema.Tuple([Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell, Cell])
const Game = Schema.Struct({
  board: Board,
  mover: Schema.Literals(['X', 'O']),
})

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const

describe('For type inference', () => {
  it('infers nested tic-tac-toe win rule with zero annotations and zero casts', () => {
    const state = Path.from(Game)
    const won = For.any(LINES, ({ each: line }) =>
      For.every(line, ({ each: i }) => Eq.is(Arr.at(state.board, i), state.mover)),
    )
    expectTypeOf(won).toEqualTypeOf<Expr.Expr<Schema.Schema.Type<typeof Game>, boolean>>()
  })

  it('infers per-position narrowing over a mixed-type Schema.Tuple', () => {
    const Mixed = Schema.Struct({
      pair: Schema.Tuple([Schema.String, Schema.Int, Schema.Boolean]),
    })
    const state = Path.from(Mixed)
    const ok = For.every(state.pair, ({ each, index }) =>
      index === 0 ? Eq.is(each, 'ok') : index === 1 ? Num.gte(each, 0) : Eq.is(each, true),
    )
    expectTypeOf(ok).toEqualTypeOf<Expr.Expr<Schema.Schema.Type<typeof Mixed>, boolean>>()
  })

  it('infers For.range literal indices for tuple indexing and arithmetic', () => {
    const state = Path.from(Game)
    const allX = For.every(For.range(0, 8), ({ each: i }) => Eq.is(Arr.at(state.board, i), 'X'))
    expectTypeOf(allX).toEqualTypeOf<Expr.Expr<Schema.Schema.Type<typeof Game>, boolean>>()

    const total = For.sum(For.range(1, 4), ({ each }) => each)
    expectTypeOf(total).toEqualTypeOf<Expr.Expr<unknown, number>>()
  })

  it('infers For.fields with name narrowing and uniform struct aggregation', () => {
    const Point = Schema.Struct({ x: Schema.Int, y: Schema.Int, z: Schema.Int })
    const point = Path.from(Point)
    const sum = For.sum(For.fields(point), ({ each }) => each)
    expectTypeOf(sum).toEqualTypeOf<Expr.Expr<Schema.Schema.Type<typeof Point>, number>>()

    const User = Schema.Struct({ name: Schema.String, age: Schema.Int })
    const user = Path.from(User)
    const valid = For.every(For.fields(user), ({ name, each }) =>
      name === 'age' ? Num.gte(each, 0) : Num.gt(Str.len(each), 0),
    )
    expectTypeOf(valid).toEqualTypeOf<Expr.Expr<Schema.Schema.Type<typeof User>, boolean>>()
  })

  it('infers count and first return types', () => {
    const state = Path.from(Game)
    const xCount = For.count(state.board, ({ each }) => Eq.is(each, 'X'))
    expectTypeOf(xCount).toEqualTypeOf<Expr.Expr<Schema.Schema.Type<typeof Game>, number>>()

    const firstWin = For.first(LINES, ({ each: line, index }) =>
      Expr.when(
        For.every(line, ({ each: i }) => Eq.is(Arr.at(state.board, i), state.mover)),
        { then: index, else: null },
      ),
    )
    expectTypeOf(firstWin).toEqualTypeOf<
      Expr.Expr<Schema.Schema.Type<typeof Game>, 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | null>
    >()
  })

  it('types For.tuple as a tuple of the body results as long as the source', () => {
    const state = Path.from(Game)
    const taken = For.tuple(state.board, ({ each }) => Bool.not(Eq.is(each, 'empty')))
    expectTypeOf(taken).toEqualTypeOf<
      Expr.Expr<
        Schema.Schema.Type<typeof Game>,
        readonly [boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean]
      >
    >()
    const mixed = For.tuple(For.range(0, 1), ({ index }) => (index === 0 ? 'a' : 1))
    expectTypeOf(mixed).toEqualTypeOf<Expr.Expr<unknown, readonly ['a' | 1, 'a' | 1]>>()
    const Point = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    const named = For.tuple(For.fields(Path.from(Point)), ({ each }) => each)
    expectTypeOf(named).toEqualTypeOf<Expr.Expr<typeof Point.Type, ReadonlyArray<number>>>()
  })

  it('types For.fold by the operation result, and refuses an operation without the claims', () => {
    const join = Operation.derived({
      id: 'test.join',
      definition: Fn.make({ a: Schema.String, b: Schema.String }, ({ a, b }) =>
        Str.concat(a, b),
      ).returns(Schema.String),
      args: p => [p.a, p.b],
      claims: { associative: true, identity: { value: '', side: 'both' } },
    })
    const word = For.fold(For.table('letters', ['a', 'b'] as const), join, ({ each }) => each)
    expectTypeOf(word).toEqualTypeOf<Expr.Expr<unknown, string>>()

    const unclaimed = Operation.derived({
      id: 'test.unclaimed',
      definition: Fn.make({ a: Schema.String, b: Schema.String }, ({ a, b }) =>
        Str.concat(a, b),
      ).returns(Schema.String),
      args: p => [p.a, p.b],
    })
    // @ts-expect-error For.fold needs an operation claiming associativity and a two-sided identity
    For.fold(['a'] as const, unclaimed, ({ each }) => each)

    // @ts-expect-error the body must give the operation's result type
    For.fold(['a'] as const, join, () => 1)
  })

  it('rejects Schema.Array, Schema.TupleWithRest, non-literal range, and non-struct fields', () => {
    const Dynamic = Schema.Struct({
      items: Schema.Array(Schema.Int),
      withRest: Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [Schema.Int]),
      limit: Schema.Int,
    })
    const state = Path.from(Dynamic)

    // @ts-expect-error Schema.Array cannot be iterated at compile time with For
    For.every(state.items, ({ each }) => Num.gt(each, 0))

    // @ts-expect-error Schema.TupleWithRest has a dynamic rest and cannot be iterated with For
    For.any(state.withRest, ({ each }) => Num.gt(each, 0))

    const runtimeEnd: number = 5
    // @ts-expect-error For.range requires literal integer bounds
    For.range(0, runtimeEnd)

    // @ts-expect-error For.range rejects runtime Expr bounds
    For.range(0, state.limit)

    // @ts-expect-error For.fields requires a struct path, not a scalar
    For.fields(state.limit)

    const recPath = Path.from(Schema.Record(Schema.String, Schema.Int))
    // @ts-expect-error For.fields rejects Schema.Record with index signature
    For.fields(recPath)

    const FlagState = Schema.Struct({ flag: Schema.Boolean })
    const flagState = Path.from(FlagState)
    const mixed = For.every([0, 1] as const, ({ each }) => (each === 0 ? flagState.flag : true))
    expectTypeOf(mixed).toEqualTypeOf<Expr.Expr<{ readonly flag: boolean }, boolean>>()
  })
})
