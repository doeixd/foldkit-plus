/**
 * The type composition table for `Operation` (W12 item 69 phase 1, design §3;
 * row D5): each maker's output read back through `IdOf`, `ArgsOf`,
 * `ResultOf`, `NullsOf` and `parts`, every operation assigned to the top for
 * every instantiation, and each consumer called with an operation inline,
 * with a negative neighbour whose error lands on the argument that is wrong.
 */
import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import { made, row } from './support/typeRows.js'

declare const flag: boolean

const addWithFee = () =>
  Operation.define({
    id: 'composition.addWithFee',
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
  })
const negate = () =>
  Operation.define({ id: 'composition.negate', args: [Schema.Int], returns: Schema.Int })
const derivedFee = () =>
  Operation.derived({
    id: 'composition.derivedFee',
    definition: Fn.params({ base: Schema.Int, fee: Schema.Int })
      .returns(Schema.Int)
      .body(p => Num.add(p.base, p.fee)),
    args: p => [p.base, p.fee] as const,
  })

// Every operation is the top, for every instantiation at once.
export const operationIsTop = <
  Id extends string,
  V extends number,
  A extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation.Operation<Id, V, A, R, N, C>,
): Operation.Top => op

// A neighbour is not an operation: a function is no operation, and a descriptor no maker branded is none either.
// @ts-expect-error a function is not an operation
export const fnIsNoOperation = <P extends Fn.ParamSchemas, R>(f: Fn.Fn<P, R>): Operation.Top => f
declare const descriptorOnly: Pick<Operation.Top, 'descriptor'>
// @ts-expect-error an object no maker made carries no record, so it is no operation
export const lookalikeIsNoOperation: Operation.Top = descriptorOnly

made(Operation.define, () => {
  const op = addWithFee()
  expectTypeOf<Operation.IdOf<typeof op>>().toEqualTypeOf<'composition.addWithFee'>()
  expectTypeOf<Operation.ArgsOf<typeof op>>().toEqualTypeOf<
    readonly [typeof Schema.Int, typeof Schema.Int]
  >()
  expectTypeOf<Operation.ResultOf<typeof op>>().toEqualTypeOf<typeof Schema.Int>()
  expectTypeOf<Operation.NullsOf<typeof op>>().toEqualTypeOf<'strict'>()
  expectTypeOf<Operation.Parts<typeof op>>().toEqualTypeOf<typeof op>()
  expectTypeOf(Operation.parts(op)).toEqualTypeOf<typeof op>()
})

// A generic operation: its accessors read the instantiation at `over`'s constraint.
made(Operation.define, () => {
  const larger = Operation.define({
    id: 'composition.larger',
    over: <S extends Schema.Codec<number>>(of: S) => ({ args: [of, of], returns: of }),
  })
  expectTypeOf<Operation.ArgsOf<typeof larger>>().toEqualTypeOf<
    readonly [Schema.Codec<number>, Schema.Codec<number>]
  >()
  expectTypeOf(larger(Schema.Int)).toExtend<Operation.Top>()
})

made(Operation.derived, () => {
  const op = derivedFee()
  expectTypeOf(op).toExtend<Operation.Top>()
  expectTypeOf<Operation.IdOf<typeof op>>().toEqualTypeOf<'composition.derivedFee'>()
  expectTypeOf<Operation.ArgsOf<typeof op>>().toEqualTypeOf<
    readonly [typeof Schema.Int, typeof Schema.Int]
  >()
  expectTypeOf(op).toExtend<Operation.Parts<typeof op>>()
})

// D5: a derived operation's lowering takes one named piece per positional argument.
row(OperationSql.lowering, () => {
  OperationSql.lowering(derivedFee(), {
    sqlite: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
    postgres: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
  })
  OperationSql.lowering(derivedFee(), {
    // @ts-expect-error the operation takes two arguments, not three
    sqlite: (a, b, c) => OperationSql.piece`(${a} + ${b} + ${c})`,
  })
})

// An implementation takes the operation's argument values and gives its result's.
row(Operation.implement, () => {
  Operation.implement(addWithFee(), (a, b) => a + b)
  // @ts-expect-error the operation gives an integer, not text
  Operation.implement(addWithFee(), (a, b) => `${a + b}`)
  // @ts-expect-error a derived operation is bound by its own .implementation
  Operation.implement(derivedFee(), (base, fee) => base + fee)
})

// An exported binding's declaration names the operation by its alias: a
// consumer that inferred the record's shape instead would have to spell
// `[OperationTypeId]`, which declaration emit cannot (TS4023).
export const exportedImplementation = Operation.implement(addWithFee(), (a, b) => a + b)

// The union row: a lowering of an operation that may be either of two takes the pieces of either.
row(OperationSql.lowering, () => {
  const either = flag ? addWithFee() : negate()
  expectTypeOf<Operation.ArgsOf<typeof either>>().toEqualTypeOf<
    readonly [typeof Schema.Int, typeof Schema.Int] | readonly [typeof Schema.Int]
  >()
  OperationSql.lowering(either, {
    sqlite: (...pieces) => OperationSql.piece`(${pieces[0]})`,
  })
  OperationSql.lowering(either, {
    // @ts-expect-error a member takes one argument, so a lowering of two pieces may not fit it
    sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
  })
})

// A function of the reader's own over any operation: it takes the top, reads the parts by accessor, and reaches a typed reader through `parts`.
row(Operation.parts, () => {
  const arity = <O extends Operation.Top>(op: O): Operation.ArgsOf<O>['length'] =>
    Operation.parts(op).descriptor.args.length
  expectTypeOf(arity(addWithFee())).toEqualTypeOf<2>()
  expectTypeOf(arity(negate())).toEqualTypeOf<1>()
  // @ts-expect-error a function is not an operation
  arity(Fn.make({ n: Schema.Int }, p => p.n))
})
