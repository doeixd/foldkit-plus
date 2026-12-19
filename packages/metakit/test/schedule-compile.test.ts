/**
 * `Compile`'s lowered step refuses where `Transition.step` does (`Law.runs`
 * over the JavaScript lowering pass, exact refusals) and where
 * `docs/semantics.md` §6 says, over every generated pair of refusals
 * (`support/stepRefusals.ts`). The lowering writes its statements in the
 * kernel's order (`writeStepOrder.ts`); this holds that order to §6.
 */
import { Option, Result } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { Pass } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import { executeModule, type Module } from '../src/compileJs.js'
import { lowerTransitionPass } from '../src/compileJsPipeline.js'
import * as Lowered from '../src/lowered.js'
import * as LoweredStructured from '../src/loweredStructured.js'
import {
  heldStateOf,
  labelOf,
  labels,
  outcomeOf,
  pairs,
  stateOf,
  type Case,
  type Label,
  type Why,
} from './support/stepRefusals.js'

const isRefused = (outcome: unknown): outcome is { readonly ok: false; readonly why: Why } =>
  typeof outcome === 'object' &&
  outcome !== null &&
  'ok' in outcome &&
  outcome.ok === false &&
  'why' in outcome

/** The lowered step's refusal, run in process from the module it printed from. */
const compiledWhy = (module: Module, each: Case): Option.Option<Why> => {
  const step = executeModule(module, Lowered, LoweredStructured)
  if (typeof step !== 'function') throw new Error('the lowered module exports no step')
  const outcome: unknown = step(heldStateOf(each.plain), each.input, each.supplied)
  return isRefused(outcome) ? Option.some(outcome.why) : Option.none()
}

const stepWhy = (each: Case): Option.Option<Why> =>
  Result.match(Transition.step(each.transition, stateOf(each.plain), each.input, each.supplied), {
    onFailure: refused => Option.some(refused.why),
    onSuccess: () => Option.none(),
  })

describe("Compile's lowered step refuses first where §6 says", () => {
  it('agrees with Transition.step on every pair (Law.runs)', () => {
    const outcome = Law.runs({
      pass: lowerTransitionPass,
      cases: pairs.map(each => ({ input: Pass.annotate(each.transition), envs: [each] })),
      reference: (_, each) => Option.map(stepWhy(each), outcomeOf),
      execute: (module, each) => Option.map(compiledWhy(module, each), outcomeOf),
    })
    expect(outcome).toEqual(Result.succeed({ checked: pairs.length, declined: 0 }))
  })

  it('refuses at the stage §6 names, reaching every stage', () => {
    const reached = new Set<Label | 'unknown'>()
    for (const each of pairs) {
      const module = Result.getOrThrow(lowerTransitionPass.run(Pass.annotate(each.transition)))
      const label = Option.match(compiledWhy(module, each), {
        onNone: () => 'unknown' as const,
        onSome: labelOf,
      })
      reached.add(label)
      expect({ case: each.name, label }).toEqual({ case: each.name, label: each.expected })
    }
    expect([...reached].sort()).toEqual([...labels].sort())
  })
})
