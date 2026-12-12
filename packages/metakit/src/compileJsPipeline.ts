/**
 * `Compile`'s JavaScript lowering as pipelines: the shared front, annotate, then lower to a
 * `J.Module`, and `printModulePass` as the ending that prints one. A lowerer
 * reads where the definition holds Options, sets and keyed lists from its
 * Held fact (`passes/held.ts`), worked out once per annotated definition, and
 * reads no Schema itself. A lowerer throws the `LowerUnsupportedError` of a
 * part it cannot write, naming its own pass; the pass gives it back as its
 * failure, and `Compile` throws it again at its door.
 */
import { Result } from 'effect'
import { printModule, type Module } from './compileJs.js'
import { lowerExpression, lowerMachine, lowerTransition } from './compileLower.js'
import { jsTargetId, runtime, structuredRuntime } from './compileScope.js'
import type { Machine } from './machineTypes.js'
import type { Node } from './node.js'
import { LowerUnsupportedError, type PassMeta } from './passes/error.js'
import * as Front from './passes/front.js'
import { over } from './passes/frontOver.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import * as Target from './passes/target.js'
import type { Transition } from './transitionShape.js'

// any: a transition is invariant in its types, and lowering reads its parts whatever they are
type AnyTransition = Transition<any, any, any, any>
type AnyMachine = Machine<unknown, Readonly<Record<string, unknown>>>

const annotate = <Def>(id: string) =>
  Pass.sync<Def, Pass.Annotated<Def>>({
    id,
    version: 1,
    kind: 'annotate',
    run: definition => Result.succeed(Pass.annotate(definition)),
  })

const lower = <Def>(
  id: string,
  lowerer: (annotated: Pass.Annotated<Def>, pass: PassMeta) => Module,
) => {
  const meta: PassMeta = { id, version: 1 }
  return Pass.sync<Pass.Annotated<Def>, Module, LowerUnsupportedError>({
    ...meta,
    kind: 'lower',
    run: annotated => {
      try {
        return Result.succeed(lowerer(annotated, meta))
      } catch (error) {
        if (!(error instanceof LowerUnsupportedError)) throw error
        return Result.fail(error)
      }
    },
  })
}

export const annotateTransitionPass = annotate<AnyTransition>('metakit.annotate.transition')
export const annotateMachinePass = annotate<AnyMachine>('metakit.annotate.machine')
export const annotateExprPass = annotate<Node>('metakit.annotate.expr')

export const lowerTransitionPass = lower<AnyTransition>(
  'metakit.js.lowerTransition',
  lowerTransition,
)
export const lowerMachinePass = lower<AnyMachine>('metakit.js.lowerMachine', (annotated, pass) =>
  lowerMachine(annotated, pass),
)
export const lowerMachineClientPass = lower<AnyMachine>(
  'metakit.js.lowerMachineClient',
  (annotated, pass) => lowerMachine(annotated, pass, { clientOnly: true }),
)
export const lowerExprPass = lower<Node>('metakit.js.lowerExpr', lowerExpression)

/** The ending that prints a `J.Module` as ES module source. */
export const printModulePass = Pass.sync<Module, string>({
  id: 'metakit.js.printModule',
  version: 1,
  kind: 'emit',
  run: program => Result.succeed(printModule(program)),
})

/**
 * Each pipeline `Compile` runs, for the front it is given: the front's
 * passes over the definition's terms, annotate, then lower. Kept per front,
 * so a front used for many definitions builds its pipelines once.
 */
const pipelinesFor = (front: Front.Front) => ({
  transition: over(front, Front.transition<AnyTransition>, Front.transitionTerms).pipe(
    Pipeline.andThen(annotateTransitionPass),
    Pipeline.andThen(lowerTransitionPass),
  ),
  machine: over(front, Front.machine<AnyMachine>, Front.machineTerms).pipe(
    Pipeline.andThen(annotateMachinePass),
    Pipeline.andThen(lowerMachinePass),
  ),
  machineClient: over(front, Front.machine<AnyMachine>, Front.machineTerms).pipe(
    Pipeline.andThen(annotateMachinePass),
    Pipeline.andThen(lowerMachineClientPass),
  ),
  expr: front.pipe(Pipeline.andThen(annotateExprPass), Pipeline.andThen(lowerExprPass)),
})

const built = new WeakMap<Front.Front, ReturnType<typeof pipelinesFor>>() // state: each front's pipelines, built on its first use

export const jsPipelines = (front: Front.Front): ReturnType<typeof pipelinesFor> => {
  const found = built.get(front)
  if (found !== undefined) return found
  const pipelines = pipelinesFor(front)
  built.set(front, pipelines)
  return pipelines
}

const standardPipelines = jsPipelines(Front.standard)
export const jsTransitionPipeline = standardPipelines.transition
export const jsMachinePipeline = standardPipelines.machine
export const jsMachineClientPipeline = standardPipelines.machineClient
export const jsExprPipeline = standardPipelines.expr

/**
 * The JavaScript target: an expression and a transition's step lowered to a
 * `J.Module`, printed as an ES module that imports only the lowered runtime.
 * A machine is lowered by `jsMachinePipeline`, which is a step of every arm.
 */
export const jsTarget = Target.make({
  id: jsTargetId,
  capabilities: { lowerExpr: jsExprPipeline, lowerStep: jsTransitionPipeline },
  endings: { print: printModulePass },
  runtime: [runtime, structuredRuntime],
})
