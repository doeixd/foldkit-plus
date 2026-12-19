/**
 * `Transition.step` refuses a step that would refuse at two stages where
 * `docs/semantics.md` §6 says, over every pair of stages and every two
 * adjacent checks of one write (`support/stepRefusals.ts`). The step reads
 * its order from the kernel (`writeStepOrder.ts`); this holds that order to §6.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Result } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { labelOf, labels, pairs, stateOf, type Label } from './support/stepRefusals.js'

describe('Transition.step refuses first where §6 says', () => {
  it('on every pair of refusals, reaching every stage', () => {
    const reached = new Set<Label | 'unknown'>()
    for (const each of pairs) {
      const out = Transition.step(each.transition, stateOf(each.plain), each.input, each.supplied)
      const label = Result.isFailure(out) ? labelOf(out.failure.why) : 'unknown'
      reached.add(label)
      expect({ case: each.name, label }).toEqual({ case: each.name, label: each.expected })
    }
    expect([...reached].sort()).toEqual([...labels].sort())
  })
})

const src = join(import.meta.dirname, '..', 'src')
const source = (file: string): string => readFileSync(join(src, file), 'utf8')

/** Each reader of a step, and the kernel order it walks. */
const readers: ReadonlyArray<readonly [string, RegExp]> = [
  // By index (row 244): `stage` read off each list as the loop walks it.
  ['transitionStep.ts', /const stage = StepOrder\[each\]![\s\S]*const stage = WriteOrder\[each\]!/],
  ['machineEachFold.ts', /runsBefore\(StepOrder,[\s\S]*for \(const stage of WriteOrder\)/],
  ['compileLower.ts', /WriteOrder\.flatMap\([\s\S]*for \(const stage of StepOrder\)/],
  ['sqlStatements.ts', /for \(const stage of StepOrder\)/],
]

describe('the order of a step is written once', () => {
  it.each(readers)('%s walks the kernel order', (file, walks) => {
    const text = source(file)
    expect(text).toContain("from './writeStepOrder.js'")
    expect(text).toMatch(walks)
  })

  it("one module defines a write's checks", () => {
    const definitions = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.ts'))
      .flatMap(file =>
        [
          ...source(file).matchAll(
            /const (variantProblem|insideOptionProblem|missingParentProblem|variantRefusal|unwritableAt|heldTag) =/g,
          ),
        ].map(([, name]) => `${file.replaceAll('\\', '/')}: ${name}`),
      )
    expect(definitions.sort()).toEqual([
      // The page's runtime, which a lowered module imports in place of the kernel.
      'loweredStep.ts: heldTag',
      // SQL's is the variant check written as its update's screen, over columns, not a state.
      'sqlStatements.ts: variantRefusal',
      'writeStepChecks.ts: heldTag',
      'writeStepChecks.ts: insideOptionProblem',
      'writeStepChecks.ts: missingParentProblem',
      'writeStepChecks.ts: variantProblem',
    ])
  })
})
