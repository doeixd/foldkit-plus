import type { Solver } from 'z3-solver'
import type { Shape } from './shape.js'
import { baseContext, declareVariables } from './lowerContext.js'
import { boundCounts } from './lowerLists.js'
import { nodeLowering } from './lowerNode.js'
import { coreRows } from './lowerOpsCore.js'
import { numberRows } from './lowerOpsNum.js'
import { setReading } from './lowerOpsSets.js'
import { termContext } from './lowerTerms.js'
import { readName, type Lowerer, type Z3, type ZBool } from './lowerTypes.js'
import { textReading } from './text.js'
import type * as Node from '../node.js'

export {
  detailOf,
  readName,
  unsupported,
  z3LowerPass,
  z3TargetId,
  type Kind,
  type Lowerer,
  type Term,
  type Z3,
  type ZArith,
  type ZBool,
  type ZExpr,
  type ZFP,
  type ZSet,
} from './lowerTypes.js'

/**
 * Lower expressions to terms of `solver`, declaring a variable for every path
 * of `shape`. What a model assigns is read back through the returned tables.
 */
export const lowering = (z3: Z3, solver: Solver<'metakit'>, shape: Shape) => {
  const base = baseContext(z3, solver, shape)
  declareVariables(base)
  const ctx = termContext(base)
  boundCounts(ctx)
  const { flagVar, vars, nanReads, holds, flagVars, codeTexts, codeOf, opaque, lengths, present } =
    ctx

  const text = textReading({
    z3,
    shape,
    flagVar,
    opaque,
    present,
    literal: ctx.literal,
    strict: (kind, args, value) => ctx.strict(kind, args, value),
    length: ctx.length,
    assert: fact => solver.add(fact),
    lower: node => lower(node),
    codeOf,
    readName,
  })
  const { nulOf } = text
  const reading = setReading(ctx)

  /** The solver's reading of every primitive: a new one fails to compile until it has a row here. */
  const smtOps: Readonly<Record<Node.CoreOpId, Lowerer>> = {
    ...coreRows(ctx),
    ...text.rows,
    ...numberRows(ctx),
    ...reading.rows,
  }

  const lower = nodeLowering(ctx, smtOps, nulOf)

  /** The flags by which a model puts a NUL in text. */
  const nulFlags = (): ReadonlyArray<ZBool> =>
    Array.from(flagVars).flatMap(([name, flag]) => (name.startsWith('nul:') ? [flag] : []))

  return {
    lower,
    holds,
    fails: ctx.fails,
    flagVar,
    vars,
    sets: reading.sets,
    lengths,
    codeTexts,
    codeOf,
    opaque,
    nanReads,
    nulFlags,
  }
}

export type Lowered = ReturnType<typeof lowering>
