/**
 * Regression and security tests for Outside Reader Review #4 — Artifact Loadables
 * (H1: recorded admission conservation + hash identity, H2: env/profile ingress
 * snapshotting, M1: deep-owned immutable admission/bundle descriptors in
 * Interpreter.load, M2: encoder/decoder structural limit parity, L1: shared DAG
 * memoization & cycle rejection in boundJson).
 */
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { coreOps } from '@doeixd/metakit/build'
import { assemble } from '../src/transitionReassemble.js'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const failOf = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))

const profile = Language.safeIntK3
const operators = Object.values(coreOps)
const NoSupplied = Schema.Struct({})

// ---------------------------------------------------------------------------
// H1: Recorded admission conservation & executable hash identity
// ---------------------------------------------------------------------------
describe('H1: recorded admission conservation across re-encoding and hash identity', () => {
  const PosInt = Schema.Int.check(Schema.isGreaterThan(0))
  const BigIntPos = Schema.Int.check(Schema.isGreaterThan(10))
  // Slot fields (`count`, `delta`) are plain `Schema.Int` (required by safeIntK3);
  // non-slot fields (`guard`, `token`, `max`) carry checked admission obligations.
  const PosState = Schema.Struct({ count: Schema.Int, guard: PosInt })
  const WeakState = Schema.Struct({ count: Schema.Int, guard: Schema.Int })
  const PosInput = Schema.Struct({ delta: Schema.Int, token: PosInt })
  const BigInput = Schema.Struct({ delta: Schema.Int, token: BigIntPos })
  const WeakInput = Schema.Struct({ delta: Schema.Int, token: Schema.Int })
  const PosSupplied = Schema.Struct({ max: PosInt })
  const WeakSupplied = Schema.Struct({ max: Schema.Int })

  const loadAndReassemble = async (
    t: Transition.Transition<
      { readonly count: number; readonly guard: number },
      { readonly delta: number; readonly token: number },
      never,
      { readonly max: number }
    >,
    liveSupplied: Schema.Codec<{ readonly max: number }> = WeakSupplied,
  ) => {
    const written = await run(Artifact.encodeLoadable(t, { profile }))
    const loaded = Result.getOrThrow(Interpreter.load(written, operators))
    return assemble({
      stateSchema: Option.some(WeakState),
      inputSchema: Option.some(WeakInput),
      suppliedSchema: Option.some(liveSupplied),
      carried: [],
      when: loaded.when,
      writes: loaded.writes,
      emits: loaded.emits,
      ensures: loaded.ensures,
      keeps: loaded.keeps,
    })
  }

  it('refuses re-encoding transitions carrying recorded input/supplied/state admission and separates their executable hashes', async () => {
    const strictPos = Transition.make({
      state: PosState,
      input: PosInput,
      supplied: { max: PosInt },
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
    })
    const strictBig = Transition.make({
      state: PosState,
      input: BigInput,
      supplied: { max: PosInt },
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
    })
    const plainWeak = Transition.make({
      state: WeakState,
      input: WeakInput,
      supplied: { max: Schema.Int },
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
    })

    const reassembledPos = await loadAndReassemble(strictPos, WeakSupplied)
    const reassembledBig = await loadAndReassemble(strictBig, WeakSupplied)

    // Reference execution of reassembledPos still enforces recorded positive input/state/supplied checks.
    expect(
      Result.isFailure(
        Transition.step(
          reassembledPos,
          { count: 1, guard: 1 },
          { delta: 1, token: -1 },
          { max: 5 },
        ),
      ),
    ).toBe(true)

    // Executable hashes MUST distinguish recorded obligations from plain weak and from each other,
    // so loadableStore cache keys can never collide across different recorded obligations.
    const [hWeak, hRecPos, hRecBig] = await Promise.all([
      run(Artifact.transitionHashes(plainWeak)),
      run(Artifact.transitionHashes(reassembledPos)),
      run(Artifact.transitionHashes(reassembledBig)),
    ])
    expect(hRecPos.executable).not.toBe(hWeak.executable)
    expect(hRecPos.executable).not.toBe(hRecBig.executable)

    // Re-encoding through encodeTransitionBundle and encodeLoadable fails closed with BundleRefusedError.
    const errBundle = await failOf(Artifact.encodeTransitionBundle(reassembledPos, { profile }))
    expect(errBundle).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: expect.arrayContaining([
        expect.objectContaining({ at: 'input', reason: 'accepts' }),
        expect.objectContaining({ at: 'supplied', reason: 'accepts' }),
        expect.objectContaining({ at: 'state', reason: 'accepts' }),
      ]),
    })

    const errLoadable = await failOf(Artifact.encodeLoadable(reassembledPos, { profile }))
    expect(errLoadable).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: expect.arrayContaining([
        expect.objectContaining({ at: 'input', reason: 'accepts' }),
      ]),
    })

    // Sanity check: plain transition with checked non-slot fields encodes fine.
    const plainPos = Transition.make({
      state: PosState,
      input: PosInput,
      supplied: { max: PosInt },
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
    })
    const okBundle = await run(Artifact.encodeTransitionBundle(plainPos, { profile }))
    expect(okBundle.profile).toBe(profile.id)
    expect(PosSupplied.ast._tag).toBe('Objects')
  })
})

// ---------------------------------------------------------------------------
// H2: Single-observation env & profile snapshotting in decodeBundle / decodeLoadable
// ---------------------------------------------------------------------------
describe('H2: single-observation env and profile snapshotting in decodeBundle and decodeLoadable', () => {
  const PosState = Schema.Struct({
    count: Schema.Int,
    guard: Schema.Int.check(Schema.isGreaterThan(0)),
  })
  const WeakState = Schema.Struct({ count: Schema.Int, guard: Schema.Int })
  const PosInput = Schema.Struct({
    delta: Schema.Int,
    token: Schema.Int.check(Schema.isGreaterThan(0)),
  })
  const WeakInput = Schema.Struct({ delta: Schema.Int, token: Schema.Int })

  const t = Transition.make({
    state: PosState,
    input: PosInput,
    apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
  })

  it('captures each bundle request before a delayed or repeated run', async () => {
    const env = { state: PosState, input: PosInput, supplied: NoSupplied }
    const expr = Expr.in(env, ({ state }) => Num.add(state.count, 1))
    const wire = await run(Artifact.encodeTransitionBundle(t, { profile }))
    const limits = { ...profile.limits }
    let reads = 0
    const options = {
      env,
      get profile() {
        reads++
        return { ...profile, limits }
      },
    }
    const requests = Effect.all([
      Artifact.encodeExprBundle(expr, options),
      Artifact.encodeTransitionBundle(t, options),
      Artifact.encodeLoadable(t, options),
      Artifact.decodeBundle(wire, options),
      Artifact.decodeLoadable(wire, options),
    ])
    limits.maxNodes = 0
    const first = await run(requests)
    const [, encoded, written, decoded, loaded] = first
    expect([encoded, written.bundle, decoded, loaded.bundle]).toEqual([wire, wire, wire, wire])
    expect(await run(requests)).toEqual(first)
    expect(reads).toBe(5)
  })

  it('uses the listed permissions even when the iterator grants more', async () => {
    const operators = profile.operators.filter(id => id !== 'num.add')
    Object.defineProperty(operators, Symbol.iterator, {
      value: () => profile.operators.values(),
    })
    const refusal = await failOf(Artifact.encodeLoadable(t, { profile: { ...profile, operators } }))
    expect(refusal).toMatchObject({ _tag: 'BundleRefusedError' })
  })

  it('rejects inherited profiles and non-plain environments', async () => {
    const inherited = { profile }
    Object.setPrototypeOf(inherited, { profile })
    Reflect.deleteProperty(inherited, 'profile')
    const env = { state: PosState }
    Object.setPrototypeOf(env, Date.prototype)
    const expr = Expr.in({ state: PosState }, ({ state }) => Num.add(state.count, 1))
    expect(await failOf(Artifact.encodeLoadable(t, inherited))).toMatchObject({
      _tag: 'ArtifactDecodeError',
    })
    expect(await failOf(Artifact.encodeExprBundle(expr, { env, profile }))).toMatchObject({
      _tag: 'ArtifactDecodeError',
    })
  })

  it('reads env.state, env.input, env.supplied, and profile at most once in decodeLoadable (no TOCTOU weakening)', async () => {
    const written = await run(Artifact.encodeLoadable(t, { profile }))
    const wireBundle = JSON.parse(JSON.stringify(written.bundle))

    let stateReads = 0
    let inputReads = 0
    let suppliedReads = 0
    let profileReads = 0

    const flippingOptions = {
      env: {
        get state() {
          stateReads++
          return stateReads === 1 ? PosState : WeakState
        },
        get input() {
          inputReads++
          return inputReads === 1 ? PosInput : WeakInput
        },
        get supplied() {
          suppliedReads++
          return NoSupplied
        },
      },
      get profile() {
        profileReads++
        return profile
      },
    }

    const received = await run(Artifact.decodeLoadable(wireBundle, flippingOptions))
    expect(stateReads).toBe(1)
    expect(inputReads).toBe(1)
    expect(suppliedReads).toBe(1)
    expect(profileReads).toBe(1)

    // Loaded step must enforce PosState and PosInput (never WeakState / WeakInput).
    const loaded = Result.getOrThrow(Interpreter.load(received, operators))
    expect(
      Result.isFailure(Transition.step(loaded, { count: 1, guard: -1 }, { delta: 1, token: 1 })),
    ).toBe(true)
    expect(
      Result.isFailure(Transition.step(loaded, { count: 1, guard: 1 }, { delta: 1, token: -1 })),
    ).toBe(true)
    expect(
      Result.isSuccess(Transition.step(loaded, { count: 1, guard: 1 }, { delta: 2, token: 1 })),
    ).toBe(true)
  })

  it('turns throwing env/profile getters into typed ArtifactDecodeError (never Die)', async () => {
    const written = await run(Artifact.encodeLoadable(t, { profile }))
    const wireBundle = JSON.parse(JSON.stringify(written.bundle))

    const throwingEnv = {
      env: {
        get state(): typeof PosState {
          throw new Error('env-state-exploded')
        },
        input: PosInput,
        supplied: NoSupplied,
      },
      profile,
    }

    const exitLoadable = await Effect.runPromiseExit(
      Artifact.decodeLoadable(wireBundle, throwingEnv),
    )
    expect(Exit.isFailure(exitLoadable)).toBe(true)
    if (Exit.isFailure(exitLoadable)) {
      expect(Cause.hasDies(exitLoadable.cause)).toBe(false)
    }
    expect(await failOf(Artifact.decodeLoadable(wireBundle, throwingEnv))).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'schema',
    })

    const exitBundle = await Effect.runPromiseExit(Artifact.decodeBundle(wireBundle, throwingEnv))
    expect(Exit.isFailure(exitBundle)).toBe(true)
    if (Exit.isFailure(exitBundle)) {
      expect(Cause.hasDies(exitBundle.cause)).toBe(false)
    }
    expect(await failOf(Artifact.decodeBundle(wireBundle, throwingEnv))).toMatchObject({
      _tag: 'ArtifactDecodeError',
      phase: 'schema',
    })
  })
})

// ---------------------------------------------------------------------------
// M1: Deep-owned immutable descriptors in Interpreter.load
// ---------------------------------------------------------------------------
describe('M1: Interpreter.load deep-clones and freezes admission checks and bundle descriptors', () => {
  const PosState = Schema.Struct({
    count: Schema.Int,
    guard: Schema.Int.check(Schema.isGreaterThan(0)),
  })
  const PosInput = Schema.Struct({
    delta: Schema.Int,
    token: Schema.Int.check(Schema.isGreaterThan(0)),
  })

  it('mutating source keeps/accepts checks and bundle literals/segments after load cannot weaken loaded admission', async () => {
    const t = Transition.make({
      state: PosState,
      input: PosInput,
      apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
    })
    const written = await run(Artifact.encodeLoadable(t, { profile }))
    const mutable = structuredClone(written) as unknown as {
      keeps: Array<{ at: Array<string>; check: Record<string, unknown> }>
      accepts: { input: [Record<string, unknown>]; supplied: [Record<string, unknown>] }
      bundle: {
        nodes: Array<Record<string, unknown>>
      }
    }

    const loaded = Result.getOrThrow(
      Interpreter.load(mutable as unknown as typeof written, operators),
    )

    // Mutate root and nested state check descriptors in place after loading.
    const stateFields = mutable.keeps[0]!.check['fields'] as Array<{
      name: string
      check: { rules: Array<unknown> }
    }>
    const guardField = stateFields.find(f => f.name === 'guard')!
    guardField.check.rules.length = 0
    mutable.keeps[0]!.check['_tag'] = 'Anything'

    // Mutate input check descriptors in place after loading.
    const inputFields = mutable.accepts.input[0]['fields'] as Array<{
      name: string
      check: { rules: Array<unknown> }
    }>
    const tokenField = inputFields.find(f => f.name === 'token')!
    tokenField.check.rules.length = 0
    mutable.accepts.input[0]['_tag'] = 'Anything'
    mutable.accepts.input.length = 0 as 1

    // Mutate a Path node's segments in the source bundle after loading.
    const pathNode = mutable.bundle.nodes.find(n => n['_tag'] === 'Path') as
      | { segments: Array<string> }
      | undefined
    if (pathNode !== undefined) pathNode.segments[0] = 'corrupted'

    // Loaded transition MUST remain unaffected by all post-load mutations.
    expect(
      Result.isFailure(Transition.step(loaded, { count: 1, guard: -5 }, { delta: 1, token: 1 })),
    ).toBe(true)
    expect(
      Result.isFailure(Transition.step(loaded, { count: 1, guard: 1 }, { delta: 1, token: -5 })),
    ).toBe(true)
    const ok = Transition.step(loaded, { count: 2, guard: 1 }, { delta: 3, token: 1 })
    expect(Result.isSuccess(ok) && ok.success.state).toEqual({ count: 5, guard: 1 })
  })
})

// ---------------------------------------------------------------------------
// M2: Encoder and decoder agree on emit-count limits
// ---------------------------------------------------------------------------
describe('M2: encodeTransitionBundle and decodeBundle enforce identical emit-count limits', () => {
  const S = Schema.Struct({ n: Schema.Int })
  const I = Schema.Struct({})
  const smallProfile = {
    ...profile,
    limits: { ...profile.limits, maxNodes: 4 },
  }

  const makeFieldlessEmits = (count: number) =>
    Transition.make({
      state: S,
      input: I,
      apply: () => [],
      emits: () => Array.from({ length: count }, (_, i) => Transition.emit(`E${i}`, {})),
    })

  it('accepts emits at maxNodes and refuses maxNodes + 1 identically in encoder and decoder', async () => {
    const atLimit = makeFieldlessEmits(4)
    const overLimit = makeFieldlessEmits(5)

    const encodedAt = await run(Artifact.encodeTransitionBundle(atLimit, { profile: smallProfile }))
    const decodedAt = await run(
      Artifact.decodeBundle(encodedAt, {
        env: { state: S, input: I, supplied: NoSupplied },
        profile: smallProfile,
      }),
    )
    expect(decodedAt._tag).toBe('Transition')

    const errEncode = await failOf(
      Artifact.encodeTransitionBundle(overLimit, { profile: smallProfile }),
    )
    expect(errEncode).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit: 4,
      actual: 5,
    })

    // Also verify default profile boundary (2048 accepted, 2049 refused at encode).
    const atDefault = await run(
      Artifact.encodeTransitionBundle(makeFieldlessEmits(2048), { profile }),
    )
    expect(atDefault.emits).toHaveLength(2048)
    const errDefault = await failOf(
      Artifact.encodeTransitionBundle(makeFieldlessEmits(2049), { profile }),
    )
    expect(errDefault).toMatchObject({
      _tag: 'ArtifactLimitError',
      kind: 'nodes',
      limit: 2048,
      actual: 2049,
    })
  })
})

// ---------------------------------------------------------------------------
// L1: Shared wire object memoization (read-once) & cycle rejection in boundJson
// ---------------------------------------------------------------------------
describe('L1: boundJson memoizes shared DAG objects (read-once), bounds DAG cost, and rejects cycles', () => {
  const Env = { state: Schema.Struct({ n: Schema.Int }) }

  it('reads getters on shared wire objects at most once in decodeBundle and decodeExpr', async () => {
    let reads = 0
    const sharedEmit = {
      get tag() {
        reads++
        return reads === 1 ? 'Tick' : 'Mutated'
      },
      fields: [],
    }
    const base = await run(
      Artifact.encodeTransitionBundle(
        Transition.make({
          state: Env.state,
          input: Schema.Struct({}),
          apply: () => [],
          emits: () => [Transition.emit('Tick', {}), Transition.emit('Tick', {})],
        }),
        { profile },
      ),
    )
    const withSharedEmits = { ...base, emits: [sharedEmit, sharedEmit] }
    const decoded = await run(
      Artifact.decodeBundle(withSharedEmits, {
        env: { state: Env.state, input: Schema.Struct({}), supplied: NoSupplied },
        profile,
      }),
    )
    expect(reads).toBe(1)
    expect(decoded._tag === 'Transition' && decoded.emits.map(e => e.tag)).toEqual(['Tick', 'Tick'])

    let litReads = 0
    const sharedLit = {
      get k() {
        litReads++
        return litReads === 1 ? 'ok' : 'flipped'
      },
    }
    const decodedExpr = await run(
      Artifact.decodeExpr(
        {
          codecVersion: Artifact.CODEC_VERSION,
          nodes: [{ _tag: 'Lit', value: [sharedLit, sharedLit] }],
        },
        { env: Env, result: Schema.Unknown },
      ),
    )
    expect(litReads).toBe(1)
    expect(Expr.evaluate(decodedExpr, { state: { n: 0 } })).toEqual([{ k: 'ok' }, { k: 'ok' }])
  })

  it('rejects cyclic wire objects with ArtifactDecodeError and bounds exponential shared DAGs in linear time', async () => {
    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    const errCycle = await failOf(
      Artifact.decodeExpr(
        { codecVersion: Artifact.CODEC_VERSION, nodes: [{ _tag: 'Lit', value: cyclic }] },
        { env: Env, result: Schema.Unknown },
      ),
    )
    expect(errCycle).toMatchObject({ _tag: 'ArtifactDecodeError', phase: 'schema' })

    // Shared DAG of depth 10 (2^10 = 1024 logical leaves, 11 objects) exceeds maxNodes: 8 via cached subtree cost.
    let dag: unknown = [0]
    for (let i = 0; i < 10; i++) dag = [dag, dag]
    const start = performance.now()
    const errDag = await failOf(
      Artifact.decodeExpr(
        { codecVersion: Artifact.CODEC_VERSION, nodes: [{ _tag: 'Lit', value: dag }] },
        { env: Env, result: Schema.Unknown, limits: { maxNodes: 8 } },
      ),
    )
    expect(errDag).toMatchObject({ _tag: 'ArtifactLimitError', kind: 'nodes', limit: 512 })
    expect(performance.now() - start).toBeLessThan(100)
  })
})
