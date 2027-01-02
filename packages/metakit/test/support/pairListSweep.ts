/**
 * The pair sweep over list writes, `combine`, constants, conditionals with a
 * constant branch, `Option` keys and `Machine.each`: where `Pairs.commutes`
 * answers `True`, or `Pairs.pairs` leaves a pair out, both orders are run.
 *
 * Nearly all of its time is steps (225,000 of them, each a checked copy of a
 * state), so each part of the machines has its own test file
 * (`pairs-conformance-lists-<part>.test.ts`) and the parts run at once.
 * `pairs-conformance.test.ts` asks what no part can: what the readers answered
 * over all the machines.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { Result } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition, Verdict } from '@doeixd/metakit'
import * as Pairs from '@doeixd/metakit/pairs'
import { randomOf, sameValue } from './generateTransitions.js'
import {
  generateListMachines,
  readerOptions,
  type ListArm,
  type ListInput,
  type ListMachine,
  type ListState,
} from './generatePairMachines.js'

export const seed = 20261204
export const listCount = 400
/** More states than the scalar sweep: a refusal shows only where a list holds the element that refuses. */
const listStates = 12

const parts = [1, 2, 3, 4] as const

/** One part of the machines, and of the files that run them. */
type Part = (typeof parts)[number]

export const show = (value: unknown): string => inspect(value, { depth: 4 })

export const report = (drawn: number, reader: string, failures: ReadonlyArray<string>): string =>
  `seed ${drawn}: ${failures.length} disagreements of ${reader}\n\n${failures.slice(0, 5).join('\n\n')}`

export const stepList = (arm: ListArm, state: ListState, input: ListInput) =>
  Transition.step(arm.transition, state, input, undefined, readerOptions)

/** The states each claim about `g` is run from, with two inputs: the same for every pair of its arms. */
export const sampledList = (g: ListMachine) => {
  const { pick } = randomOf(seed + g.index)
  return Array.from({ length: Math.min(listStates, g.states.length) }, () =>
    pick(g.states),
  ).flatMap(state =>
    Array.from({ length: 3 }, () => [state, pick(g.inputs), pick(g.inputs)] as const),
  )
}

/** Each pair of `g`'s arms, an arm with itself too, with what the two readers say of it. */
export const judgedPairs = (g: ListMachine) => {
  const listed = new Set(Pairs.pairs(g.machine, readerOptions).map(pair => pair.name))
  return g.arms.flatMap((a, n) =>
    g.arms.slice(n).map(b => ({
      a,
      b,
      called: Verdict.isTrue(Pairs.commutes(a.transition, b.transition, readerOptions)),
      omitted: !listed.has(`${a.tag}/${b.tag}`) && !listed.has(`${b.tag}/${a.tag}`),
    })),
  )
}

interface Left {
  readonly state: ListState
  readonly refused: ReadonlyArray<string>
}

const after = (from: Left, arm: ListArm, input: ListInput): Left =>
  Result.match(stepList(arm, from.state, input), {
    onSuccess: ({ state }) => ({ state, refused: from.refused }),
    onFailure: () => ({
      state: from.state,
      refused: [...from.refused, `${arm.tag} ${show(input)}`].sort(),
    }),
  })

const failuresOf = (g: ListMachine): ReadonlyArray<string> => {
  const samples = sampledList(g)
  // An arm's first step from a sample is the same step in every pair the arm is in.
  const firsts = new Map<ListArm, Map<string, Left>>()
  const first = (arm: ListArm, sample: number, side: 'A' | 'B'): Left => {
    const known = firsts.get(arm) ?? new Map<string, Left>()
    firsts.set(arm, known)
    const key = `${sample}${side}`
    const found = known.get(key)
    if (found !== undefined) return found
    const [state, inputA, inputB] = samples[sample]!
    const made = after({ state, refused: [] }, arm, side === 'A' ? inputA : inputB)
    known.set(key, made)
    return made
  }
  return judgedPairs(g).flatMap(({ a, b, called, omitted }) => {
    if (!called && !omitted) return []
    for (const [at, [state, inputA, inputB]] of samples.entries()) {
      const forward = after(first(a, at, 'A'), b, inputB)
      const backward = after(first(b, at, 'B'), a, inputA)
      if (sameValue(forward, backward)) continue
      return [
        `${g.label}\n${a.tag}/${b.tag}: ${omitted ? 'Pairs.pairs leaves it out' : 'True'}, yet from ${show(state)} with ${a.tag} ${show(inputA)} and ${b.tag} ${show(inputB)}: ${a.tag} first gives ${show(forward)}, ${b.tag} first ${show(backward)}`,
      ]
    }
    return []
  })
}

/** The machines of one part, every fourth from it, run in both orders; and that every part has its file. */
export const sweepListOrders = (part: Part): void => {
  describe(
    'pair conformance over list writes, combine and Machine.each',
    { timeout: 120_000 },
    () => {
      it(`holds Pairs.commutes and Pairs.pairs to both orders (seed ${seed}, part ${part} of ${parts.length} of ${listCount} machines)`, () => {
        const machines = generateListMachines(seed, listCount).filter(
          (_, index) => index % parts.length === part - 1,
        )
        expect(machines).toHaveLength(listCount / parts.length)
        const failures = machines.flatMap(failuresOf)
        expect(failures, report(seed, 'Pairs.commutes over list writes', failures)).toEqual([])
      })

      it('leaves no machine unrun: each part has its test file', () => {
        const fileOf = (each: Part) => `pairs-conformance-lists-${each}.test.ts`
        const missing = parts
          .map(fileOf)
          .filter(file => !existsSync(join(import.meta.dirname, '..', file)))
        expect(missing).toEqual([])
      })
    },
  )
}
