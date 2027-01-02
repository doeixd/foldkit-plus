// A factory generic in a Schema computes on its parameter as far as the parameter's
// constraint allows (row 236): operators infer each operand's environment and value,
// `Read` and the accessor's fields distribute, so a constraint is what TypeScript reads.
import { Option, Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr as Exprs,
  Num,
  Opt,
  Ord,
  Path,
  Sets,
  Str,
  Transition,
} from '../src/index.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import type { ExprInput } from '../src/ops/core.js'
import type { Expr } from '../src/path.js'

const larger = Operation.define({
  id: 'factory.larger',
  over: <S extends Schema.Codec<number>>(of: S) => ({ args: [of, of], returns: of }),
})

// `A extends number` is ordered, added into a number place, and a new `A` comes from an
// operation instantiated at the factory's Schema.
export const counter = <A extends number>(payload: Schema.Codec<A>) =>
  Transition.make({
    state: Schema.Struct({ value: payload, count: Schema.Number }),
    input: Schema.Struct({ value: payload }),
    when: ({ state, input }) => Ord.gte(input.value, state.value),
    apply: ({ state, input }) => [
      Transition.set(state.count, Num.add(state.value, 1)),
      Transition.set(state.value, larger(payload)(input.value, state.value)),
    ],
  })

// A computed number is not an `A`.
export const badWrite = <A extends number>(payload: Schema.Codec<A>) =>
  Transition.make({
    state: Schema.Struct({ value: payload }),
    input: Schema.Struct({}),
    apply: ({ state }) => [
      // @ts-expect-error a number is not an A
      Transition.set(state.value, Num.add(state.value, 1)),
    ],
  })

// `A extends number | undefined`: the sum may be null, so not into a number place.
export const nullSum = <A extends number | undefined>(payload: Schema.Codec<A>) =>
  Transition.make({
    state: Schema.Struct({ value: payload, count: Schema.Number }),
    input: Schema.Struct({}),
    apply: ({ state }) => [
      // @ts-expect-error the sum may be null
      Transition.set(state.count, Num.add(state.value, 1)),
    ],
  })

// `A extends number | null` orders with a result that may be null.
export const maybeOrdered = <A extends number | null>(payload: Schema.Codec<A>) => {
  const $ = Path.from(Schema.Struct({ a: payload }))
  const result: Expr<{ readonly a: A }, boolean | null> = Ord.gte($.a, 0)
  // @ts-expect-error the comparison may be null
  const strict: Expr<{ readonly a: A }, boolean> = Ord.gte($.a, 0)
  return [result, strict] as const
}

// Not a number: `A extends string`, an unconstrained `A`, `A extends number | string`.
export const unordered = <A extends string, B, C extends number | string>(
  a: Schema.Codec<A>,
  b: Schema.Codec<B>,
  c: Schema.Codec<C>,
) => {
  const $ = Path.from(Schema.Struct({ a, b, c }))
  // @ts-expect-error text is not ordered
  Ord.gte($.a, $.a)
  // @ts-expect-error an unconstrained parameter is not a number
  Ord.gte($.b, $.b)
  // @ts-expect-error text is a member of the constraint
  Num.add($.c, 1)
  return $
}

// Two parameters, both numbers.
export const two = <A extends number, B extends number>(a: Schema.Codec<A>, b: Schema.Codec<B>) => {
  const $ = Path.from(Schema.Struct({ a, b }))
  const ordered: Expr<{ readonly a: A; readonly b: B }, boolean> = Ord.gte($.a, $.b)
  return ordered
}

// `Row extends { qty: number }` reaches `qty`; a text field is not ordered; a field the
// constraint lacks does not exist.
export const stock = <Row extends { readonly qty: number; readonly sku: string }>(
  row: Schema.Codec<Row>,
) => {
  const S = Schema.Struct({ item: row, total: Schema.Number })
  const $ = Path.from(S)
  const reached: Expr<typeof S.Type, boolean> = Ord.gte($.item.qty, $.total)
  // @ts-expect-error sku is text
  Ord.gte($.item.sku, 0)
  // @ts-expect-error the constraint has no field missing
  void $.item.missing
  return reached
}

// The row as a transition's state, written back to a number place.
export const restock = <Row extends { readonly qty: number }>(row: Schema.Codec<Row>) =>
  Transition.make({
    state: Schema.Struct({ item: row, floor: Schema.Number }),
    input: Schema.Struct({}),
    when: ({ state }) => Ord.gte(state.item.qty, state.floor),
    apply: ({ state }) => [Transition.set(state.floor, Num.add(state.item.qty, 1))],
  })

// Two levels down a generic struct.
export const nested = <Row extends { readonly box: { readonly qty: number } }>(
  row: Schema.Codec<Row>,
) =>
  Transition.make({
    state: Schema.Struct({ item: row, floor: Schema.Number }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.floor, Num.add(state.item.box.qty, 1))],
  })

// A constraint that is a union of structs reaches the shared field.
export const unionRow = <
  Row extends
    | { readonly kind: 'a'; readonly qty: number }
    | { readonly kind: 'b'; readonly qty: number },
>(
  row: Schema.Codec<Row>,
) => {
  const $ = Path.from(Schema.Struct({ item: row, total: Schema.Number }))
  const ordered: Expr<{ readonly item: Row; readonly total: number }, boolean> = Ord.gte(
    $.item.qty,
    $.total,
  )
  return ordered
}

// An optional field (exactOptionalPropertyTypes) reads as maybe-null: its sum may be null.
export const optionalField = <Row extends { readonly qty?: number }>(row: Schema.Codec<Row>) => {
  const $ = Path.from(Schema.Struct({ item: row }))
  // @ts-expect-error the sum may be null
  const sum: Expr<{ readonly item: Row }, number> = Num.add($.item.qty, 1)
  return sum
}

// An `Option` field reads as its value or null, and adds.
export const optionField = <Row extends { readonly qty: Option.Option<number> }>(
  row: Schema.Codec<Row>,
) => {
  const $ = Path.from(Schema.Struct({ item: row }))
  const sum: Expr<{ readonly item: Row }, number | null> = Num.add($.item.qty, 1)
  return sum
}

// A field of a parent that may be null may be null.
export const nullableParent = <Row extends { readonly qty: number }>(row: Schema.Codec<Row>) => {
  const $ = Path.from(Schema.Struct({ item: Schema.NullOr(row) }))
  const maybe: Expr<{ readonly item: Row | null }, number | null> = Num.add($.item.qty, 1)
  // @ts-expect-error the parent may be null
  const sum: Expr<{ readonly item: Row | null }, number> = Num.add($.item.qty, 1)
  return [maybe, sum] as const
}

// Equality on two paths of an unconstrained parameter; a value that is not an `A` is refused.
export const same = <A>(payload: Schema.Codec<A>) => {
  const $ = Path.from(Schema.Struct({ a: payload, b: payload }))
  expectTypeOf(Eq.is($.a, $.b)).toEqualTypeOf<Expr<{ readonly a: A; readonly b: A }, boolean>>()
  expectTypeOf(Eq.isNot($.a, $.b)).toEqualTypeOf<Expr<{ readonly a: A; readonly b: A }, boolean>>()
  Eq.equals($.a, $.b)
  // @ts-expect-error 1 is not an A
  Eq.is($.a, 1)
  return $
}

// The limit that stays: a literal is not a `K` (TypeScript's `k === 'a'` compares; `Eq.is`
// takes the left side's type), so a union of structs' tag does not compare with one either.
// Compare with another path of the parameter's type instead.
export const literalOfParameter = <K extends 'a' | 'b'>(payload: Schema.Codec<K>) => {
  const $ = Path.from(Schema.Struct({ k: payload, j: payload }))
  // @ts-expect-error 'a' is not a K
  Eq.is($.k, 'a')
  return Eq.is($.k, $.j)
}

// Every operator family reads a parameter at its constraint: folds over a list of generic rows,
// a conditional written back to the parameter's place, absence, text, sets and keyed lookups.
export const families = <
  A extends number,
  Row extends { readonly done: boolean; readonly qty: number; readonly id: string },
  T extends string,
>(
  payload: Schema.Codec<A>,
  row: Schema.Codec<Row>,
  text: Schema.Codec<T>,
) =>
  Transition.make({
    state: Schema.Struct({
      value: payload,
      items: Schema.Array(row),
      maybe: Schema.NullOr(payload),
      name: text,
      tags: Schema.Array(Schema.String),
      count: Schema.Number,
      flag: Schema.Boolean,
    }),
    input: Schema.Struct({ value: payload }),
    when: ({ state }) =>
      Bool.and(
        Arr.any(state.items, item => item.done),
        Bool.or(Str.startsWith(state.name, 'a'), Opt.isSome(state.maybe)),
      ),
    apply: ({ state, input }) => [
      Transition.set(
        state.value,
        Exprs.when(Ord.gte(input.value, state.value), { then: input.value, else: state.value }),
      ),
      Transition.set(
        state.count,
        Num.add(
          Arr.sum(state.items, item => item.qty),
          Opt.getOrElse(state.maybe, state.value),
        ),
      ),
      Transition.set(state.flag, Sets.has(state.tags, Str.lowerAscii(state.name))),
      Transition.set(
        state.count,
        Arr.count(state.items, item => Ord.gte(item.qty, state.value)),
      ),
      Transition.set(
        state.value,
        // @ts-expect-error a sum of numbers is not an A
        Arr.sum(state.items, item => item.qty),
      ),
    ],
  })

// A generic factory returning a field accessor: its declaration prints `Path.Accessor` by
// name (CI's `tsc -b` emits declarations for this file; unexported, it failed with TS7056).
export const itemOf = <Row extends { readonly qty: number }>(row: Schema.Codec<Row>) =>
  Path.from(Schema.Struct({ item: row })).item
export const qtyOf = <Row extends { readonly qty: number }>(row: Schema.Codec<Row>) =>
  Path.from(Schema.Struct({ item: row })).item.qty
// A two-level concrete accessor, exported for the same reason.
export const box = Path.from(
  Schema.Struct({
    item: Schema.Struct({ qty: Schema.Number, box: Schema.Struct({ w: Schema.Number }) }),
  }),
).item

// An operand's environment is what inference gives (row 236's types review).
const CS = Schema.Struct({ n: Schema.Number, s: Schema.String })
type CEnv = typeof CS.Type
const C = Path.from(CS)
const DS = Schema.Struct({ d: Schema.Number })
const D = Path.from(DS)

// An expression that may read anything stays so: a sum over it is not one that reads nothing.
const viaNever = (e: Expr<never, number>) => Num.add(e, 1)
expectTypeOf(viaNever).returns.toEqualTypeOf<Expr<never, number>>()
// @ts-expect-error the sum may read anything, so it cannot run in an unrelated environment
export const unsound: Expr<{ readonly other: string }, number> = viaNever(C.n)
const viaInput = (e: ExprInput<never, number>) => Num.add(e, 1)
// @ts-expect-error the same through `ExprInput<never, number>`
export const unsoundInput: Expr<{ readonly other: string }, number> = viaInput(C.n)
const pure = Num.add(C.n, 1) as Expr<never, number>
expectTypeOf(Ord.gte(pure, C.n)).toEqualTypeOf<Expr<never, boolean>>()

// A helper generic in its environment keeps its caller's; literals need nothing; two roots meet.
const viaGeneric = <E>(e: ExprInput<E, number>) => Num.add(e, 1)
expectTypeOf(viaGeneric(C.n)).toEqualTypeOf<Expr<CEnv, number>>()
const viaUnknown = (e: ExprInput<unknown, number>) => Num.add(e, 1)
expectTypeOf(viaUnknown(1)).toEqualTypeOf<Expr<unknown, number>>()
expectTypeOf(Num.add(1, 2)).toEqualTypeOf<Expr<unknown, number>>()
expectTypeOf(Num.add(C.n, D.d)).toEqualTypeOf<Expr<CEnv & typeof DS.Type, number>>()

// An `any` operand gives `any`, as TypeScript's own `x + 1` does.
declare const anyValue: Expr<unknown, any>
expectTypeOf(Num.add(anyValue, 1)).toEqualTypeOf<Expr<unknown, any>>()

// An operation's wrong argument is reported as that argument, not as the argument list.
larger(Schema.Number)(
  1,
  // @ts-expect-error text is not a number
  C.s,
)
expectTypeOf(larger(Schema.Number)(C.n, D.d)).toEqualTypeOf<Expr<CEnv & typeof DS.Type, number>>()

// A union operand reads as the union of its members' values, paths among them: each member is
// matched as an expression, none dropped as a literal.
declare const oneOf: <A>(pool: ReadonlyArray<A>) => A
const mixed = oneOf([Exprs.lit(-2), Exprs.lit(3), C.n])
expectTypeOf(Num.mul(1, mixed)).toEqualTypeOf<Expr<CEnv, number>>()
expectTypeOf(Ord.gte(oneOf([Exprs.lit(1), C.n]), 0)).toEqualTypeOf<Expr<CEnv, boolean>>()
expectTypeOf(Eq.is(oneOf([Exprs.lit('a'), C.s]), 'b')).toEqualTypeOf<Expr<CEnv, boolean>>()

// A literal is not a value of a factory's parameter, as a fallback either.
export const fallback = <A extends number>(payload: Schema.Codec<A>) => {
  const $ = Path.from(Schema.Struct({ a: Schema.NullOr(payload), b: payload }))
  // @ts-expect-error 0 is not an A
  Opt.getOrElse($.a, 0)
  return Opt.getOrElse($.a, $.b)
}

// A helper over an operand reads what its operand reads: generic in the environment, it fits a
// transition's typed state path. Typed by an operator's erased parameter
// (`Parameters<typeof Str.trim>[0]`, an operand that reads nothing), a typed path is refused,
// since claiming the helper reads nothing is the hole an `Expr<never, X>` operand closed.
const filled = <E>(text: ExprInput<E, string | null>) => Eq.isNot(Str.trim(text), '')
export const drafts = Transition.make({
  state: Schema.Struct({ draft: Schema.String }),
  input: Schema.Struct({ title: Schema.NullOr(Schema.String) }),
  when: ({ state, input }) => Bool.and(filled(state.draft), filled(input.title)),
  apply: ({ state }) => [Transition.set(state.draft, Str.trim(state.draft))],
})
const erased = (text: Parameters<typeof Str.trim>[0]) => Eq.isNot(Str.trim(text), '')
export const refused = Transition.make({
  state: Schema.Struct({ draft: Schema.String }),
  input: Schema.Struct({}),
  // @ts-expect-error the erased parameter reads nothing, and a state path reads the state
  when: ({ state }) => erased(state.draft),
  apply: () => [],
})

// A family is a plain function from a Schema to a record of Schemas and operations bound to it.
// It infers at two Schemas with no annotation, and each instantiation keeps its own types.
export const family = <S extends Schema.Codec<number>>(of: S) => ({
  Entry: Schema.Struct({ value: of }),
  larger: larger(of),
})
const ints = family(Schema.Int)
const reals = family(Schema.Number)
expectTypeOf(ints.Entry.Type).toEqualTypeOf<{ readonly value: number }>()
expectTypeOf(reals.Entry.Type).toEqualTypeOf<{ readonly value: number }>()
// @ts-expect-error text is not a number Schema
family(Schema.String)

// A family generic in the decoded type: each instantiation's expressions are over its own type.
export const pairOf = <A>(of: Schema.Codec<A>) => {
  const Pair = Schema.Struct({ left: of, right: of })
  const $ = Path.from(Pair)
  return { Pair, same: Eq.is($.left, $.right) }
}
const numberPair = pairOf(Schema.Number)
const textPair = pairOf(Schema.String)
expectTypeOf(numberPair.same).toEqualTypeOf<
  Expr<{ readonly left: number; readonly right: number }, boolean>
>()
expectTypeOf(textPair.same).toEqualTypeOf<
  Expr<{ readonly left: string; readonly right: string }, boolean>
>()
// @ts-expect-error one instantiation's expression does not run on another's value
Exprs.eval(numberPair.same, { left: 'a', right: 'b' })

// A consumer over two implementations of one family interface: an instantiation expression names
// the operation's call at the interface's Schema, and each implementation's own types come back.
interface Family {
  readonly Entry: Schema.Top
  readonly larger: ReturnType<typeof larger<Schema.Codec<number>>>
}
const entryOf = <F extends Family>(implementation: F): F['Entry'] => implementation.Entry
const byFamily = entryOf(ints)
const byHand = entryOf({
  Entry: Schema.Struct({ value: Schema.Number, label: Schema.String }),
  larger: larger(Schema.Number),
})
expectTypeOf(byFamily.Type).toEqualTypeOf<{ readonly value: number }>()
expectTypeOf(byHand.Type).toEqualTypeOf<{ readonly value: number; readonly label: string }>()
// @ts-expect-error an object without the interface's operation is not an implementation
entryOf({ Entry: Schema.Struct({ value: Schema.Number }) })

// A moving factory writes a generically typed value from one place to another.
export const move = <A>(payload: Schema.Codec<A>) =>
  Transition.make({
    state: Schema.Struct({ value: payload, seen: Schema.Number }),
    input: Schema.Struct({ value: payload }),
    apply: ({ state, input }) => [Transition.set(state.value, input.value)],
  })
export const moveText = move(Schema.String)
export const badMove = <A, B>(a: Schema.Codec<A>, b: Schema.Codec<B>) =>
  Transition.make({
    state: Schema.Struct({ value: a }),
    input: Schema.Struct({ value: b }),
    apply: ({ state, input }) => [
      // @ts-expect-error a B is not an A
      Transition.set(state.value, input.value),
    ],
  })

// A placed machine: the factory builds a concrete machine over a state that holds the
// parameter, and `Machine.lift` places it in a state of the factory's own making.
export const placed = <A>(payload: Schema.Codec<A>) => {
  const Child = Schema.Struct({ value: payload, n: Schema.Number })
  const bump = Transition.make({
    state: Child,
    input: Schema.Struct({ by: Schema.Number }),
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
  })
  const child = Machine.make({ state: Child, transitions: { bump } })
  const Outer = Schema.Struct({ child: Child })
  return Machine.lift(Path.from(Outer).child, child)
}
export const placedText = placed(Schema.String)
export const placedWrong = <A>(payload: Schema.Codec<A>) => {
  const Child = Schema.Struct({ value: payload })
  const child = Machine.make({ state: Child, transitions: {} })
  // @ts-expect-error a path to text does not hold the machine's state
  return Machine.lift(Path.from(Schema.Struct({ child: Schema.String })).child, child)
}

// A struct field that is itself the Schema parameter (`P extends Schema.Top`) hides the struct's
// fields: Effect's `Struct` view picks each field's optionality with `P extends { ~type.optionality:
// 'optional' } ? ...`, a conditional on the field's Schema that a type parameter defers (Effect's, not
// ours). Taking `Schema.Codec<A>`, or holding the parameter inside `Schema.Array`, keeps them.
export const holdsParameter = <P extends Schema.Top>(payload: P) => {
  const $ = Path.from(Schema.Struct({ value: payload, count: Schema.Number }))
  // @ts-expect-error the struct has no field `count` while the view's conditional defers
  return $.count
}
export const holdsCodecParameter = <S extends Schema.Codec<number>>(payload: S) => {
  const $ = Path.from(Schema.Struct({ value: payload, count: Schema.Number }))
  // @ts-expect-error a constraint that is a Codec does not help: the field's type is still `S`
  return $.count
}
export const holdsInArray = <P extends Schema.Top>(row: P) =>
  Path.from(Schema.Struct({ rows: Schema.Array(row), count: Schema.Number })).count
