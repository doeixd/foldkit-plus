/**
 * Counts what a generated test drew of each shape of plan §9.3 row 78
 * (`shapes` in `conformanceSamples.ts`), so the test fails when a shape
 * that applies to its reader was drawn zero times on its seed.
 */
import { Option } from 'effect'
import { Node } from '@doeixd/metakit'
import {
  boundaryShapes,
  shapes,
  type BoundaryShapeKey,
  type Shape,
} from '../../src/conformanceShapes.js'

export { shapes, type Shape }

/**
 * A boundary shape a generated test does not draw, and why: it does not
 * apply to the test's reader, or it applies and the test's generator does not
 * reach it yet (`applies`), which is a gap in the reader's test.
 */
export interface NotDrawn {
  readonly applies: boolean
  readonly why: string
}

export const doesNotApply = (why: string): NotDrawn => ({ applies: false, why })
export const notYetDrawn = (why: string): NotDrawn => ({ applies: true, why })

/** What a generated test says of each boundary shape: the shape itself where it draws it, else why not. */
export type BoundaryAnswers = { readonly [K in BoundaryShapeKey]: (typeof shapes)[K] | NotDrawn }

/**
 * The boundary shapes (row 267 H's and the cross-reader review's) a test
 * draws, from what it says of each: a test that says nothing of one fails to
 * compile, and throws here, so a shape added to the table reaches every test.
 */
export const boundary = (answers: BoundaryAnswers): ReadonlyArray<Countable> => {
  for (const key of Object.keys(boundaryShapes)) {
    if (!Reflect.has(answers, key)) {
      throw new Error(`the test says nothing of the boundary shape "${key}"`)
    }
  }
  return Object.values(answers).flatMap(answer => ('label' in answer ? [answer] : []))
}

/**
 * A SQL reader's answers: it reads columns that the Schema's encoding wrote,
 * so a runtime form that encoding replaces never reaches it.
 */
export const sqlBoundary: BoundaryAnswers = {
  undeclaredShape: doesNotApply(
    'a database holds what the Schema encodes, never a runtime form the Schema does not declare',
  ),
  extraKeys: doesNotApply('encoding writes a column per declared field and drops the rest'),
  absentAncestor: notYetDrawn(
    "a null parent applies to a nullable struct's columns; the generators draw no column beneath one",
  ),
  partialKeyedUnderOption: doesNotApply(
    'a table holds every row: a list known in part is an environment, not a table',
  ),
  collectionForm: doesNotApply(
    'a set and a keyed list are stored as the array the Schema encodes, one form per column',
  ),
  awkwardInRecord: doesNotApply(
    'SQL refuses a record read whole (`structRead`), so no equality compares one',
  ),
  twinSchemas: doesNotApply('SQL refuses `Arr.with`, so no write chooses between list Schemas'),
  foldReadsOwnList: notYetDrawn(
    'a fold whose body reads its own list applies; the generated bodies read only the row',
  ),
  transportedFact: notYetDrawn(
    "the lowering reads an element's Schema through a conditional list; the generators draw none",
  ),
  refusalOrder: doesNotApply(
    'SQL has no refusal value (a refusal is NULL), so which refusal comes first is not seen',
  ),
  optionExtraKey: doesNotApply(
    'an Effect Option reaches a database only as the column it encodes to',
  ),
  plainOption: doesNotApply('an Effect Option reaches a database only as the column it encodes to'),
  opaqueEquality: doesNotApply(
    'a Map, typed array, class instance or symbol has no column form; encoding refuses it first',
  ),
  changingGetter: doesNotApply('encoding reads each field once, so a database sees one value'),
}

/**
 * The pair readers' answers (`Pairs.commutes`, `Pairs.idempotent`,
 * `Pairs.pairs`). The other provers draw these shapes from
 * `proverBoundaryCases.ts`, whose steps all write one counter, which no pair
 * reader calls commuting or idempotent whatever the predicate (220 draws,
 * none `True`). A boundary form reaches a pair's answer through a step that
 * writes the boundary place: one
 * order writes the place back to a declared form, and the other's whole
 * check refuses the undeclared one (`transition-conformance.test.ts`'s
 * `PB-step-invalid-unwritten`). The pair generators write no boundary place.
 */
export const proverBoundary: BoundaryAnswers = {
  undeclaredShape: notYetDrawn('no generated step writes a place holding an undeclared form'),
  extraKeys: notYetDrawn('no generated step writes a record holding undeclared keys'),
  absentAncestor: notYetDrawn('no generated step writes beneath an absent ancestor'),
  partialKeyedUnderOption: doesNotApply(
    'a prover is asked of states the Schema admits whole, not of a list known in part',
  ),
  collectionForm: notYetDrawn('no generated step writes a set or keyed list in another form'),
  awkwardInRecord: notYetDrawn(
    'no generated step copies a record holding NaN, a NUL or a lone surrogate',
  ),
  twinSchemas: notYetDrawn('the generated steps write no list through a conditional'),
  foldReadsOwnList: notYetDrawn(
    'no generated step reads a fold whose body reads the list it folds',
  ),
  transportedFact: notYetDrawn(
    'no generated step writes through a conditional list or a declaration',
  ),
  refusalOrder: doesNotApply(
    'a prover reports that a goal is refused, not which refusal comes first',
  ),
  optionExtraKey: notYetDrawn(
    'no generated step writes a place holding an Effect Some with an extra key',
  ),
  plainOption: notYetDrawn('the generated Schemas hold no `Schema.Any` place'),
  opaqueEquality: notYetDrawn('the generated Schemas hold no `Schema.Any` place'),
  changingGetter: doesNotApply(
    'a prover answers of the values a Schema admits; a getter is how a host passes one, not a value',
  ),
}

/**
 * The answers of a test of evaluation or of a reader held to it value by
 * value (`Compile`, a kept fold, an aggregate): W12 item 67's law
 * (`item67-law.test.ts`) draws every boundary shape against evaluation,
 * `Compile.expr`, residualize, the kept pipeline and Visible; these
 * generators do not yet.
 */
export const evaluationBoundary: BoundaryAnswers = {
  undeclaredShape: notYetDrawn('the generators build declared forms only'),
  extraKeys: notYetDrawn('the generators build declared forms only'),
  absentAncestor: notYetDrawn(
    'the generated environments hold no record beneath an absent ancestor',
  ),
  partialKeyedUnderOption: notYetDrawn('the generators build no list known in part'),
  collectionForm: notYetDrawn('the generators build declared forms only'),
  awkwardInRecord: notYetDrawn('the generated terms compare no record whole'),
  twinSchemas: notYetDrawn('the generated terms write no list through a conditional'),
  foldReadsOwnList: notYetDrawn('the generated fold bodies read only the row'),
  transportedFact: notYetDrawn('the generators draw no fold over a conditional list'),
  refusalOrder: notYetDrawn('the generated folds refuse at most for one reason'),
  optionExtraKey: notYetDrawn('the generators build declared forms only'),
  plainOption: notYetDrawn('the generators build declared forms only'),
  opaqueEquality: notYetDrawn('the generated Schemas hold no `Schema.Any` place'),
  changingGetter: notYetDrawn('the generated environments are plain data'),
}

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
