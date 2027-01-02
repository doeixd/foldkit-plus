import { Result } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import { casesOf, replaceTerm } from '../../../packages/metakit/src/mutantCases.js'
import * as Node from '../../../packages/metakit/src/node.js'
import { step } from '../../../packages/metakit/src/transitionRun.js'
import { Mark, phase, TicTacToe2x2Machine, type State } from '../src/tictactoe2x2/index.js'

const machine = TicTacToe2x2Machine
const all = Conformance.mutantsOfMachine(machine, { maxMutants: 10_000 })

const armOf = (m: Conformance.MutantSet<unknown>['mutants'][number]): string =>
  Conformance.MutantLocation.$is('MachineArm')(m.location) ? m.location.arm : ''
const strata = (set: Conformance.MutantSet<unknown>): Set<string> =>
  new Set(set.mutants.map(m => `${armOf(m)}/${m.kind}`))

describe('a capped run of checkMachineMutants draws across arms and kinds', () => {
  it('finds the whole set before capping', () => {
    expect(all.truncated).toBe(false)
    expect(all.mutants.length).toBeGreaterThan(500)
  })

  it('keeps every arm and kind present when the cap allows one of each', () => {
    const wanted = strata(all)
    const cap = wanted.size + 5
    const capped = Conformance.mutantsOfMachine(machine, { maxMutants: cap })
    expect(capped.mutants).toHaveLength(cap)
    expect(strata(capped)).toEqual(wanted)
    // the first `cap` in generation order are all of the guard: the bias the sample replaces
    expect(strata({ ...all, mutants: all.mutants.slice(0, cap) }).size).toBeLessThan(wanted.size)
  })

  it('reports that it was capped, how many of how many, and the seed', () => {
    const capped = Conformance.mutantsOfMachine(machine, { maxMutants: 30, seed: 7 })
    expect(capped.truncated).toBe(true)
    expect(capped.mutants.length + capped.skippedByCap).toBe(all.mutants.length)
    expect(capped.seed).toBe(7)
    expect(Conformance.mutantsOfMachine(machine, { maxMutants: 30 }).seed).toBe(1)
  })

  it('draws the same sample for the same seed, and another for another', () => {
    const ids = (seed: number) =>
      Conformance.mutantsOfMachine(machine, { maxMutants: 30, seed }).mutants.map(m => m.id)
    expect(ids(7)).toEqual(ids(7))
    expect(ids(7)).not.toEqual(ids(8))
  })

  it('keeps an uncapped run whole and in generation order', () => {
    const again = Conformance.mutantsOfMachine(machine, { maxMutants: 10_000 })
    expect(again.mutants.map(m => m.id)).toEqual(all.mutants.map(m => m.id))
  })
})

describe('a choose arm is mutated case by case', () => {
  const cases = [
    { index: 0, to: 'Won' },
    { index: 1, to: 'Drawn' },
    { index: 2, to: 'Playing' },
  ]
  const caseMutants = (index: number) =>
    all.mutants.filter(
      m =>
        Conformance.MutantLocation.$is('MachineArm')(m.location) &&
        Conformance.MutantLocation.$is('Case')(m.location.inner) &&
        m.location.inner.index === index,
    )

  it.each(cases)('names the mutants of case $index for the phase $to', ({ index, to }) => {
    const found = caseMutants(index)
    expect(found.length).toBeGreaterThan(0)
    for (const m of found) expect(m.id.startsWith(`Play:case[${index}:${to}]:`)).toBe(true)
  })

  // X holds cell 0, O cell 1: X playing cell 2 completes the column.
  const winning: State = {
    board: [Mark.X, Mark.O, Mark.Empty, Mark.Empty],
    turn: Mark.X,
    winner: 'none',
    phase: phase.Playing.name,
  }
  const play = (definition: typeof machine, at: State) =>
    step(definition.transitions.Play, at, { cell: 2 })

  it('changes the case named and leaves the others as they were', () => {
    const phaseAfter = (definition: typeof machine): string => {
      const result = play(definition, winning)
      return Result.isSuccess(result) ? result.success.state.phase : 'refused'
    }
    expect(phaseAfter(machine)).toBe('Won')
    const changed = (index: number) =>
      caseMutants(index)
        .flatMap(m => (m._tag === 'Mutant' ? [m.definition] : []))
        .some(definition => phaseAfter(definition) !== phaseAfter(machine))
    // The winning move is the Won case's business: breaking it changes the outcome,
    // while breaking the Playing case (last, never reached on a win) does not.
    expect(changed(0)).toBe(true)
    expect(changed(2)).toBe(false)
  })
})

describe('the combined guard of a choose arm', () => {
  it('has no When mutant that changes only inside a case: those are the case mutants', () => {
    const cases = casesOf(machine.transitions.Play)
    const outside = (guard: Node.Node): string =>
      Node.key(
        cases.reduce(
          (node, found) => replaceTerm(node, found.site(found.condition), Node.Lit({ value: 0 })),
          guard,
        ),
      )
    const original = outside(Path.nodeOf(machine.transitions.Play.when))
    const whens = all.mutants.filter(
      m =>
        Conformance.MutantLocation.$is('MachineArm')(m.location) &&
        Conformance.MutantLocation.$is('When')(m.location.inner),
    )
    expect(cases).toHaveLength(3)
    expect(whens.length).toBeGreaterThan(0)
    for (const m of whens) {
      if (m._tag !== 'Mutant') continue
      const guard = Path.nodeOf(
        (m.definition.transitions.Play as typeof machine.transitions.Play).when,
      )
      expect(outside(guard)).not.toBe(original)
    }
  })
})
