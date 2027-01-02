/**
 * What the prover says of each transition and machine arm two sweeps draw, kept
 * case by case in `prover-verdicts.txt`. The sweeps (`transition-conformance`,
 * `machine-conformance`) hold how many broken steps it leaves open; a change
 * that loses six proofs and finds one can move that count by one. A case that
 * was decided and is not any more fails here by name.
 *
 * A line that goes from `True` or `False` to a decline is a lost answer: repair
 * the prover, and do not write the line again. Where a change decides more, or
 * the draws move, write the table again and read its diff before you commit it:
 * `WRITE_VERDICTS=1 npx vitest run packages/metakit/test/prover-verdicts.test.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Effect, Option } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import {
  constantWriteOf,
  generateMachines,
  generateTransitions,
} from './support/generateTransitions.js'

const file = fileURLToPath(new URL('./prover-verdicts.txt', import.meta.url))
const writing = process.env['WRITE_VERDICTS'] === '1'
const kept = new Map(
  (writing ? '' : readFileSync(file, 'utf8'))
    .split(/\r?\n/)
    .filter(line => line !== '')
    .map(line => {
      const at = line.lastIndexOf(' ')
      return [line.slice(0, at), line.slice(at + 1)] as const
    }),
)
const options: Prove.ProveOptions = { timeoutMs: 2_000 }

/** What the time a machine has, or the counterexample the solver picks, can change on one seed. */
const unsteady = new Set(['budget', 'nonlinear', 'opaque', 'unreplayed'])

const said = (verdict: Verdict.Verdict<unknown>): string =>
  Verdict.match(verdict, {
    True: () => 'True',
    False: () => 'False',
    Unknown: ({ obligation }) =>
      Option.match(obligation, { onNone: () => 'unnamed', onSome: ({ kind }) => kind }),
  })

const seen = new Map<string, string>()
/** Holds each answer to the one kept for its case. */
const hold = (sweep: string, answers: ReadonlyArray<readonly [name: string, answer: string]>) => {
  for (const [name, answer] of answers) seen.set(name, answer)
  if (writing) return
  const names = [...kept.keys()].filter(name => name.startsWith(sweep))
  expect(answers.map(([name]) => name)).toEqual(names)
  const moved = answers.flatMap(([name, now]) => {
    const was = kept.get(name)!
    return was === now || unsteady.has(was) || unsteady.has(now)
      ? []
      : [`${name}: ${was} -> ${now}`]
  })
  expect(moved).toEqual([])
}

describe('each verdict of the prover is the one kept for its case', () => {
  it('of transitions that write constants, or cases of them', async () => {
    const answers: Array<readonly [string, string]> = []
    for (const g of generateTransitions(20261214, 400, constantWriteOf).slice(0, 150)) {
      const proof = Prove.transition(g.stateSchema, g.transition, options)
      answers.push([`transition ${g.index}`, said(await Effect.runPromise(proof))])
    }
    hold('transition', answers)
  }, 300_000)

  it('of the arms of machines', async () => {
    const answers: Array<readonly [string, string]> = []
    for (const g of generateMachines(20261207, 150)) {
      const { entries } = await Effect.runPromise(Prove.machine(g.machine, options))
      for (const { tag, verdict } of entries)
        answers.push([`machine ${g.index} ${tag}`, said(verdict)])
    }
    hold('machine', answers)
  }, 300_000)
})

afterAll(() => {
  if (writing)
    writeFileSync(file, [...seen].map(([name, answer]) => `${name} ${answer}\n`).join(''))
})
