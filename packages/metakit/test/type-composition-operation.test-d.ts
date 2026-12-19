/**
 * The type composition table for `Operation`: a derived operation into the
 * consumer that lowers it to SQL (W12 item 69 phase 1, design §3; row D5).
 */
import { Schema } from 'effect'
import { Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import { made, row } from './support/typeRows.js'

const addWithFee = () =>
  Operation.derived({
    id: 'composition.addWithFee',
    definition: Fn.params({ base: Schema.Int, fee: Schema.Int })
      .returns(Schema.Int)
      .body(p => Num.add(p.base, p.fee)),
    args: p => [p.base, p.fee] as const,
  })

made(Operation.derived, () => {
  addWithFee()
})

// D5: a derived operation's lowering takes one named piece per positional argument.
row(OperationSql.lowering, () => {
  OperationSql.lowering(addWithFee(), {
    sqlite: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
    postgres: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
  })
  OperationSql.lowering(addWithFee(), {
    // @ts-expect-error the operation takes two arguments, not three
    sqlite: (a, b, c) => OperationSql.piece`(${a} + ${b} + ${c})`,
  })
})
