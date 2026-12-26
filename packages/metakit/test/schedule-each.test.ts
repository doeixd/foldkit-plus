/**
 * `Machine.each` refuses a row's step where `Transition.step` refuses the
 * row (exact refusals) and where `docs/semantics.md` §6 says, over every
 * generated pair of refusals (`support/stepRefusals.ts`): the findings
 * machine H5 (an emit's refusal before a write's) and machine2 H4 (a hold's
 * refusal before a later write's) are among the pairs. The row patch walks
 * the kernel's write order (`writeStepOrder.ts`); this holds it to §6.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Keyed from '../src/keyed.js'
import {
  labelOf,
  labels,
  outcomeOf,
  pairs,
  Row,
  Rows,
  stateOf,
  type Case,
  type Label,
  type Why,
} from './support/stepRefusals.js'

const Outer = Schema.Struct({ items: Rows })

const eachWhy = (each: Case): Option.Option<Why> => {
  const outer = Machine.compose({
    state: Outer,
    transitions: {},
    children: {
      E: Machine.each(
        Path.from(Outer).items,
        Machine.make({ state: Row, transitions: { Go: each.transition } }),
      ),
    },
  })
  const placed = Machine.dispatch(
    outer,
    { items: Keyed.make(Rows, [stateOf(each.plain)]) },
    { _tag: 'EGo', input: { id: 'r1', ...each.input } },
    { supplied: each.supplied },
  )
  return Result.match(placed, {
    onFailure: refused => Option.some(refused.why),
    onSuccess: () => Option.none(),
  })
}

const stepWhy = (each: Case): Option.Option<Why> =>
  Result.match(Transition.step(each.transition, stateOf(each.plain), each.input, each.supplied), {
    onFailure: refused => Option.some(refused.why),
    onSuccess: () => Option.none(),
  })

/**
 * `Machine.each` refuses to place a child that writes inside an `Option` (it
 * throws when built), so such a child is never stepped and never reaches that check.
 */
const writesInsideOption = (each: Case): boolean => each.name.includes('inside option')
const placeable = pairs.filter(each => !writesInsideOption(each))

describe('Machine.each refuses a row first where §6 says', () => {
  it('refuses, when it is built, a child that writes inside an Option', () => {
    for (const each of pairs.filter(writesInsideOption)) {
      expect(() => eachWhy(each), each.name).toThrow(/writes inside the Option at "opt"/)
    }
  })

  it('as Transition.step refuses the row, on every pair', () => {
    for (const each of placeable) {
      expect({ case: each.name, why: Option.map(eachWhy(each), outcomeOf) }).toEqual({
        case: each.name,
        why: Option.map(stepWhy(each), outcomeOf),
      })
    }
  })

  it('at the stage §6 names, reaching every stage', () => {
    const reached = new Set<Label | 'unknown'>()
    for (const each of placeable) {
      const label = Option.match(eachWhy(each), {
        onNone: () => 'unknown' as const,
        onSome: labelOf,
      })
      reached.add(label)
      expect({ case: each.name, label }).toEqual({ case: each.name, label: each.expected })
    }
    expect([...reached].sort()).toEqual(labels.filter(label => label !== 'InsideOption').sort())
  })
})
