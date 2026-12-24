/**
 * Companion to EvidenceCache.tla. A cache hit skips solving, so it cannot
 * itself replay a witness. Two requests can miss before either finishes.
 * Tooling combines their evidence when both reports are available.
 */
import { Deferred, Effect, Fiber, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Ord, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Tooling from '@doeixd/metakit/tooling'
import { verify } from '@doeixd/metakit/tooling/verify'

const arm = (claims: ReadonlyArray<Tooling.ObligationClaim>) => {
  const arms = claims.filter(c => c.claim.startsWith('arm:'))
  expect(arms).toHaveLength(1)
  return arms[0]!
}

it('a replayed counterexample outranks a reused proof for the same machine arm in either order', async () => {
  const state = Schema.Struct({ x: Schema.Int })
  const Keep = Transition.make({
    state,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.x, state.x)],
    ensures: ({ next }) => Ord.gte(next.x, 0),
  })
  const refs = Kit.refs('Evidence', { machine: Machine.make({ state, transitions: { Keep } }) })
  const index = await Effect.runPromise(
    Tooling.makeIndex([Tooling.Definition.machine(refs.machine)]),
  )
  await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* Artifact.EvidenceStore
      const reads: Array<string> = []
      const started = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const real = yield* Prove.Solver
      let solves = 0
      const check = verify(index).pipe(
        Effect.provideService(Artifact.EvidenceStore, {
          ...store,
          get: key => {
            reads.push(key)
            return store.get(key)
          },
        }),
        Effect.provideService(Prove.Solver, {
          name: 'fault-injection',
          encoding: real.encoding,
          version: Effect.succeed('1'),
          solve: problem =>
            Effect.gen(function* () {
              solves++
              // Keep the first miss in flight while a faulty solve establishes
              // the false claim through the public proof and storage path.
              if (yield* Deferred.succeed(started, undefined)) yield* Deferred.await(resume)
              if (!(yield* Deferred.isDone(resume))) return Prove.SolverAnswer.Unsat()
              return yield* real.solve(problem)
            }),
        }),
      )
      const pending = yield* Effect.forkChild(check)
      yield* Deferred.await(started)
      const fresh = arm((yield* check).claims)
      const beforeHit = solves
      const hit = arm((yield* check).claims)
      expect(solves).toBe(beforeHit)
      expect(fresh.status).toMatchObject({ _tag: 'Proven', reused: false })
      expect(hit.status).toMatchObject({ _tag: 'Proven', reused: true })
      const keys = yield* store.keys
      expect(keys).toHaveLength(1)
      expect(reads).toEqual([...keys, ...keys, ...keys])

      yield* Deferred.succeed(resume, undefined)
      const live = arm((yield* Fiber.join(pending)).claims)
      expect(live.id).toBe(refs.machine.address)
      expect(live.claim).toBe(hit.claim)
      const { status } = live
      if (!Tooling.ClaimStatus.$is('Refuted')(status)) throw new Error('expected a replay')
      const witness = Option.getOrThrow(status.witness)
      const before = Schema.decodeUnknownSync(state)(witness['before'])
      expect(witness['input']).toEqual({})
      const after = Result.getOrThrow(Transition.run(Keep, before, {}))
      expect(witness['after']).toEqual(after)
      expect(after.x).toBeLessThan(0)
      expect(status.violated).toEqual([expect.stringMatching(/^ensures:/)])
      for (const evidence of [
        [live, hit],
        [hit, live],
      ]) {
        const combined = yield* index.obligations({ evidence })
        expect(arm(combined.claims)).toEqual(live)
      }
    }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)),
  )
})
