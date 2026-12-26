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
import { UnprintableLiteralError } from './loadableWrite.js'
import type { Machine } from './machineTypes.js'
import type { Node } from './node.js'
import { LowerUnsupportedError, refusal, type PassMeta } from './passes/error.js'
import * as Front from './passes/front.js'
import * as DefinitionFront from './passes/frontDefinition.js'
import { normalized, over } from './passes/frontOver.js'
import { heldOfExpr, heldOfMachine, heldOfTransition } from './passes/held.js'
import * as Pass from './passes/pass.js'
import * as Pipeline from './passes/pipeline.js'
import * as Target from './passes/target.js'
import type { Transition } from './transitionShape.js'

// any: a transition is invariant in its types, and lowering reads its parts whatever they are
type AnyTransition = Transition<any, any, any, any>
type AnyMachine = Machine<unknown, Readonly<Record<string, unknown>>>

/** Request accepted by `jsTarget.capabilities.lowerMachine`. */
interface LowerMachineRequest {
  readonly definition: AnyMachine
  readonly clientOnly?: boolean | undefined
}

const annotate = <Def>(id: string) =>
  Pass.sync<Def, Pass.Annotated<Def>>({
    id,
    version: 2,
    kind: 'annotate',
    run: definition => Result.succeed(Pass.annotate(definition)),
  })

const lower = <Def>(
  id: string,
  lowerer: (annotated: Pass.Annotated<Def>, pass: PassMeta) => Module,
  facts: ReadonlyArray<PassMeta>,
) => {
  const meta: PassMeta = { id, version: 11 }
  return Pass.sync<Pass.Annotated<Def>, Module, LowerUnsupportedError>({
    ...meta,
    kind: 'lower',
    facts,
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
const annotateMachinePass = annotate<AnyMachine>('metakit.annotate.machine')
export const annotateExprPass = annotate<Node>('metakit.annotate.expr')

const annotateMachineRequestPass = Pass.sync<
  LowerMachineRequest,
  { readonly annotated: Pass.Annotated<AnyMachine>; readonly clientOnly: boolean }
>({
  id: 'metakit.annotate.machineRequest',
  version: 2,
  kind: 'annotate',
  run: request =>
    Result.succeed({
      annotated: Pass.annotate(request.definition),
      clientOnly: request.clientOnly === true,
    }),
})

export const lowerTransitionPass = lower<AnyTransition>(
  'metakit.js.lowerTransition',
  lowerTransition,
  [heldOfTransition.meta],
)
export const lowerMachinePass = lower<AnyMachine>(
  'metakit.js.lowerMachine',
  (annotated, pass) => lowerMachine(annotated, pass),
  [heldOfMachine.meta],
)
const lowerMachineClientPass = lower<AnyMachine>(
  'metakit.js.lowerMachineClient',
  (annotated, pass) => lowerMachine(annotated, pass, { clientOnly: true }),
  [heldOfMachine.meta],
)
const lowerMachineRequestPass = (() => {
  const meta: PassMeta = { id: 'metakit.js.lowerMachineRequest', version: 8 }
  return Pass.sync<
    { readonly annotated: Pass.Annotated<AnyMachine>; readonly clientOnly: boolean },
    Module,
    LowerUnsupportedError
  >({
    ...meta,
    kind: 'lower',
    facts: [heldOfMachine.meta],
    run: ({ annotated, clientOnly }) => {
      try {
        return Result.succeed(lowerMachine(annotated, meta, { clientOnly }))
      } catch (error) {
        if (!(error instanceof LowerUnsupportedError)) throw error
        return Result.fail(error)
      }
    },
  })
})()
export const lowerExprPass = lower<Node>('metakit.js.lowerExpr', lowerExpression, [heldOfExpr.meta])

const printModuleMeta: PassMeta = { id: 'metakit.js.printModule', version: 2 }

/** The ending that prints a `J.Module` as ES module source. */
export const printModulePass = Pass.sync<Module, string, LowerUnsupportedError>({
  ...printModuleMeta,
  kind: 'emit',
  run: program => {
    try {
      return Result.succeed(printModule(program))
    } catch (error) {
      if (error instanceof UnprintableLiteralError) {
        return Result.fail(refusal(jsTargetId, printModuleMeta, error.message))
      }
      throw error
    }
  },
})

/**
 * Each pipeline `Compile` runs, for a front that ends normalized: the
 * front's passes over the definition's terms, annotate, then lower.
 */
const pipelinesFor = (front: Front.Front) => ({
  transition: over(
    front,
    DefinitionFront.transition<AnyTransition>,
    DefinitionFront.transitionTerms,
  ).pipe(Pipeline.andThen(annotateTransitionPass), Pipeline.andThen(lowerTransitionPass)),
  machine: over(front, DefinitionFront.machine<AnyMachine>, DefinitionFront.machineTerms).pipe(
    Pipeline.andThen(annotateMachinePass),
    Pipeline.andThen(lowerMachinePass),
  ),
  machineClient: over(
    front,
    DefinitionFront.machine<AnyMachine>,
    DefinitionFront.machineTerms,
  ).pipe(Pipeline.andThen(annotateMachinePass), Pipeline.andThen(lowerMachineClientPass)),
  machineRequest: over<LowerMachineRequest>(
    front,
    (eachFront, request) => ({
      definition: DefinitionFront.machine<AnyMachine>(eachFront, request.definition),
      clientOnly: request.clientOnly,
    }),
    request => DefinitionFront.machineTerms(request.definition),
  ).pipe(Pipeline.andThen(annotateMachineRequestPass), Pipeline.andThen(lowerMachineRequestPass)),
  expr: front.pipe(Pipeline.andThen(annotateExprPass), Pipeline.andThen(lowerExprPass)),
})

const built = new WeakMap<Front.Front, ReturnType<typeof pipelinesFor>>() // state: each front's pipelines, built on its first use

/** The pipelines of `front`, which end its passes `normalized` so the lowering canonicalizes no literal; kept per front. */
export const jsPipelines = (front: Front.Front): ReturnType<typeof pipelinesFor> => {
  const found = built.get(front)
  if (found !== undefined) return found
  const pipelines = pipelinesFor(normalized(front))
  built.set(front, pipelines)
  return pipelines
}

const standardPipelines = jsPipelines(Front.standard)
export const jsTransitionPipeline = standardPipelines.transition
export const jsMachinePipeline = standardPipelines.machine
export const jsMachineClientPipeline = standardPipelines.machineClient
export const jsExprPipeline = standardPipelines.expr

/**
 * The JavaScript target: an expression, a transition's step, or a machine
 * lowered to a `J.Module`, printed as an ES module that imports only the
 * lowered runtime.
 */
export const jsTarget = Target.make({
  id: jsTargetId,
  capabilities: {
    lowerExpr: (front: Front.Front = Front.standard) => jsPipelines(front).expr,
    lowerStep: (front: Front.Front = Front.standard) => jsPipelines(front).transition,
    lowerMachine: (front: Front.Front = Front.standard) => jsPipelines(front).machineRequest,
  },
  endings: { print: printModulePass },
  runtime: [
    { entry: runtime, contract: 'metakit/lowered@29' },
    { entry: structuredRuntime, contract: 'metakit/lowered-structured@4' },
  ],
})
