/**
 * W4 step C4: a transition's, a function's, a derived operation's and a
 * machine's executable and contract hashes (`docs/semantics.md`,
 * "Executable and contract hashes").
 */
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, type Expression } from '../src/index.js'
import type * as Node from '../src/node.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'
// The rule of `docs/semantics.md` ("Content hashes"), written again without the module.
import { recompute, rootHash } from './support/nodeHash.js'

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)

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

  // W12 item 38 (f): a step refuses an input that is not of its Schema, so the executable hash covers it.
  it('changes both hashes when the input Schema its step refuses on changes', async () => {
    const narrow = Transition.make({
      state: Counter,
      input: Schema.Struct({ why: Schema.Literal('tick') }),
      when: ({ state }) => Ord.lt(state.n, 9),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const [wide, tight] = await run(
      Effect.forEach([bumpOf(), narrow], t => Artifact.transitionHashes(t)),
    )
    expect(tight!.executable).not.toBe(wide!.executable)
    expect(tight!.contract).not.toBe(wide!.contract)
  })

  // #768: the step checks the state it writes, so the executable hash covers the state Schema.
  describe('covers every Schema its step checks', () => {
    const boundedTo = (maximum: number, title = '') =>
      Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })) }).annotate({
        title,
      })
    const writeTen = (maximum: number, title?: string) =>
      Transition.make({
        state: boundedTo(maximum, title),
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.n, 10)],
      })
    const [nine, ten] = [writeTen(9), writeTen(10)]
    type Root = { readonly c: { readonly n: number } }

    it('two transitions that differ only in a state bound they never read', async () => {
      const step = (t: typeof nine) => Transition.step(t, { n: 0 }, {})
      expect(Result.isFailure(step(nine))).toBe(true)
      expect(Result.getOrThrow(step(ten)).state).toEqual({ n: 10 })
      const [a, b] = await run(Effect.forEach([nine, ten], t => Artifact.transitionHashes(t)))
      expect(a!.executable).not.toBe(b!.executable)
    })

    it('and the machines that hold them', async () => {
      const [a, b] = await run(
        Effect.forEach(
          [
            Machine.make({ state: boundedTo(9), transitions: { Set: nine } }),
            Machine.make({ state: boundedTo(10), transitions: { Set: ten } }),
          ],
          m => Artifact.machineHashes(m),
        ),
      )
      expect(a!.executable).not.toBe(b!.executable)
    })

    it('a Schema a lifted step carries at its place', async () => {
      const [a, b] = await run(
        Effect.forEach(
          [Transition.lift(Path.of<Root>().c, nine), Transition.lift(Path.of<Root>().c, ten)],
          t => Artifact.transitionHashes(t),
        ),
      )
      expect(a!.executable).not.toBe(b!.executable)
    })

    it("but not what the step does not check: a Schema's title", async () => {
      const [a, b] = await run(
        Effect.forEach([nine, writeTen(9, 'Counter')], t => Artifact.transitionHashes(t)),
      )
      expect(a!.executable).toBe(b!.executable)
    })

    it('writes a carried Schema as { at, schema } in placement order, and a missing state Schema as null', async () => {
      const lifted = Transition.lift(Path.of<Root>().c, nine)
      const hash = await run(Artifact.transitionHashes(lifted))
      const bound = await text(boundedTo(9))
      const empty = await text(NoInput)
      const part = async (node: Node.Node) =>
        rootHash(await run(Artifact.encodeExpr(Expr.fromNode<never, unknown>(node))))
      const when = await part(Path.nodeOf(lifted.when))
      const value = await part(Path.nodeOf(lifted.writes[0]!.value))
      expect(hash.executable).toBe(
        recompute(
          'metakit/transition@8',
          `{"carried":[{"at":["c"],"schema":${bound}}],"emits":[],"input":${empty},"state":null,"supplied":${empty},"when":"${when}","writes":[{"target":["c","n"],"value":"${value}","way":"set"}]}`,
        ),
      )
    })
  })

  it('writes its contract as the documented payload over the executable hash', async () => {
    const hashes = await run(Artifact.transitionHashes(bumpOf()))
    const state = await text(Counter)
    const empty = await text(NoInput)
    expect(hashes.contract).toBe(
      recompute(
        'metakit/transition-contract@2',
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
    const node = async (expr: Expression<never, unknown>) =>
      rootHash(await run(Artifact.encodeExpr(expr)))
    const where = await node(fn.whereClauses[0]!)
    const body = await node(fn.body)
    expect((await run(Artifact.fnHashes(fn))).executable).toBe(
      recompute(
        'metakit/fn@2',
        `{"body":"${body}","obligations":[],"params":[["cap",${INT}],["x",${INT}]],"result":${INT},"where":["${where}"]}`,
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
  it('is its state Schema and each tag with its arm executable hash and visibility, sorted by tag', async () => {
    const machine = Machine.make({ state: Counter, transitions: { Inc: bumpOf(), Reset } })
    const hashes = await run(Artifact.machineHashes(machine))
    const inc = await run(Artifact.transitionHashes(machine.transitions.Inc))
    const reset = await run(Artifact.transitionHashes(machine.transitions.Reset))
    expect(hashes.executable).toBe(
      recompute(
        'metakit/machine@4',
        `{"arms":[["Inc","${inc.executable}","client"],["Reset","${reset.executable}","client"]],"state":${await text(Counter)}}`,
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
