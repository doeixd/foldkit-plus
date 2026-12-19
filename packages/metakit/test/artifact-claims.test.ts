/**
 * W12 item 38 (g): the facts an artifact or a bundle carries (each path's
 * Schema interface, a transition's input and supplied interfaces, a foreign
 * call's meaning) are checked against the receiver's Schemas and registry.
 */
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Transition } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'

const failure = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))

/** `entries` with the `read` of the path entry at `segments` replaced by `read`. */
const withRead = <E extends { readonly _tag: string }>(
  entries: ReadonlyArray<E>,
  segments: ReadonlyArray<string>,
  read: unknown,
): ReadonlyArray<E> =>
  entries.map(entry =>
    'segments' in entry && JSON.stringify(entry.segments) === JSON.stringify(segments)
      ? { ...entry, read }
      : entry,
  )

const Account = Schema.Struct({ count: Schema.Int, label: Schema.String })
const env = { row: Account }
const next = Expr.in(env, ({ row }) => Num.add(row.count, 1))
const unchecked = { _tag: 'Number', checks: [] }

describe('a decoded artifact is refused where a carried fact is not the receiver’s', () => {
  it('refuses a path whose carried interface was altered, naming the path', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(next))
    const options = { env, result: Schema.Int }
    await Effect.runPromise(Artifact.decodeExpr(wire, options))
    const altered = { ...wire, nodes: withRead(wire.nodes, ['row', 'count'], unchecked) }
    expect(await failure(Artifact.decodeExpr(altered, options))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: 'row.count',
    })
  })

  it('refuses the same artifact read against an env whose Schema there differs', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(next))
    const Wider = Schema.Struct({ count: Schema.Number, label: Schema.String })
    expect(
      await failure(Artifact.decodeExpr(wire, { env: { row: Wider }, result: Schema.Number })),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'row.count' })
  })

  it('refuses a foreign call that names a registered operation of another signature', async () => {
    const id = 'app.bump'
    const sent = Operation.define({ id, args: [Schema.Int], returns: Schema.Int })
    // Another signature of the same kinds: only what the call holds as `calls` tells them apart.
    const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
    const received = Operation.define({ id, args: [Small], returns: Schema.Int })
    const wire = await Effect.runPromise(
      Artifact.encodeExpr(Expr.in(env, ({ row }) => sent(row.count))),
    )
    const decode = (op: typeof sent | typeof received) =>
      Effect.flatMap(Artifact.registry(op), registry =>
        Artifact.decodeExpr(wire, { env, result: Schema.Int, registry }),
      )
    await Effect.runPromise(decode(sent))
    expect(await failure(decode(received))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'calls',
      at: 'app.bump@1',
    })
  })
})

const Message = Schema.Union([
  Schema.TaggedStruct('Set', { count: Schema.Int }),
  Schema.TaggedStruct('Name', { label: Schema.String }),
])
const byMessage = Expr.in({ msg: Message }, ({ msg }) =>
  Expr.matchTagsExhaustive(msg, {
    Set: ({ count }) => Num.add(count, 1),
    Name: ({ label }) => Eq.is(label, 'x'),
  }),
)

describe('a read a Match case narrows', () => {
  it('decodes to the variant’s field, so the decoded expression has the hash it was sent with', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(byMessage))
    const decoded = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: { msg: Message }, result: Schema.Unknown }),
    )
    expect(await Effect.runPromise(Artifact.fingerprint(decoded))).toBe(
      await Effect.runPromise(Artifact.fingerprint(byMessage)),
    )
  })

  it('refuses a narrowed interface claimed for a path no case narrows', async () => {
    // `n` reads `Schema.Int`, the interface of `Set`'s `count`; moved to `msg.count` outside any
    // case, it claims the variant's field where the receiver reads `count` of every message. Its
    // forms gain the position the move adds, so the entry stays well formed and only the read lies.
    const outside = Expr.in({ msg: Message, n: Schema.Int }, ({ n }) => Num.add(n, 1))
    const wire = await Effect.runPromise(Artifact.encodeExpr(outside))
    const claimed = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path'
          ? {
              ...entry,
              segments: ['msg', 'count'],
              forms: ['storage', 'exact', 'exact'] as const,
            }
          : entry,
      ),
    }
    expect(
      await failure(
        Artifact.decodeExpr(claimed, {
          env: { msg: Message, n: Schema.Int },
          result: Schema.Int,
        }),
      ),
    ).toMatchObject({ _tag: 'ArtifactClaimError', fact: 'read', at: 'msg.count' })
  })

  it('refuses a path whose forms do not count its positions', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(next))
    const moved = {
      ...wire,
      nodes: wire.nodes.map(entry =>
        entry._tag === 'Path' ? { ...entry, segments: ['row'] } : entry,
      ),
    }
    expect(
      await failure(
        Artifact.decodeExpr(moved, { env, result: Schema.Int, allowUntypedReads: true }),
      ),
    ).toMatchObject({
      _tag: 'ArtifactDecodeError',
      detail: expect.stringContaining('carries 3 forms for 2 positions'),
    })
  })
})

const Counter = Schema.Struct({ count: Schema.Int, status: Schema.String })
const By = Schema.Struct({ by: Schema.Int })
const Add = Transition.make({
  state: Counter,
  input: By,
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})
const options = {
  env: { state: Counter, input: By, supplied: Schema.Struct({}) },
  profile: Language.safeIntK3,
}

describe('a decoded bundle is refused where a carried interface is not the receiver’s', () => {
  it('refuses a path whose carried interface was altered', async () => {
    const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(Add, options))
    await Effect.runPromise(Artifact.decodeBundle(bundle, options))
    const altered = { ...bundle, nodes: withRead(bundle.nodes, ['input', 'by'], unchecked) }
    expect(await failure(Artifact.decodeBundle(altered, options))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: 'input.by',
    })
  })

  it('refuses an altered input interface', async () => {
    const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(Add, options))
    const altered = { ...bundle, input: { _tag: 'Objects', checks: [] } }
    expect(await failure(Artifact.decodeBundle(altered, options))).toMatchObject({
      _tag: 'ArtifactClaimError',
      fact: 'read',
      at: '$.input',
    })
  })
})
