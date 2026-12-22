/**
 * In-process JavaScript `Host` (`jsHost`) implementing `hostBatch.ts` over
 * bounded `WireValue` codecs for portable expression and transition bundles,
 * backed by a sealed `targetTable` support matrix and wired to `hostedLaw`.
 */
import { Context, Effect, Layer, Match, Option, Result, type Schema } from 'effect'
import { boundStrings, measureTable, tableHashes, tableProblem } from './artifactEntry.js'
import { DEFAULT_LIMITS, type ArtifactLimits } from './artifactLimits.js'
import { CODEC_VERSION, type ArtifactEntry } from './artifactSchema.js'
import { checkArity, copyLiteral } from './artifactWire.js'
import { coreOps, isCoreOpId, wrap } from './build.js'
import { transitionBundleHash } from './bundle.js'
import { PortableBundle, type PortableTransitionBundle } from './bundleSchema.js'
import {
  BATCH_PROTOCOL_VERSION,
  decodeBatchRequest,
  decodeBatchResponse,
  encodeBatchRequest,
  encodeBatchResponse,
  refusedToAnswer,
  type Answer,
  type BatchRequest,
  type BatchResponse,
  type Call,
  type Host,
  type HostTransportError,
  type UnloadableCode,
  type UnloadableReason,
} from './hostBatch.js'
import { hostedLaw, hostedLawWith, type HostedLawReport, type HostedLawSpec } from './hostLaw.js'
import { load } from './interpreterLoad.js'
import {
  readiness,
  safeIntK3,
  type ProfileNode,
  type ReadinessProfile,
  type ReadinessReport,
} from './languageReadiness.js'
import * as Node from './node.js'
import { evalNode } from './ops/eval.js'
import type { Expr } from './path.js'
import {
  Row,
  supportMatrix,
  Table,
  tableIdentity,
  type SealedTable,
  type SupportMatrix,
  type TableIdentity,
} from './targetTable.js'
import { assemble } from './transitionReassemble.js'
import { stepObserved } from './transitionObserve.js'
import type { Accepts, Transition } from './transitionShape.js'
import { Check } from './valueCheck.js'

const DEFAULT_HOST_ID = 'metakit/js-bundle-host'
const SUPPORTED_WRITES: ReadonlyArray<'set' | 'add'> = Object.freeze(['set', 'add'])
const ALL_CORE_OP_IDS: ReadonlyArray<Node.CoreOpId> = Object.freeze(
  Object.keys(coreOps) as ReadonlyArray<Node.CoreOpId>,
)
const UNBOUNDED_COPY = { node: () => Effect.void, string: () => Effect.void }

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Transition is invariant in State
type AnyTransition = Transition<any, any, any, any>
type JsOpRowMap = Readonly<Record<Node.CoreOpId, Node.Op>>

/** Optional Schemas for full `Input`, `Supplied`, and `Written` checks on transition bundles. */
interface JsHostSchemas {
  readonly state: Schema.Codec<unknown, unknown, unknown, unknown>
  readonly input: Schema.Codec<unknown, unknown, unknown, unknown>
  readonly supplied: Schema.Codec<unknown, unknown, unknown, unknown>
}

/** Configuration for `jsHost`. */
interface JsHostOptions {
  readonly id?: string | undefined
  readonly profile?: ReadinessProfile | undefined
  readonly limits?: Partial<ArtifactLimits> | undefined
  readonly expectedIdentity?: string | undefined
  readonly requireIdentityMatch?: boolean | undefined
  readonly wireRoundTrip?: boolean | undefined
  readonly schemas?: JsHostSchemas | undefined
  readonly accepts?: Accepts | undefined
}

/** Static capability report derived from the host's sealed operator table and profile. */
interface JsHostSupportReport {
  readonly hostId: string
  readonly profile: ReadinessProfile
  readonly matrix: SupportMatrix<Node.CoreOpId>
  readonly tableIdentity: TableIdentity<Node.CoreOpId>
  readonly nodes: ReadonlyArray<ProfileNode>
  readonly writes: ReadonlyArray<'set' | 'add'>
  readonly limits: ArtifactLimits
}

/** In-process JS bundle host implementing `Host<PortableBundle>` plus wire and support inspection. */
interface JsHost extends Host<PortableBundle> {
  readonly profile: ReadinessProfile
  readonly supportReport: JsHostSupportReport
  readonly runWireBatch: (raw: unknown) => Effect.Effect<BatchResponse, HostTransportError>
  readonly checkExpr: (expr: Expr<never, unknown>) => ReadinessReport
}

const resolveLimits = (p: ReadinessProfile, o?: Partial<ArtifactLimits>): ArtifactLimits => ({
  maxDepth: o?.maxDepth ?? p.limits.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  maxNodes: o?.maxNodes ?? p.limits.maxNodes ?? DEFAULT_LIMITS.maxNodes,
  maxStringLength: o?.maxStringLength ?? p.limits.maxStringLength ?? DEFAULT_LIMITS.maxStringLength,
})

/** Build the sealed core-operator table for `profile` (`Row.lower` for admitted ops, `Row.refuse` for others). */
export const buildJsHostTable = (
  profile: ReadinessProfile = safeIntK3,
): SealedTable<Node.CoreOpId, JsOpRowMap> => {
  const admitted = new Set<Node.CoreOpId>(profile.operators)
  const rows: Record<string, Row.Row<Node.Op>> = {}
  for (const opId of ALL_CORE_OP_IDS) {
    rows[opId] = admitted.has(opId)
      ? Row.lower(coreOps[opId], `js-host.${opId}@1`)
      : Row.refuse(`operator "${opId}" outside ${profile.id}`, `include ${opId}`)
  }
  return Table.uniform<Node.CoreOpId, Node.Op>(ALL_CORE_OP_IDS)
    .add(rows as { readonly [K in Node.CoreOpId]: Row.Row<Node.Op> })
    .seal()
}

/** Derive the static support report for a JS host configuration without executing any bundle. */
export const jsHostSupportReport = (
  options?: Pick<JsHostOptions, 'id' | 'profile' | 'limits'>,
): JsHostSupportReport => {
  const profile = options?.profile ?? safeIntK3
  const table = buildJsHostTable(profile)
  return Object.freeze({
    hostId: options?.id ?? DEFAULT_HOST_ID,
    profile,
    matrix: supportMatrix(table),
    tableIdentity: tableIdentity(table),
    nodes: Object.freeze([...profile.nodes]),
    writes: SUPPORTED_WRITES,
    limits: Object.freeze(resolveLimits(profile, options?.limits)),
  })
}

const unloadable = (reasons: ReadonlyArray<UnloadableReason>): BatchResponse => ({
  _tag: 'Unloadable',
  version: BATCH_PROTOCOL_VERSION,
  reasons,
})
const oneReason = (code: UnloadableCode, detail: string): BatchResponse =>
  unloadable([{ code, detail }])
const failReason = (code: UnloadableCode, detail: string) =>
  Effect.fail<UnloadableReason>({ code, detail })
const crashed = (detail: string): Answer => ({ _tag: 'Crashed', detail })
const toWireJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

const rootsOfBundle = (bundle: PortableBundle): ReadonlyArray<number> =>
  Match.valueTags(bundle, {
    Expr: ({ node }) => [node],
    Transition: ({ when, writes, emits }) => [
      when,
      ...writes.map(w => w.value),
      ...emits.flatMap(e => [
        ...(e.when === undefined ? [] : [e.when]),
        ...e.fields.map(([, i]) => i),
      ]),
    ],
  })

const fingerprintOfBundle = (
  bundle: PortableBundle,
  hashes: ReadonlyArray<string>,
): Effect.Effect<string, UnloadableReason> =>
  Match.valueTags(bundle, {
    Expr: ({ node }) => Effect.succeed(hashes[node]!),
    Transition: t =>
      transitionBundleHash(t, hashes).pipe(
        Effect.mapError(e => ({ code: 'malformed-request' as const, detail: String(e) })),
      ),
  })

const callMatchesBundle = (bundle: PortableBundle, call: Call): boolean =>
  Match.valueTags(call, {
    Expr: () => Match.valueTags(bundle, { Expr: () => true, Transition: () => false }),
    Step: () => Match.valueTags(bundle, { Expr: () => false, Transition: () => true }),
    Machine: () => false,
  })

const rebuildNodes = (
  entries: ReadonlyArray<ArtifactEntry>,
  profile: ReadinessProfile,
  table: SealedTable<Node.CoreOpId, JsOpRowMap>,
): Effect.Effect<ReadonlyArray<Node.Node>, UnloadableReason> =>
  Effect.gen(function* () {
    const allowedNodes = new Set<string>(profile.nodes)
    const live: Array<Node.Node> = []
    const at = (i: number) => live[i]!

    for (const [i, entry] of entries.entries()) {
      if (!allowedNodes.has(entry._tag)) {
        return yield* failReason(
          'unsupported-program',
          `node ${i} (${entry._tag}) outside ${profile.id}`,
        )
      }
      const rebuilt: Node.Node = yield* Match.valueTags(entry, {
        Lit: ({ value }) =>
          copyLiteral(value, 0, UNBOUNDED_COPY).pipe(
            Effect.map(v => Node.Lit({ value: v })),
            Effect.mapError(e => ({
              code: 'malformed-request' as const,
              detail: `node ${i}: ${String(e)}`,
            })),
          ),
        Path: ({ segments, bound, forms }) =>
          bound !== undefined
            ? failReason('unsupported-program', `node ${i} reads a fold element`)
            : Effect.succeed(Node.Path({ segments, ast: Option.none(), ...(forms && { forms }) })),
        Call: ({ op, args }) =>
          Match.valueTags(op, {
            Foreign: ({ id, version }) =>
              failReason('unsupported-program', `node ${i} foreign op "${id}@${version}"`),
            Core: ({ id }) => {
              if (!isCoreOpId(id))
                return failReason('unsupported-program', `node ${i} unknown op "${id}"`)
              return Row.match(table.get(id), {
                Refuse: ({ reason }) => failReason('unsupported-program', `node ${i}: ${reason}`),
                Lower: ({ lower: resolved }) => {
                  const children = args.map(at)
                  return checkArity(resolved, children).pipe(
                    Effect.as(Node.Call({ op: resolved, args: children })),
                    Effect.mapError(e => ({
                      code: 'malformed-request' as const,
                      detail: `node ${i}: ${e.detail}`,
                    })),
                  )
                },
              })
            },
          }),
        If: ({ cond, then: t, otherwise }) =>
          Effect.succeed(Node.If({ cond: at(cond), then: at(t), otherwise: at(otherwise) })),
        Match: ({ on, cases, otherwise }) =>
          Effect.succeed(
            Node.Match({
              on: at(on),
              cases: cases.map(([label, arm]) => [label, at(arm)] as const),
              otherwise: otherwise === undefined ? Option.none() : Option.some(at(otherwise)),
            }),
          ),
        Rows: () => failReason('unsupported-program', `node ${i} (Rows) outside ${profile.id}`),
      })
      live.push(rebuilt)
    }
    return live
  })

const buildTransition = (
  bundle: PortableTransitionBundle,
  live: ReadonlyArray<Node.Node>,
  supportedOps: ReadonlyArray<Node.Op>,
  options?: JsHostOptions,
): Result.Result<AnyTransition, UnloadableReason> => {
  if (options?.schemas !== undefined) {
    const { state, input, supplied } = options.schemas
    const at = (i: number) => live[i]!
    return Result.succeed(
      assemble({
        stateSchema: Option.some(state),
        inputSchema: Option.some(input),
        suppliedSchema: Option.some(supplied),
        carried: [],
        when: wrap(at(bundle.when)),
        writes: bundle.writes.map(w => ({
          _tag: 'WriteEquation' as const,
          target: w.target,
          value: wrap(at(w.value)),
        })),
        emits: bundle.emits.map(e => ({
          tag: e.tag,
          when: e.when === undefined ? Option.none() : Option.some(at(e.when)),
          fields: e.fields.map(([name, i]) => [name, at(i)] as const),
        })),
        ensures: Option.none(),
      }),
    )
  }
  const accepts: Accepts = options?.accepts ?? {
    input: Check.Anything(),
    supplied: Check.Anything(),
  }
  // With no Schemas the host admits any plain state; each write's `absence` comes in the bundle.
  return Result.mapError(
    load({ bundle, accepts, keeps: [{ at: [], check: Check.Anything() }] }, supportedOps),
    m => ({
      code: 'unsupported-program' as const,
      detail: m.message,
    }),
  )
}

type PreparedProgram =
  | { readonly _tag: 'Expr'; readonly root: Node.Node }
  | { readonly _tag: 'Transition'; readonly transition: AnyTransition }

const executePrepared = (program: PreparedProgram, call: Call): Answer => {
  try {
    return Match.valueTags(call, {
      Expr: ({ env }): Answer =>
        Match.valueTags(program, {
          Expr: ({ root }): Answer => {
            const out = evalNode(root, env)
            return Node.isRefusal(out)
              ? {
                  _tag: 'Refused',
                  reason: out.reason,
                  stage: Option.none(),
                  place: [out.at],
                  origin: Option.none(),
                  detail: out.detail,
                }
              : { _tag: 'Value', value: out }
          },
          Transition: () => crashed('program is not an Expr'),
        }),
      Step: ({ state, input, supplied }): Answer =>
        Match.valueTags(program, {
          Transition: ({ transition }): Answer => {
            const stepped = stepObserved(transition, state, input, supplied)
            return Result.isSuccess(stepped)
              ? {
                  _tag: 'Stepped',
                  state: stepped.success.state,
                  emitted: stepped.success.emitted,
                  writes: stepped.success.writes,
                }
              : refusedToAnswer(stepped.failure)
          },
          Expr: () => crashed('program is not a Transition'),
        }),
      Machine: () => crashed('Machine calls are not supported by JsHost'),
    })
  } catch (error) {
    return crashed(error instanceof Error ? error.message : String(error))
  }
}

const admitAndRun = (
  request: BatchRequest<PortableBundle>,
  profile: ReadinessProfile,
  limits: ArtifactLimits,
  table: SealedTable<Node.CoreOpId, JsOpRowMap>,
  supportedOps: ReadonlyArray<Node.Op>,
  options?: JsHostOptions,
): Effect.Effect<BatchResponse> =>
  Effect.gen(function* () {
    if (options?.expectedIdentity !== undefined && request.identity !== options.expectedIdentity) {
      return oneReason(
        'identity-mismatch',
        `expected "${options.expectedIdentity}", got "${request.identity}"`,
      )
    }
    const bundle = request.program
    if (bundle.codecVersion !== CODEC_VERSION) {
      return oneReason('version-mismatch', `expected codecVersion ${CODEC_VERSION}`)
    }
    if (bundle.profile !== profile.id) {
      return oneReason(
        'runtime-contract-mismatch',
        `expected profile "${profile.id}", got "${bundle.profile}"`,
      )
    }
    const problem = tableProblem(bundle.nodes, rootsOfBundle(bundle))
    if (problem !== undefined) return oneReason('malformed-request', problem)

    const boundsErr = yield* boundStrings(bundle.nodes, limits.maxStringLength).pipe(
      Effect.andThen(measureTable(bundle.nodes, limits)),
      Effect.as<Option.Option<UnloadableReason>>(Option.none()),
      Effect.catchTag('ArtifactLimitError', e =>
        Effect.succeed(
          Option.some<UnloadableReason>({
            code: 'limit-exceeded',
            detail: `${e.kind}: ${e.actual} > ${e.limit}`,
          }),
        ),
      ),
    )
    if (Option.isSome(boundsErr)) return unloadable([boundsErr.value])

    const hashes = tableHashes(bundle.nodes)
    if (Result.isFailure(hashes)) return oneReason('malformed-request', hashes.failure.detail)
    const recomputed = yield* fingerprintOfBundle(bundle, hashes.success).pipe(Effect.result)
    if (Result.isFailure(recomputed)) return unloadable([recomputed.failure])
    if (recomputed.success !== bundle.fingerprint) {
      return oneReason(
        'identity-mismatch',
        `fingerprint "${bundle.fingerprint}" != "${recomputed.success}"`,
      )
    }
    if (options?.requireIdentityMatch === true && request.identity !== bundle.fingerprint) {
      return oneReason(
        'identity-mismatch',
        `identity "${request.identity}" != "${bundle.fingerprint}"`,
      )
    }

    const seenIds = new Set<string>()
    for (const entry of request.calls) {
      if (seenIds.has(entry.id))
        return oneReason('malformed-request', `duplicate call id "${entry.id}"`)
      seenIds.add(entry.id)
      if (!callMatchesBundle(bundle, entry.call)) {
        return oneReason(
          'unsupported-program',
          `call "${entry.id}" (${entry.call._tag}) mismatches ${bundle._tag}`,
        )
      }
    }

    const liveResult = yield* rebuildNodes(bundle.nodes, profile, table).pipe(Effect.result)
    if (Result.isFailure(liveResult)) return unloadable([liveResult.failure])

    const prepared = Match.valueTags(bundle, {
      Expr: b =>
        Result.succeed<PreparedProgram>({ _tag: 'Expr', root: liveResult.success[b.node]! }),
      Transition: b =>
        Result.map(
          buildTransition(b, liveResult.success, supportedOps, options),
          (transition): PreparedProgram => ({
            _tag: 'Transition',
            transition,
          }),
        ),
    })
    if (Result.isFailure(prepared)) return unloadable([prepared.failure])

    return {
      _tag: 'Loaded',
      version: BATCH_PROTOCOL_VERSION,
      answers: request.calls.map(e => ({
        id: e.id,
        answer: executePrepared(prepared.success, e.call),
      })),
    }
  })

/** Create an in-process JS `Host` executing portable bundles over `hostBatch` and `WireValue`. */
export const jsHost = (options?: JsHostOptions): JsHost => {
  const hostId = options?.id ?? DEFAULT_HOST_ID
  const profile = options?.profile ?? safeIntK3
  const limits = resolveLimits(profile, options?.limits)
  const table = buildJsHostTable(profile)
  const matrix = supportMatrix(table)
  const supportedOps = matrix.supported.map(opId => coreOps[opId])
  const roundTrip = options?.wireRoundTrip !== false

  const report: JsHostSupportReport = Object.freeze({
    hostId,
    profile,
    matrix,
    tableIdentity: tableIdentity(table),
    nodes: Object.freeze([...profile.nodes]),
    writes: SUPPORTED_WRITES,
    limits: Object.freeze(limits),
  })

  const executeAndWrap = (
    request: BatchRequest<PortableBundle>,
  ): Effect.Effect<BatchResponse, HostTransportError> =>
    Effect.gen(function* () {
      const response = yield* admitAndRun(request, profile, limits, table, supportedOps, options)
      if (!roundTrip) return response
      const encoded = yield* encodeBatchResponse(response, limits)
      return yield* decodeBatchResponse(toWireJson(encoded), limits)
    })

  return {
    id: hostId,
    profile,
    supportReport: report,
    checkExpr: expr => readiness(expr, profile),
    runBatch: request =>
      Effect.gen(function* () {
        if (request.version !== BATCH_PROTOCOL_VERSION) {
          return oneReason('version-mismatch', `expected version ${BATCH_PROTOCOL_VERSION}`)
        }
        const effective = roundTrip
          ? yield* encodeBatchRequest(PortableBundle, request, limits).pipe(
              Effect.flatMap(enc => decodeBatchRequest(PortableBundle, toWireJson(enc), limits)),
            )
          : request
        return yield* executeAndWrap(effective)
      }),
    runWireBatch: raw =>
      decodeBatchRequest(PortableBundle, raw, limits).pipe(Effect.flatMap(executeAndWrap)),
  }
}

/** Effect service tag providing a `JsHost` for `hostedLawWith` and `verifyJsHostWith`. */
export class JsHostService extends Context.Service<JsHostService, JsHost>()('metakit/JsHost') {}

/** Construct an Effect `Layer` supplying `JsHostService`. */
export const jsHostLayer = (options?: JsHostOptions): Layer.Layer<JsHostService> =>
  Layer.succeed(JsHostService, jsHost(options))

/** Run `hostedLaw` against `jsHost` (or a custom `Host<PortableBundle>`) for a portable bundle. */
export const verifyJsHost = (
  spec: Omit<HostedLawSpec<PortableBundle>, 'host'> & {
    readonly host?: Host<PortableBundle> | undefined
    readonly hostOptions?: JsHostOptions | undefined
  },
): Effect.Effect<HostedLawReport, HostTransportError> =>
  hostedLaw({ ...spec, host: spec.host ?? jsHost(spec.hostOptions) })

/** Run `hostedLawWith` resolving the target host from `JsHostService` in the Effect environment. */
export const verifyJsHostWith = (
  spec: Omit<HostedLawSpec<PortableBundle>, 'host'>,
): Effect.Effect<HostedLawReport, HostTransportError, JsHostService> =>
  hostedLawWith({ ...spec, host: Effect.service(JsHostService) })
