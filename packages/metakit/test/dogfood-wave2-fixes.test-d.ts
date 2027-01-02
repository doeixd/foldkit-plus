import { Result, Schema } from 'effect'
import { Num, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'

// 1. PieceArgs for Operation.derived accepts named positional SqlPiece parameters
const addWithFeeFn = Fn.params({ base: Schema.Int, fee: Schema.Int })
  .returns(Schema.Int)
  .body(p => Num.add(p.base, p.fee))
const addWithFee = Operation.derived({
  id: 'dogfood.addWithFeeType',
  definition: addWithFeeFn,
  args: p => [p.base, p.fee] as const,
})

export const derivedLowering = OperationSql.lowering(addWithFee, {
  sqlite: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
  postgres: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
})

// Negative: wrong arity is still a type error
export const badArityLowering = OperationSql.lowering(addWithFee, {
  // @ts-expect-error — addWithFee takes 2 args, not 3
  sqlite: (a, b, c) => OperationSql.piece`(${a} + ${b} + ${c})`,
})

// 2. Sql.toUpdate infers literal-union input from transition (NoInfer<Input>)
const Doc = Schema.Struct({
  id: Text.schema,
  status: Schema.Literals(['open', 'decided', 'closed']),
})
const SetStatus = Transition.make({
  state: Doc,
  input: Schema.Struct({ status: Schema.Literals(['open', 'decided', 'closed']) }),
  apply: ({ state, input }) => [Transition.set(state.status, input.status)],
})

const frag = Result.getOrThrow(
  Sql.toUpdate('docs', SetStatus, { status: 'decided' }, { dialect: 'sqlite' }),
)
export const sqliteParams: ReadonlyArray<number | string | Uint8Array | null> = frag.params

// Negative: invalid literal union member is a type error on `status`
export const badStatusUpdate = Sql.toUpdate(
  'docs',
  SetStatus,
  // @ts-expect-error — 'unknown' is not in 'open' | 'decided' | 'closed'
  { status: 'unknown' },
  { dialect: 'sqlite' },
)
