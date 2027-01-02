import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Node, Num, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Front, Normalize, Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Prove from '@doeixd/metakit/prove'
import * as Operation from '@doeixd/metakit/operation'
import { Law } from '@doeixd/metakit/pass/laws'
import { jsPipelines } from '../src/compileJsPipeline.js'
import { sqlPipelines } from '../src/sqlTextPipeline.js'
import { frontPipelines } from '../src/prove/frontPipelines.js'
import * as Machine from '@doeixd/metakit/machine'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const twice = Operation.define({ id: 'test.twice', version: 1, args: [Small], returns: Schema.Int })

/** `twice` of a literal, written as the literal it computes. */
const foldTwice = Pass.rewrite({
  id: 'test.foldTwice',
  version: 1,
  rewrite: Front.bottomUp(node =>
    Node.$is('Call')(node) &&
    node.op === twice.descriptor &&
    node.args[0] !== undefined &&
    Node.$is('Lit')(node.args[0])
      ? Node.Lit({ value: Number(node.args[0].value) * 2 })
      : node,
  ),
})
const front = Front.standard.pipe(Pipeline.after(Normalize.pass, foldTwice))

const Row = Schema.Struct({ n: Small, k: Small })
const Bump = Transition.make({
  state: Row,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, twice(3))],
})
const Both = Machine.make({ state: Row, transitions: { Bump } })

/** A witness on `foldTwice` that records what it was given and gave back. */
const recording = () => {
  const seen: Array<readonly [Node.Node, Node.Node]> = []
  const witness = Law.witness({
    pass: foldTwice,
    law: 'same',
    check: (input, output) => {
      seen.push([input, Result.getOrThrow(output)])
      return Option.none()
    },
  })
  return { seen, witness }
}

const folded = [Path.nodeOf(twice(3)), Node.Lit({ value: 6 })] as const

describe('Law.trace finds an author’s front pass inside a target’s pipeline by the pass value', () => {
  // `terms`: what the pass is checked on, `Bump`'s guard and written value, or the one term
  const runs: ReadonlyArray<{
    readonly name: string
    readonly terms: number
    readonly run: () => Pipeline.Trace<unknown, unknown>
  }> = [
    {
      name: 'the JavaScript expression pipeline',
      terms: 1,
      run: () => Pipeline.runSyncWithTrace(jsPipelines(front).expr, Path.nodeOf(twice(3))),
    },
    {
      name: 'the JavaScript transition pipeline',
      terms: 2,
      run: () => Pipeline.runSyncWithTrace(jsPipelines(front).transition, Bump),
    },
    {
      name: 'the JavaScript machine pipeline',
      terms: 2,
      run: () => Pipeline.runSyncWithTrace(jsPipelines(front).machine, Both),
    },
    {
      name: 'the SQL expression pipeline',
      terms: 1,
      run: () =>
        Pipeline.runSyncWithTrace(sqlPipelines(front).expr, {
          node: Path.nodeOf(twice(3)),
          options: undefined,
          observe: 'value',
        }),
    },
    {
      name: 'the SQL step pipeline',
      terms: 2,
      run: () =>
        Pipeline.runSyncWithTrace(sqlPipelines(front).step, {
          table: 'rows',
          transition: Bump,
          input: {},
          key: Option.none(),
          options: undefined,
        }),
    },
    {
      name: 'the prover’s goal pipeline',
      terms: 1,
      run: () => Pipeline.runSyncWithTrace(frontPipelines(front).invariant, twice(3)),
    },
    {
      name: 'the prover’s transition pipeline',
      terms: 2,
      run: () => Pipeline.runSyncWithTrace(frontPipelines(front).transition, Bump),
    },
  ]

  for (const { name, run, terms } of runs) {
    it(`in ${name}, reporting each term's input and output`, () => {
      const traced = run()
      expect(Result.isSuccess(traced.result)).toBe(true)
      const { seen, witness } = recording()
      expect(Law.trace(traced, [witness])).toEqual(Result.succeed(Option.none()))
      expect(seen).toContainEqual(folded)
      expect(seen).toHaveLength(terms)
    })

    it(`in ${name}, blaming the pass and the term it broke its law on`, () => {
      const broken = Law.witness({
        pass: foldTwice,
        law: 'same',
        check: (input, output) =>
          Result.getOrThrow(output) === input ? Option.none() : Option.some('changed a term'),
      })
      const blamed = Result.getOrThrow(Law.trace(run(), [broken]))
      expect(Option.isSome(blamed) && blamed.value.failure.pass).toEqual(foldTwice.meta)
      expect(Option.isSome(blamed) && blamed.value.failure.counterexample).toEqual({
        input: folded[0],
        output: Result.succeed(folded[1]),
      })
    })

    it(`in ${name}, refusing a witness for a pass the pipeline does not hold`, () => {
      const absent = Pass.rewrite({
        id: 'test.absent',
        version: 1,
        rewrite: (node: Node.Node) => node,
      })
      const refused = Law.trace(run(), [
        Law.witness({ pass: absent, law: 'same', check: () => Option.none() }),
      ])
      expect(Result.isFailure(refused) && refused.failure._tag).toBe('UnplacedWitness')
      expect(Result.isFailure(refused) && refused.failure.pass).toEqual(absent.meta)
    })
  }

  it('refuses a witness whose pass the run did not reach, naming the pass it stopped at', () => {
    const failing = Pass.sync({
      id: 'test.failing',
      version: 1,
      kind: 'rewrite',
      run: (node: Node.Node) => Result.fail('no' as const),
    })
    const run = Pipeline.runSyncWithTrace(
      Pipeline.start(failing).pipe(Pipeline.andThen(foldTwice)),
      Path.nodeOf(twice(3)),
    )
    const { witness } = recording()
    expect(Law.trace(run, [witness])).toEqual(
      Result.fail(
        new Law.UnreachedWitness({
          pass: foldTwice.meta,
          law: 'same',
          stoppedAt: Option.some(failing.meta),
        }),
      ),
    )
    // The pass that failed was given a term, so its own law was asked.
    const asked = Law.witness({ pass: failing, law: 'same', check: () => Option.none() })
    expect(Law.trace(run, [asked])).toEqual(Result.succeed(Option.none()))
  })

  it('runs the prover’s front as its passes, answering as a proof of the definition already fronted', async () => {
    const withFront = await Effect.runPromise(Prove.transition(Row, Bump, { front }))
    const folded = Compile.Front.transition(front, Bump)
    expect(folded).not.toBe(Bump)
    expect(withFront).toEqual(await Effect.runPromise(Prove.transition(Row, folded)))
    expect(withFront._tag).toBe('True')
    const goal = Num.lte(Path.forSchema(Row).n, twice(100))
    expect(await Effect.runPromise(Prove.invariant(Row, goal, { front }))).toEqual(
      await Effect.runPromise(Prove.invariant(Row, Front.expr(front, goal))),
    )
  })
})
