/**
 * The other half of `step-readers-conformance.test.ts`: the compiled step and
 * the loaded bundle held to `Transition.step` on transitions a bundle's slots
 * hold (`support/generateLoadable.ts`), every absence form of a place written
 * a null.
 * `pnpm mutate packages/metakit/test/step-readers-conformance.mutations.ts`.
 */
import { describe, expect, it } from 'vitest'
import { generateLoadable } from './support/generateLoadable.js'
import { show } from './support/holdLaw.js'
import { shapeCounts, shapes, type Shape } from './support/shapes.js'
import { askTransition, expectAgreement, seed, sweep, type Reader } from './support/stepReaders.js'

const loadables = 300

/**
 * The shapes the bundle profile's transitions draw. `pastSafeRange` and
 * `structCopy` are left out: a bundle refuses a literal past the safe range
 * and a record read whole, so a transition holding either is declined.
 */
const loadableShapes: ReadonlyArray<Shape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.untakenBranch,
  shapes.schemaRule,
  shapes.nullOntoHeldKey,
]

describe('the compiled step and the loaded bundle agree with the reference step', () => {
  it(`on transitions a bundle holds, every absence form written a null (seed ${seed}, ${loadables})`, async () => {
    const result = sweep()
    const drawn = new Map<Reader, ReturnType<typeof shapeCounts>>(
      (['Compile.transition', 'loaded, written', 'loaded, received'] as const).map(reader => [
        reader,
        shapeCounts(loadableShapes),
      ]),
    )
    for (const g of generateLoadable(seed, loadables)) {
      for (const reader of await askTransition(result, g)) drawn.get(reader)?.drew(...g.shapes)
    }
    expectAgreement(result, ['Compile.transition', 'loaded, written', 'loaded, received'], [])
    for (const [reader, counts] of drawn) {
      expect(counts.missing(), `${reader}: ${show(counts.report())}`).toEqual([])
    }
  }, 300_000)
})
