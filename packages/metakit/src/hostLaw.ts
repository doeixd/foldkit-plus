/**
 * Hosted conformance law (`hostedLaw` / `hosted`): runs a batch of `Call`s
 * against both the local reference `Host` and a target `Host<P>` in `Effect`,
 * comparing every answer with `answersAgree`, keeping `HostTransportError` in
 * the Effect error channel, and returning a typed `HostedLawReport` over
 * `Loaded` vs `Unloadable` protocol outcomes.
 */
import { Context, Effect, Match } from 'effect'
import type { ArtifactLimits } from './artifactLimits.js'
import { claimOf, passes } from './comparedCases.js'
import {
  answersAgree,
  BATCH_PROTOCOL_VERSION,
  decodeBatchResponse,
  encodeBatchResponse,
  HostTransportError,
  inProcessHost,
  type Answer,
  type BatchRequest,
  type BatchResponse,
  type CallEntry,
  type Host,
  type InProcessProgram,
  type UnloadableReason,
} from './hostBatch.js'

/**
 * Ambient reference host used by `hostedLaw` when no explicit `referenceHost`
 * is passed. Defaults to `inProcessHost()` and can be overridden with
 * `Layer.succeed(ReferenceHost, ...)`.
 */
export const ReferenceHost = Context.Reference<Host<InProcessProgram>>('metakit/ReferenceHost', {
  defaultValue: () => inProcessHost(),
})

/** One call whose target answer disagreed with the reference evaluator. */
interface HostedDivergence {
  readonly id: string
  readonly expected: Answer
  readonly actual: Answer
}

/** Per-call protocol ID mismatch reported when a `Loaded` response violates call-ID bijection. */
type ProtocolIdIssue =
  | { readonly _tag: 'MissingId'; readonly id: string }
  | { readonly _tag: 'DuplicateId'; readonly id: string }
  | { readonly _tag: 'UnknownId'; readonly id: string }

/** Result when the target host loaded the program and returned per-call answers. */
interface LoadedReport {
  readonly _tag: 'Loaded'
  readonly hostId: string
  readonly identity: string
  /** True when every call was compared and agreed, and no ID protocol issues occurred. */
  readonly ok: boolean
  readonly checked: number
  readonly agreed: ReadonlyArray<string>
  readonly diverged: ReadonlyArray<HostedDivergence>
  readonly protocolIssues: ReadonlyArray<ProtocolIdIssue>
}

/** Result when the target host rejected the whole batch as `Unloadable`. */
interface UnloadableReport {
  readonly _tag: 'Unloadable'
  readonly hostId: string
  readonly identity: string
  /** True only when `allowUnloadable` was set and declined count stays within `maxDeclined`. */
  readonly ok: boolean
  readonly checked: 0
  readonly expectedDeclined: number
  readonly reasons: ReadonlyArray<UnloadableReason>
}

/** Typed outcome of `hostedLaw`, separating `Loaded` comparisons from whole-batch `Unloadable` responses. */
export type HostedLawReport = LoadedReport | UnloadableReport

/** Exhaustive matcher over `HostedLawReport`. */
export const matchReport = <A, B = A>(
  report: HostedLawReport,
  cases: {
    readonly Loaded: (report: LoadedReport) => A
    readonly Unloadable: (report: UnloadableReport) => B
  },
) => Match.valueTags(report, cases)

/** Specification for checking a target `Host<P>` against the local reference evaluators. */
export interface HostedLawSpec<P> {
  readonly host: Host<P>
  readonly program: P
  readonly referenceProgram: InProcessProgram
  readonly identity: string
  readonly calls: ReadonlyArray<CallEntry>
  /** Optional custom reference host (defaults to the ambient `ReferenceHost`). */
  readonly referenceHost?: Host<InProcessProgram> | undefined
  /**
   * When true, a whole-batch `Unloadable` response from the target host is
   * treated as an expected decline (`ok: true`) rather than a failure.
   * Defaults to false so advertised-supported programs fail on `Unloadable`.
   */
  readonly allowUnloadable?: boolean | undefined
  /** Optional upper bound on `expectedDeclined` when `allowUnloadable` is true. */
  readonly maxDeclined?: number | undefined
  /** Resource limits applied to both responses before comparison. */
  readonly limits?: Partial<ArtifactLimits> | undefined
}

const executeHostedLaw = <P>(
  host: Host<P>,
  referenceHost: Host<InProcessProgram>,
  spec: Omit<HostedLawSpec<P>, 'host' | 'referenceHost'>,
): Effect.Effect<HostedLawReport, HostTransportError> =>
  Effect.gen(function* () {
    const claim = claimOf(spec.calls)
    const calls = claim.parts
    if (calls.length === 0) {
      return yield* Effect.fail(
        new HostTransportError({ detail: 'hostedLaw requires at least one call' }),
      )
    }
    const requestIds = new Set<string>()
    for (const entry of calls) {
      if (requestIds.has(entry.id)) {
        return yield* Effect.fail(
          new HostTransportError({ detail: `duplicate call id "${entry.id}" in hostedLaw spec` }),
        )
      }
      requestIds.add(entry.id)
    }

    const refRequest: BatchRequest<InProcessProgram> = {
      version: BATCH_PROTOCOL_VERSION,
      identity: spec.identity,
      program: spec.referenceProgram,
      calls,
    }
    const targetRequest: BatchRequest<P> = {
      version: BATCH_PROTOCOL_VERSION,
      identity: spec.identity,
      program: spec.program,
      calls,
    }

    // Compare what the codec carries on both sides, even for an in-process host.
    const roundTrip = (response: BatchResponse) =>
      Effect.flatMap(encodeBatchResponse(response, spec.limits), encoded =>
        decodeBatchResponse(encoded, spec.limits),
      )
    const refResponse = yield* Effect.flatMap(referenceHost.runBatch(refRequest), roundTrip)
    const expectedById = yield* Match.valueTags(refResponse, {
      Unloadable: ({ reasons }) =>
        Effect.fail(
          new HostTransportError({
            detail: `reference host "${referenceHost.id}" returned Unloadable: ${reasons
              .map(r => `${r.code}: ${r.detail}`)
              .join('; ')}`,
          }),
        ),
      Loaded: ({ answers }) => {
        const map = new Map<string, Answer>()
        for (const entry of answers) {
          if (map.has(entry.id)) {
            return Effect.fail(
              new HostTransportError({
                detail: `reference host "${referenceHost.id}" returned duplicate answer id "${entry.id}"`,
              }),
            )
          }
          map.set(entry.id, entry.answer)
        }
        return Effect.succeed(map)
      },
    })

    // A call the reference left out would be compared with nothing, and its absence from both unseen.
    const unanswered = calls.find(({ id }) => !expectedById.has(id))
    if (unanswered !== undefined) {
      return yield* Effect.fail(
        new HostTransportError({
          detail: `reference host "${referenceHost.id}" gave no answer to call "${unanswered.id}"`,
        }),
      )
    }

    const targetResponse = yield* Effect.flatMap(host.runBatch(targetRequest), roundTrip)

    return Match.valueTags(targetResponse, {
      Unloadable: ({ reasons }): UnloadableReport => {
        const allowed = spec.allowUnloadable === true
        const expectedDeclined = allowed ? calls.length : 0
        const withinCeiling = spec.maxDeclined === undefined || expectedDeclined <= spec.maxDeclined
        return Object.freeze({
          _tag: 'Unloadable',
          hostId: host.id,
          identity: spec.identity,
          ok: allowed && withinCeiling,
          checked: 0,
          expectedDeclined,
          reasons: Object.freeze([...reasons]),
        })
      },
      Loaded: ({ answers }): LoadedReport => {
        const agreed: Array<string> = []
        const diverged: Array<HostedDivergence> = []
        const protocolIssues: Array<ProtocolIdIssue> = []
        const seen = new Set<string>()
        const placeOf = new Map(calls.map(({ id }, at) => [id, at] as const))

        for (const entry of answers) {
          if (seen.has(entry.id)) {
            protocolIssues.push(Object.freeze({ _tag: 'DuplicateId', id: entry.id }))
            continue
          }
          seen.add(entry.id)

          const at = placeOf.get(entry.id)
          const expected = expectedById.get(entry.id)
          if (at === undefined || expected === undefined) {
            protocolIssues.push(Object.freeze({ _tag: 'UnknownId', id: entry.id }))
            continue
          }

          claim.compared(at)
          if (answersAgree(expected, entry.answer)) {
            agreed.push(entry.id)
          } else {
            diverged.push(Object.freeze({ id: entry.id, expected, actual: entry.answer }))
          }
        }

        for (const id of expectedById.keys()) {
          if (!seen.has(id)) {
            protocolIssues.push(Object.freeze({ _tag: 'MissingId', id }))
          }
        }

        return Object.freeze({
          _tag: 'Loaded',
          hostId: host.id,
          identity: spec.identity,
          ok: passes([...diverged, ...protocolIssues], [claim]),
          checked: agreed.length + diverged.length,
          agreed: Object.freeze(agreed),
          diverged: Object.freeze(diverged),
          protocolIssues: Object.freeze(protocolIssues),
        })
      },
    })
  })

/**
 * Run a batch of calls on both the reference host and `spec.host`, comparing
 * every answer with `answersAgree`. Transport failures remain in the Effect
 * error channel (`HostTransportError`); protocol outcomes (`Loaded` vs
 * `Unloadable`) are returned in `HostedLawReport`.
 */
export const hostedLaw = <P>(
  spec: HostedLawSpec<P>,
): Effect.Effect<HostedLawReport, HostTransportError> =>
  Effect.gen(function* () {
    const referenceHost =
      spec.referenceHost !== undefined ? spec.referenceHost : yield* Effect.service(ReferenceHost)
    return yield* executeHostedLaw(spec.host, referenceHost, spec)
  })

/**
 * Variant of `hostedLaw` whose target `Host<P>` is resolved from an Effect
 * (for example `Effect.service(MyHostService)`), preserving its environment `R`.
 */
export const hostedLawWith = <P, R>(
  spec: Omit<HostedLawSpec<P>, 'host'> & {
    readonly host: Effect.Effect<Host<P>, HostTransportError, R>
  },
): Effect.Effect<HostedLawReport, HostTransportError, R> =>
  Effect.gen(function* () {
    const host = yield* spec.host
    const referenceHost =
      spec.referenceHost !== undefined ? spec.referenceHost : yield* Effect.service(ReferenceHost)
    return yield* executeHostedLaw(host, referenceHost, spec)
  })

/** Alias matching `Law.hosted` naming. */
export const hosted = hostedLaw
