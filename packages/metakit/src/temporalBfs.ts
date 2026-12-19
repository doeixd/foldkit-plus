/**
 * Shared bounded BFS preparation and execution engine (`prepareExploration`,
 * `runBfs`, `reconstructTrace`) backing `Temporal.explore`, `Temporal.reach`,
 * and `Temporal.generate`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import type { Digest } from './hash.js'
import * as History from './history.js'
import { hasOnlyCoreOps } from './historySchema.js'
import { checkedState, startsOf } from './machineStart.js'
import { isClientArm } from './machineTypes.js'
import { isRefusal } from './nodeOps.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import * as Path from './path.js'
import { schemaFingerprint } from './schemaInterface.js'
import { step as runStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import {
  drawArmCandidates,
  drawValuesForSchema,
  summarizeSchema,
  type ArmAssumption,
  type AssumptionSummary,
  type DrawnArm,
} from './temporalInputs.js'
import {
  canonicalStateKey,
  createPhaseTracker,
  resolveBounds,
  type ExploreOptions,
  type PhaseTracker,
  type ResolvedBounds,
} from './temporalExploreTypes.js'

interface BfsNode<M extends History.AnyMachine> {
  readonly parentIndex: number
  readonly command: Option.Option<History.SentCommand<M>>
  readonly state: History.StateOf<M>
  readonly depth: number
}

export const reconstructTrace = <M extends History.AnyMachine>(
  nodes: ReadonlyArray<BfsNode<M>>,
  index: number,
): {
  readonly start: History.StateOf<M>
  readonly commands: ReadonlyArray<History.SentCommand<M>>
} => {
  const reversed: Array<History.SentCommand<M>> = []
  let cur = index
  while (nodes[cur]!.parentIndex !== -1) {
    const cmd = nodes[cur]!.command
    if (Option.isSome(cmd)) reversed.push(cmd.value)
    cur = nodes[cur]!.parentIndex
  }
  reversed.reverse()
  return { start: nodes[cur]!.state, commands: reversed }
}

export interface PreparedExploration<M extends History.AnyMachine> {
  readonly seed: number
  readonly mode: History.HistoryMode
  readonly bounds: ResolvedBounds
  readonly starts: ReadonlyArray<History.StateOf<M>>
  readonly startsExhaustive: boolean
  readonly activeArms: ReadonlyArray<
    readonly [History.TagOf<M>, Transition<History.StateOf<M>, unknown, unknown, unknown>]
  >
  readonly drawnArms: ReadonlyArray<DrawnArm<History.TagOf<M>>>
  readonly invariants: ReadonlyArray<History.StatePredicate<M>>
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly assumptionDetails: ReadonlyArray<AssumptionSummary>
  readonly foreignImpls: ForeignImplementations | undefined
}

/**
 * `generate` and `reach` have no defect channel, so an `invariants` option a JS
 * caller passes them would be silently ignored; refuse it (their types omit it).
 */
export const refuseInvariants = (options: object | undefined, readerName: string): void => {
  if (options !== undefined && 'invariants' in options && options.invariants !== undefined) {
    throw new Error(
      `[metakit] ${readerName}: invariants are checked by Temporal.explore; this reader reports no defect`,
    )
  }
}

export const prepareExploration = <M extends History.AnyMachine>(
  machine: M,
  options: ExploreOptions<M> | undefined,
  readerName: string,
): Effect.Effect<PreparedExploration<M>, History.HistorySchemaError> => {
  const seed = options?.seed ?? 1
  if (!Number.isFinite(seed)) {
    throw new Error(`[metakit] ${readerName}: seed must be a finite number, got ${String(seed)}`)
  }
  const mode: History.HistoryMode = options?.mode ?? 'host'
  const bounds = resolveBounds(options?.bounds, readerName)

  if (options?.from !== undefined && options?.assumptions?.start !== undefined) {
    throw new Error(`[metakit] ${readerName}: cannot pass both from and assumptions.start`)
  }

  let starts: ReadonlyArray<History.StateOf<M>>
  let startsExhaustive = true
  let startAssumptionSummary: Option.Option<{
    readonly summary: string
    readonly schema: Schema.Top
    readonly exhaustive: boolean
  }> = Option.none()

  if (options?.from !== undefined) {
    if (options.from.length === 0) {
      throw new Error(`[metakit] ${readerName}: from is empty; it needs at least one state`)
    }
    const capped = options.from.slice(0, bounds.maxStarts)
    starts = capped.map((s, idx) =>
      checkedState(machine.stateSchema, s, `${readerName} from[${idx}]`),
    )
    startsExhaustive = options.from.length <= bounds.maxStarts
  } else if (options?.assumptions?.start !== undefined) {
    const startSchema = options.assumptions.start
    const drawn = drawValuesForSchema(startSchema, {
      seed,
      finiteCap: bounds.finiteCap,
      maxValues: bounds.maxStarts,
    })
    if (drawn.values.length === 0) {
      throw new Error(`[metakit] ${readerName}: assumptions.start produced no valid states`)
    }
    starts = drawn.values.map((s, idx) =>
      checkedState(
        machine.stateSchema,
        s as History.StateOf<M>,
        `${readerName} assumptions.start[${idx}]`,
      ),
    )
    startsExhaustive = drawn.exhaustive
    startAssumptionSummary = Option.some({
      summary: summarizeSchema(startSchema),
      schema: startSchema,
      exhaustive: drawn.exhaustive,
    })
  } else {
    starts = startsOf(machine, readerName)
  }

  const tagByArm = new Map<object, History.TagOf<M>>()
  for (const [tag, arm] of Object.entries(machine.transitions)) {
    tagByArm.set(arm as object, tag as History.TagOf<M>)
  }

  const activeArms: Array<
    readonly [History.TagOf<M>, Transition<History.StateOf<M>, unknown, unknown, unknown>]
  > = []
  if (options?.arms !== undefined) {
    const seenTags = new Set<string>()
    for (const arm of options.arms) {
      const tag = tagByArm.get(arm as object)
      if (tag === undefined) {
        throw new Error(
          `[metakit] ${readerName}: arm passed in options.arms is not a transition of this machine`,
        )
      }
      if (mode === 'client' && !isClientArm(arm)) {
        throw new Error(
          `[metakit] ${readerName}: arm "${tag}" is not client-callable in client mode`,
        )
      }
      if (!seenTags.has(tag)) {
        seenTags.add(tag)
        activeArms.push([tag, arm as Transition<History.StateOf<M>, unknown, unknown, unknown>])
      }
    }
  } else {
    for (const [tag, arm] of Object.entries(machine.transitions)) {
      if (mode === 'client' && !isClientArm(arm)) continue
      activeArms.push([
        tag as History.TagOf<M>,
        arm as Transition<History.StateOf<M>, unknown, unknown, unknown>,
      ])
    }
  }

  const armAssumptions = new Map<History.TagOf<M>, ArmAssumption<unknown>>()
  for (const a of options?.assumptions?.arms ?? []) {
    const tag = tagByArm.get(a.arm as object)
    if (tag === undefined) {
      throw new Error(
        `[metakit] ${readerName}: Temporal.narrow arm is not a transition of this machine`,
      )
    }
    if (armAssumptions.has(tag)) {
      throw new Error(`[metakit] ${readerName}: duplicate arm assumption for "${tag}"`)
    }
    armAssumptions.set(tag, a as ArmAssumption<unknown>)
  }

  const statePaths = Path.from(machine.stateSchema as Schema.Codec<History.StateOf<M>>)
  const invariants: Array<History.StatePredicate<M>> = []
  for (const [idx, buildInv] of (options?.invariants ?? []).entries()) {
    const expr = buildInv(statePaths)
    if (!hasOnlyCoreOps(expr.node)) {
      throw new Error(`[metakit] ${readerName}: invariant[${idx}] must use core operators only`)
    }
    invariants.push(expr)
  }

  return Effect.gen(function* () {
    try {
      History.schema(machine)
    } catch (err) {
      if (err instanceof History.HistorySchemaError) return yield* err
      throw err
    }

    const foreignSvc = yield* Effect.serviceOption(History.Foreign)
    const foreignImpls = Option.match(foreignSvc, {
      onNone: () => undefined,
      onSome: s => s.implementations,
    })

    const drawnArms: Array<DrawnArm<History.TagOf<M>>> = []
    const assumptionsObj: Record<string, string | number | boolean> = { mode }
    const assumptionDetails: Array<AssumptionSummary> = []

    if (Option.isSome(startAssumptionSummary)) {
      const s = startAssumptionSummary.value
      const schemaHash = yield* schemaFingerprint(s.schema).pipe(
        Effect.map(Option.some),
        Effect.catch(() => Effect.succeed(Option.none<Digest<'schema'>>())),
      )
      assumptionsObj.start = s.summary
      assumptionDetails.push({
        key: 'start',
        summary: s.summary,
        schemaHash,
        exhaustive: s.exhaustive,
      })
    }

    for (let i = 0; i < activeArms.length; i++) {
      const [tag, tr] = activeArms[i]!
      const drawn = yield* drawArmCandidates(
        tr as Transition<unknown, unknown, unknown, unknown>,
        tag,
        Option.fromUndefinedOr(armAssumptions.get(tag)),
        {
          seed: (seed + i * 2654435761) | 0,
          finiteCap: bounds.finiteCap,
          maxInputsPerArm: bounds.maxInputsPerArm,
        },
      )
      drawnArms.push(drawn)
      for (const detail of drawn.assumptions) {
        assumptionsObj[detail.key] = detail.summary
        assumptionDetails.push(detail)
      }
    }

    return {
      seed,
      mode,
      bounds,
      starts,
      startsExhaustive,
      activeArms,
      drawnArms,
      invariants,
      assumptions: Object.freeze(assumptionsObj),
      assumptionDetails,
      foreignImpls,
    }
  })
}

export interface BfsOutcome<M extends History.AnyMachine> {
  readonly nodes: ReadonlyArray<BfsNode<M>>
  readonly defect: Option.Option<{
    readonly start: History.StateOf<M>
    readonly commands: ReadonlyArray<History.SentCommand<M>>
    readonly claim: History.WitnessClaim<M>
  }>
  readonly startDefect: Option.Option<{
    readonly start: History.StateOf<M>
    readonly invariantIndex: number
  }>
  readonly reachedTarget: Option.Option<{
    readonly nodeIndex: number
    readonly state: History.StateOf<M>
    readonly depth: number
  }>
  readonly edgeTraces: ReadonlyArray<{
    readonly start: History.StateOf<M>
    readonly commands: ReadonlyArray<History.SentCommand<M>>
  }>
  readonly deadEndIndices: ReadonlyArray<number>
  readonly stepsEvaluated: number
  readonly maxDepthReached: number
  readonly exhausted: boolean
  readonly phaseTracker: Option.Option<PhaseTracker<M>>
  readonly redactedIds: Map<string, number>
}

/** Core bounded BFS engine shared by `explore`, `reach`, and `generate`. */
export const runBfs = <M extends History.AnyMachine>(
  machine: M,
  prep: PreparedExploration<M>,
  options?: {
    readonly target?: History.StatePredicate<M>
    readonly collectEdgeTraces?: boolean
    readonly stopOnDefect?: boolean
  },
): BfsOutcome<M> => {
  const stopOnDefect = options?.stopOnDefect ?? true
  const collectEdges = options?.collectEdgeTraces ?? false
  const readerOpts = prep.foreignImpls === undefined ? undefined : { foreign: prep.foreignImpls }
  const phaseTracker = createPhaseTracker(machine, prep.foreignImpls)
  const redactedIds = new Map<string, number>()
  const visited = new Set<string>()
  const nodes: Array<BfsNode<M>> = []
  const deadEndIndices: Array<number> = []
  const edgeTraces: Array<{
    readonly start: History.StateOf<M>
    readonly commands: ReadonlyArray<History.SentCommand<M>>
  }> = []
  const coveredArms = new Set<string>()

  let stepsEvaluated = 0
  let maxDepthReached = 0
  let hitDepthCap = false
  let hitStateCap = false
  let hitStepCap = false

  const evalFailed = (expr: History.StatePredicate<M>, state: History.StateOf<M>): boolean => {
    const val = evalNode(expr.node, state, prep.foreignImpls)
    return val === false || val === null || isRefusal(val)
  }

  for (const start of prep.starts) {
    const key = canonicalStateKey(start, redactedIds)
    if (visited.has(key)) continue
    if (visited.size >= prep.bounds.maxStates) {
      hitStateCap = true
      break
    }
    visited.add(key)
    const idx = nodes.length
    nodes.push({ parentIndex: -1, command: Option.none(), state: start, depth: 0 })

    for (let i = 0; i < prep.invariants.length; i++) {
      if (evalFailed(prep.invariants[i]!, start)) {
        return {
          nodes,
          defect: Option.none(),
          startDefect: Option.some({ start, invariantIndex: i }),
          reachedTarget: Option.none(),
          edgeTraces,
          deadEndIndices,
          stepsEvaluated,
          maxDepthReached,
          exhausted: false,
          phaseTracker,
          redactedIds,
        }
      }
    }

    if (options?.target !== undefined) {
      const hit = evalNode(options.target.node, start, prep.foreignImpls)
      if (hit === true) {
        return {
          nodes,
          defect: Option.none(),
          startDefect: Option.none(),
          reachedTarget: Option.some({ nodeIndex: idx, state: start, depth: 0 }),
          edgeTraces,
          deadEndIndices,
          stepsEvaluated,
          maxDepthReached,
          exhausted: false,
          phaseTracker,
          redactedIds,
        }
      }
    }
  }

  let head = 0
  while (head < nodes.length) {
    const nodeIndex = head++
    const node = nodes[nodeIndex]!
    if (node.depth >= prep.bounds.maxDepth) {
      hitDepthCap = true
      continue
    }

    let admittedFromNode = 0
    let truncatedExpansion = false

    for (let a = 0; a < prep.activeArms.length; a++) {
      const [tag, tr] = prep.activeArms[a]!
      const candidates = prep.drawnArms[a]!.candidates

      for (let c = 0; c < candidates.length; c++) {
        if (stepsEvaluated >= prep.bounds.maxSteps) {
          hitStepCap = true
          truncatedExpansion = true
          break
        }
        const cand = candidates[c]!
        stepsEvaluated++
        const res = runStep(
          tr,
          node.state,
          cand.input,
          ...([cand.supplied, readerOpts] as unknown as Parameters<
            typeof runStep<History.StateOf<M>, unknown, unknown, unknown>
          > extends [any, any, any, ...infer Rest]
            ? Rest
            : never),
        )

        const cmd = {
          _tag: 'Sent',
          arm: tag,
          input: cand.input,
          supplied: cand.supplied,
        } as History.SentCommand<M>

        if (Result.isFailure(res)) {
          const { why } = res.failure
          if (stopOnDefect && why._tag === 'Invalid') {
            const wire = History.whyToWire(why, machine.stateSchema.ast)
            if (Result.isSuccess(wire) && wire.success._tag === 'Invalid') {
              const base = reconstructTrace(nodes, nodeIndex)
              return {
                nodes,
                defect: Option.some({
                  start: base.start,
                  commands: [...base.commands, cmd],
                  claim: {
                    _tag: 'StateInvariant',
                    at: wire.success.at,
                    origin: wire.success.origin._tag,
                  },
                }),
                startDefect: Option.none(),
                reachedTarget: Option.none(),
                edgeTraces,
                deadEndIndices,
                stepsEvaluated,
                maxDepthReached,
                exhausted: false,
                phaseTracker,
                redactedIds,
              }
            }
          }
          continue
        }

        admittedFromNode++
        const nextState = res.success.state
        const isNewEdge = Option.match(phaseTracker, {
          onNone: () => !coveredArms.has(tag),
          onSome: tracker => tracker.record(node.state, tag, nextState),
        })
        coveredArms.add(tag)

        if (collectEdges && isNewEdge) {
          const base = reconstructTrace(nodes, nodeIndex)
          edgeTraces.push({ start: base.start, commands: [...base.commands, cmd] })
        }

        if (stopOnDefect && Option.isSome(tr.ensures)) {
          const ensVal = evalNode(
            tr.ensures.value.node,
            { state: node.state, next: nextState, input: cand.input, supplied: cand.supplied },
            prep.foreignImpls,
          )
          if (ensVal === false || ensVal === null || isRefusal(ensVal)) {
            const base = reconstructTrace(nodes, nodeIndex)
            return {
              nodes,
              defect: Option.some({
                start: base.start,
                commands: [...base.commands, cmd],
                claim: { _tag: 'Ensures', arm: tag },
              }),
              startDefect: Option.none(),
              reachedTarget: Option.none(),
              edgeTraces,
              deadEndIndices,
              stepsEvaluated,
              maxDepthReached,
              exhausted: false,
              phaseTracker,
              redactedIds,
            }
          }
        }

        if (stopOnDefect) {
          for (const inv of prep.invariants) {
            if (evalFailed(inv, nextState)) {
              const base = reconstructTrace(nodes, nodeIndex)
              return {
                nodes,
                defect: Option.some({
                  start: base.start,
                  commands: [...base.commands, cmd],
                  claim: { _tag: 'Predicate', expr: inv },
                }),
                startDefect: Option.none(),
                reachedTarget: Option.none(),
                edgeTraces,
                deadEndIndices,
                stepsEvaluated,
                maxDepthReached,
                exhausted: false,
                phaseTracker,
                redactedIds,
              }
            }
          }
        }

        const nextDepth = node.depth + 1
        if (options?.target !== undefined) {
          const hit = evalNode(options.target.node, nextState, prep.foreignImpls)
          if (hit === true) {
            const targetIdx = nodes.length
            nodes.push({
              parentIndex: nodeIndex,
              command: Option.some(cmd),
              state: nextState,
              depth: nextDepth,
            })
            if (nextDepth > maxDepthReached) maxDepthReached = nextDepth
            return {
              nodes,
              defect: Option.none(),
              startDefect: Option.none(),
              reachedTarget: Option.some({
                nodeIndex: targetIdx,
                state: nextState,
                depth: nextDepth,
              }),
              edgeTraces,
              deadEndIndices,
              stepsEvaluated,
              maxDepthReached,
              exhausted: false,
              phaseTracker,
              redactedIds,
            }
          }
        }

        const key = canonicalStateKey(nextState, redactedIds)
        if (!visited.has(key)) {
          if (visited.size >= prep.bounds.maxStates) {
            hitStateCap = true
          } else {
            visited.add(key)
            nodes.push({
              parentIndex: nodeIndex,
              command: Option.some(cmd),
              state: nextState,
              depth: nextDepth,
            })
            if (nextDepth > maxDepthReached) maxDepthReached = nextDepth
          }
        }
      }

      if (truncatedExpansion) break
    }

    if (
      !truncatedExpansion &&
      admittedFromNode === 0 &&
      deadEndIndices.length < prep.bounds.maxDeadEnds
    ) {
      deadEndIndices.push(nodeIndex)
    }
    if (hitStepCap) break
  }

  return {
    nodes,
    defect: Option.none(),
    startDefect: Option.none(),
    reachedTarget: Option.none(),
    edgeTraces,
    deadEndIndices,
    stepsEvaluated,
    maxDepthReached,
    exhausted: !hitDepthCap && !hitStateCap && !hitStepCap && prep.startsExhaustive,
    phaseTracker,
    redactedIds,
  }
}
