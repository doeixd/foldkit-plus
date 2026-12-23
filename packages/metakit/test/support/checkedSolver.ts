/**
 * The built-in solver, each counterexample it gives checked as it is named. A
 * prover replays the solver's whole environment and then answers with the
 * names of its values, so a name left out shows in no verdict: here the
 * environment is rebuilt from the names alone and asked the same question.
 */
import { Effect, Layer, Schema } from 'effect'
import * as Prove from '../../src/prove.js'
import { z3Backend } from '../../src/prove/solve.js'
import { holdsOf } from '../../src/prove/witness.js'
import { show } from './holdLaw.js'
import { named, under } from './witness.js'

/** The environment a witness names over `slices`, each slice it does not name read as `{}`. */
const envOf = (
  slices: Prove.SolverProblem['slices'],
  witness: Readonly<Record<string, unknown>>,
): unknown =>
  slices.some(([at]) => at.length === 0)
    ? named(witness)
    : Object.fromEntries(slices.map(([[root]]) => [root!, under(witness, root!)]))

/** Whether `env` is a counterexample to `problem`: the Schemas admit it, what is given holds and a goal does not. */
const refutes = (problem: Prove.SolverProblem, env: unknown): boolean =>
  problem.slices.every(([at, schema]) =>
    Schema.is(schema)(at.reduce<unknown>((held, key) => Reflect.get(Object(held), key), env)),
  ) &&
  problem.given.every(rule => holdsOf(rule, env)) &&
  !problem.goals.every(goal => holdsOf(goal, env))

/** A layer of the solver, how many of its counterexamples refute, and each whose names do not. */
export const checkedSolver = () => {
  const seen = { refuted: 0, faults: [] as Array<string> }
  const layer = Layer.succeed(Prove.Solver, {
    ...z3Backend,
    solve: problem =>
      Effect.tap(z3Backend.solve(problem), answer =>
        Effect.sync(() => {
          if (!Prove.SolverAnswer.$is('Sat')(answer) || !refutes(problem, answer.env)) return
          seen.refuted++
          if (!refutes(problem, envOf(problem.slices, answer.flat))) {
            seen.faults.push(
              `${show(answer.flat)} names no counterexample; ${show(answer.env)} is one`,
            )
          }
        }),
      ),
  })
  return { layer, seen }
}
