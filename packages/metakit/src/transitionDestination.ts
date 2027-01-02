import { Option, type Schema, type SchemaAST } from 'effect'
import { checkOf } from './checkOf.js'
import type { Authentic } from './made.js'
import * as Node from './node.js'
import { refuseStoredApart } from './ops/passedOn.js'
import { makeOp } from './ops/recMake.js'
import { fieldArgs } from './recordFields.js'
import { rebuilt } from './schemaRebuild.js'
import { stepCheckOf, type StepCheck } from './stepCheck.js'
import { bindDestination } from './transitionEmit.js'
import { emitFieldsProblem } from './transitionEntries.js'
import type { EmitSpec } from './transitionShape.js'
import type { Check } from './valueCheck.js'
import { type CompiledHold, destinationPlanOf } from './writeHoldsOf.js'

interface Destination {
  readonly schema: Schema.Top
  readonly hold: Option.Option<CompiledHold>
  readonly check: Check
  readonly record: Node.Node
  readonly test: StepCheck
  readonly recordFor: (entry: EmitSpec) => Node.Node
}

export type EmitDestination = Authentic<Destination>

/** Taking the whole expression as a term preserves keys left out of nested records. */
export const emitRecord = (entry: EmitSpec): Node.Node =>
  Node.Call({
    op: makeOp,
    args: fieldArgs([['_tag', Node.Lit({ value: entry.tag })], ...entry.fields], []),
  })

/** A declared record writes a fresh place. The terms move on lift, the place never does. */
export const emitDestination = (
  entry: EmitSpec,
  schema: Schema.Top,
  problemOf: (entry: EmitSpec, declared: SchemaAST.AST) => Option.Option<string>,
): EmitDestination => {
  const tag = entry.tag
  const hold = destinationPlanOf(schema.ast, [])
  const type = rebuilt(schema)
  const check = checkOf(type)
  const test = stepCheckOf(type)
  const recordFor = (next: EmitSpec): Node.Node => {
    if (next.tag !== tag) throw new Error(`[metakit] Transition: expected emit tag "${tag}"`)
    const problem = Option.orElse(emitFieldsProblem(next.fields.map(([name]) => name)), () =>
      problemOf(next, schema.ast),
    )
    if (Option.isSome(problem))
      throw new Error(`[metakit] Transition.contract.implement: ${problem.value}`)
    const record = emitRecord(next)
    refuseStoredApart(schema.ast, record, record, `Transition.emit("${tag}")`)
    return record
  }
  return bindDestination({ schema, hold, check, test, recordFor }, entry)
}
