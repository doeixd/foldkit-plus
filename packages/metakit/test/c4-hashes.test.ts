/**
 * W4 step C4: a transition's, a function's, a derived operation's and a
 * machine's executable and contract hashes (`docs/semantics.md`,
 * "Executable and contract hashes").
 */
import { createHash } from 'node:crypto'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, type Expression } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

// The rule of `docs/semantics.md` ("Content hashes"), written again without the module.
const recompute = (tag: string, canonicalPayload: string): string =>
  `sha256:${createHash('sha256')
    .update(`[${JSON.stringify(tag)},${canonicalPayload}]`, 'utf8')
    .digest('hex')}`

const text = async (schema: Schema.Top) =>
  Result.getOrThrow(Artifact.Hash.canonical(await run(Artifact.schemaInterface(schema))))

const Counter = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})

const bumpOf = (options: { readonly step?: number; readonly ensures?: 'grows' | 'moves' } = {}) => {
  const step = options.step ?? 1
  const claim = options.ensures
  return claim === undefined
    ? Transition.make({
        state: Counter,
        input: NoInput,
        when: ({ state }) => Ord.lt(state.n, 9),
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, step))],
      })
    : Transition.make({
        state: Counter,
        input: NoInput,
        when: ({ state }) => Ord.lt(state.n, 9),
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, step))],
        ensures: ({ state, next }) =>
          claim === 'grows' ? Ord.gt(next.n, state.n) : Ord.gte(next.n, state.n),
      })
}

describe('a transition', () => {
  it('keeps its executable hash and changes its contract hash when only ensures changes', async () => {
    const [plain, grows, moves] = await run(
      Effect.forEach([bumpOf(), bumpOf({ ensures: 'grows' }), bumpOf({ ensures: 'moves' })], t =>
        Artifact.transitionHashes(t),
      ),
    )
    expect(new Set([plain!.executable, grows!.executable, moves!.executable]).size).toBe(1)
    expect(new Set([plain!.contract, grows!.contract, moves!.contract]).size).toBe(3)
  })

  it('changes both hashes when the body changes', async () => {
    const [one, two] = await run(
      Effect.forEach([bumpOf(), bumpOf({ step: 2 })], t => Artifact.transitionHashes(t)),
    )
    expect(one!.executable).not.toBe(two!.executable)
    expect(one!.contract).not.toBe(two!.contract)
  })

  it('changes only its contract hash when the input Schema a proof assumes changes', async () => {
    const narrow = Transition.make({
      state: Counter,
      input: Schema.Struct({ why: Schema.Literal('tick') }),
      when: ({ state }) => Ord.lt(state.n, 9),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const [wide, tight] = await run(
      Effect.forEach([bumpOf(), narrow], t => Artifact.transitionHashes(t)),
    )
    expect(tight!.executable).toBe(wide!.executable)
    expect(tight!.contract).not.toBe(wide!.contract)
  })

  it('writes its contract as the documented payload over the executable hash', async () => {
    const hashes = await run(Artifact.transitionHashes(bumpOf()))
    const state = await text(Counter)
    const empty = await text(NoInput)
    expect(hashes.contract).toBe(
      recompute(
        'metakit/transition-contract@1',
        `{"ensures":null,"executable":"${hashes.executable}","input":${empty},"state":${state},"supplied":${empty}}`,
      ),
    )
  })

  it('gives a bundle the executable hash, and leaves ensures out of it', async () => {
    const profile = Language.safeIntK3
    const [plain, grows] = await run(
      Effect.forEach([bumpOf(), bumpOf({ ensures: 'grows' })], t =>
        Artifact.encodeTransitionBundle(t, { profile }),
      ),
    )
    const hashes = await run(Artifact.transitionHashes(bumpOf({ ensures: 'grows' })))
    expect(grows!.fingerprint).toBe(hashes.executable)
    expect(grows).toEqual(plain)
    expect('ensures' in grows!).toBe(false)
  })
})

const clampOf = (
  options: { readonly cap?: number; readonly ensures?: 'bounded' | 'loose' } = {},
) => {
  const spec = Fn.params({ x: Schema.Int, cap: Schema.Int })
    .where(({ cap }) => Ord.gte(cap, 0))
    .returns(Schema.Int)
  const claimed =
    options.ensures === undefined
      ? spec
      : spec.ensures(({ params, result }) =>
          options.ensures === 'bounded' ? Ord.lte(result, params.cap) : Ord.lte(result, 1000),
        )
  return claimed.body(({ x, cap }) => Num.min(x, Num.add(cap, options.cap ?? 0)))
}

describe('a function', () => {
  it('keeps its executable hash and changes its contract hash when only ensures changes', async () => {
    const [plain, bounded, loose] = await run(
      Effect.forEach(
        [clampOf(), clampOf({ ensures: 'bounded' }), clampOf({ ensures: 'loose' })],
        Artifact.fnHashes,
      ),
    )
    expect(new Set([plain!.executable, bounded!.executable, loose!.executable]).size).toBe(1)
    expect(new Set([plain!.contract, bounded!.contract, loose!.contract]).size).toBe(3)
  })

  it('changes both hashes when the body changes', async () => {
    const [one, two] = await run(
      Effect.forEach([clampOf(), clampOf({ cap: 1 })], Artifact.fnHashes),
    )
    expect(one!.executable).not.toBe(two!.executable)
    expect(one!.contract).not.toBe(two!.contract)
  })

  it('writes its executable payload as documented: parameters sorted by name, result, where, body', async () => {
    const fn = clampOf()
    const INT = await text(Schema.Int)
    const tree = async (expr: Expression<never, unknown>) =>
      Result.getOrThrow(Artifact.canonicalJson(await run(Artifact.encodeExpr(expr))))
    const where = `{"artifact":${await tree(fn.whereClauses[0]!)},"calls":[],"reads":[${INT}]}`
    // `Num.min` is an `If` reading `x` and `cap` twice each.
    const body = `{"artifact":${await tree(fn.body)},"calls":[],"reads":[${Array(4).fill(INT).join(',')}]}`
    expect((await run(Artifact.fnHashes(fn))).executable).toBe(
      recompute(
        'metakit/fn@1',
        `{"body":${body},"obligations":[],"params":[["cap",${INT}],["x",${INT}]],"result":${INT},"where":[${where}]}`,
      ),
    )
  })

  it('does not depend on the order its parameters are declared in', async () => {
    const swapped = Fn.params({ cap: Schema.Int, x: Schema.Int })
      .where(({ cap }) => Ord.gte(cap, 0))
      .returns(Schema.Int)
      .body(({ x, cap }) => Num.min(x, Num.add(cap, 0)))
    const [a, b] = await run(Effect.forEach([clampOf(), swapped], Artifact.fnHashes))
    expect(b).toEqual(a)
  })
})

const scaleOf = (
  options: {
    readonly rate?: number
    readonly ensures?: boolean
    readonly claims?: boolean
  } = {},
) => {
  const spec = Fn.params({ x: Schema.Int }).returns(Schema.Int)
  const definition = (
    options.ensures === true
      ? spec.ensures(({ params, result }) => Ord.gte(result, params.x))
      : spec
  ).body(({ x }) => Num.mul(x, options.rate ?? 2))
  return Operation.derived({
    id: 'test.scale',
    version: 1,
    definition,
    args: p => [p.x],
    ...(options.claims === true ? { claims: { monotone: ['up'] } as const } : {}),
  })
}

describe('a derived operation', () => {
  it('has operationFingerprint as its executable hash', async () => {
    const op = scaleOf()
    const hashes = await run(Artifact.operationHashes(op))
    expect(hashes.executable).toBe(await run(Artifact.operationFingerprint(op)))
  })

  it.each([
    ['an ensures clause', { ensures: true }],
    ['a claim', { claims: true }],
  ] as const)('changes only its contract hash for %s', async (_, change) => {
    const [plain, claimed] = await run(
      Effect.forEach([scaleOf(), scaleOf(change)], Artifact.operationHashes),
    )
    expect(claimed!.executable).toBe(plain!.executable)
    expect(claimed!.contract).not.toBe(plain!.contract)
  })

  it('changes both hashes when the body changes', async () => {
    const [one, two] = await run(
      Effect.forEach([scaleOf(), scaleOf({ rate: 3 })], Artifact.operationHashes),
    )
    expect(one!.executable).not.toBe(two!.executable)
    expect(one!.contract).not.toBe(two!.contract)
  })
})

const Reset = Transition.make({
  state: Counter,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.n, 0)],
})

const counterOf = (
  options: {
    readonly inc?: ReturnType<typeof bumpOf>
    readonly tag?: 'Inc' | 'Up'
    readonly start?: number
  } = {},
) => {
  const inc = options.inc ?? bumpOf()
  const start = options.start === undefined ? {} : { start: { n: options.start } }
  return options.tag === 'Up'
    ? Machine.make({ state: Counter, transitions: { Up: inc, Reset }, ...start })
    : Machine.make({ state: Counter, transitions: { Inc: inc, Reset }, ...start })
}

describe('a machine', () => {
  it('is each tag with its arm executable hash, sorted by tag', async () => {
    const machine = Machine.make({ state: Counter, transitions: { Inc: bumpOf(), Reset } })
    const hashes = await run(Artifact.machineHashes(machine))
    const inc = await run(Artifact.transitionHashes(machine.transitions.Inc))
    const reset = await run(Artifact.transitionHashes(machine.transitions.Reset))
    expect(hashes.executable).toBe(
      recompute(
        'metakit/machine@1',
        `{"arms":[["Inc","${inc.executable}"],["Reset","${reset.executable}"]]}`,
      ),
    )
  })

  it('keeps its executable hash and changes its contract hash when an arm changes only ensures', async () => {
    const [plain, claimed] = await run(
      Effect.forEach([counterOf(), counterOf({ inc: bumpOf({ ensures: 'grows' }) })], m =>
        Artifact.machineHashes(m),
      ),
    )
    expect(claimed!.executable).toBe(plain!.executable)
    expect(claimed!.contract).not.toBe(plain!.contract)
  })

  it('changes only its contract hash when its start changes', async () => {
    const [zero, one] = await run(
      Effect.forEach([counterOf({ start: 0 }), counterOf({ start: 1 })], m =>
        Artifact.machineHashes(m),
      ),
    )
    expect(one!.executable).toBe(zero!.executable)
    expect(one!.contract).not.toBe(zero!.contract)
  })

  it.each([
    ['an arm body', { inc: bumpOf({ step: 2 }) }],
    ['a message tag', { tag: 'Up' }],
  ] as const)('changes both hashes when %s changes', async (_, change) => {
    const [before, after] = await run(
      Effect.forEach([counterOf(), counterOf(change)], m => Artifact.machineHashes(m)),
    )
    expect(after!.executable).not.toBe(before!.executable)
    expect(after!.contract).not.toBe(before!.contract)
  })
})

describe('goldens', () => {
  // Pinned once: a change here is a change of the canonical form, which bumps a domain's version.
  it('pins one definition of each kind', async () => {
    const machine = counterOf({ start: 0 })
    expect({
      transition: await run(Artifact.transitionHashes(bumpOf({ ensures: 'grows' }))),
      fn: await run(Artifact.fnHashes(clampOf({ ensures: 'bounded' }))),
      operation: await run(Artifact.operationHashes(scaleOf({ ensures: true, claims: true }))),
      machine: await run(Artifact.machineHashes(machine)),
    }).toEqual(GOLDEN)
  })
})

const GOLDEN = {
  transition: {
    executable: 'sha256:31fe194c7bd554a0c406599e5cfe18a0ed7b4b1a3f8ea50b65e07c75eb802cad',
    contract: 'sha256:1e610a4d51f21d5f50fbcdabf0f0c190daf4e5f9595f423007f42b8475958bb2',
  },
  fn: {
    executable: 'sha256:a8b6145e383354c68dea0e4942e9a692044553bf8035d3d726aaa3148d25e34e',
    contract: 'sha256:b6e4ae0f58e94b9dd22b737511d906903c0310c83fece9e4e9448d120cf8c77d',
  },
  operation: {
    executable: 'sha256:f8326001f8adc1270c8c7231a454ea2a17a5b9f9ee914b61113ba7fc9f49e4aa',
    contract: 'sha256:c1b1452a066e61e0f533bf567a93af3336f106d6a841ffd6477b177b9d92cf32',
  },
  machine: {
    executable: 'sha256:e45e5f974451fda84b1434ba84daff83101e93d229969c13db54341bd8b9bf02',
    contract: 'sha256:a674b674463f3b61336bcd34ea76b91e518e67ba64c635e65a3762dd61d82936',
  },
}
