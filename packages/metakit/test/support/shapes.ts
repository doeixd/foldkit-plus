/**
 * Counts what a generated test drew of each shape of plan §9.3 row 78
 * (`shapes` in `conformanceSamples.ts`), so the test fails when a shape
 * that applies to its reader was drawn zero times on its seed.
 */
import { Option } from 'effect'
import { Node } from '@doeixd/metakit'
import { shapes, type Shape } from '../../src/conformanceShapes.js'

export { shapes, type Shape }

/** The last segment of each path `node` reads, outside a fold: the fields a term reads. */
export const fieldsRead = (node: Node.Node): ReadonlyArray<string> =>
  Node.$match(node, {
    Lit: () => [],
    Path: ({ segments }) => segments.slice(-1),
    Call: ({ args }) => args.flatMap(fieldsRead),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].flatMap(fieldsRead),
    Match: ({ on, cases, otherwise }) => [
      ...fieldsRead(on),
      ...cases.flatMap(([, arm]) => fieldsRead(arm)),
      ...Option.toArray(otherwise).flatMap(fieldsRead),
    ],
    Opaque: () => [],
    Rows: () => [],
  })

/** A shape of row 78, or one a test names for its own reader (the keys' shapes, `support/keys.ts`). */
type Countable = { readonly label: string }

export const shapeCounts = (applies: ReadonlyArray<Countable>) => {
  const counts = new Map<Countable, number>()
  return {
    /** One input given to the reader held each of `drawn`. */
    drew: (...drawn: ReadonlyArray<Countable>): void => {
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
