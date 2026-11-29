import { Schema } from 'effect'
import * as Expr from '../src/expr.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'
import * as Path from '../src/path.js'

const Mask = Schema.Int

const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Mask, Mask] as const,
  returns: Mask,
  nulls: 'strict',
})

const Permissions = Language.make({ flags: { or: flagsOr } })

const implementations = Operation.implementations(
  'server',
  Operation.implement(flagsOr, (a, b) => a | b),
)

const P = Path.from(Schema.Struct({ a: Mask, b: Mask }))

export const run = (): number =>
  Expr.evaluate(
    Permissions.families.flags.or(P.a, P.b),
    { a: 1, b: 2 },
    { foreign: Language.complete(Permissions, implementations) },
  )
