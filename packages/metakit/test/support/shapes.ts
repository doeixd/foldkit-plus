/**
 * Counts what a generated test drew of each shape of plan §9.3 row 78
 * (`shapes` in `conformanceSamples.ts`), so the test fails when a shape
 * that applies to its reader was drawn zero times on its seed.
 */
import { shapes, type Shape } from '../../src/conformanceSamples.js'

export { shapes, type Shape }

export const shapeCounts = (applies: ReadonlyArray<Shape>) => {
  const counts = new Map<Shape, number>()
  return {
    /** One input given to the reader held each of `drawn`. */
    drew: (...drawn: ReadonlyArray<Shape>): void => {
      for (const shape of drawn) counts.set(shape, (counts.get(shape) ?? 0) + 1)
    },
    /** Each shape that applies, by its label, with how often it was drawn. */
    report: (): Readonly<Record<string, number>> =>
      Object.fromEntries(applies.map(shape => [shape.label, counts.get(shape) ?? 0])),
    /** The labels of the shapes that apply and were drawn zero times. */
    missing: (): ReadonlyArray<string> => {
      // `MEASURE_SHAPES=1` prints each count, for the inventory.
      if (process.env['MEASURE_SHAPES']) {
        console.log('SHAPES', JSON.stringify(applies.map(shape => counts.get(shape) ?? 0)))
      }
      return applies.filter(shape => (counts.get(shape) ?? 0) === 0).map(shape => shape.label)
    },
  }
}
