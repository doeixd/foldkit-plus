/**
 * Every module that stores a value by a hold plan, and where the value comes
 * from. A term's value goes to a hold by `givenTo` (`termValue.ts`), which
 * alone knows what was held where it was read; opened first, as `evalNode`
 * and `openedWhole` give it, an Option or a set in it is stored as the null or
 * the list a term reads. A new module that holds, or an opened value in one
 * that does, is asked of here.
 */
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import { loadSources, parse } from './support/importGraph.js'

/** The calls that store by a plan, in evaluation, on a page and in what prints one. */
const HOLDS = new Set(['hold', 'holdWrite', 'storeTerm', 'storeCarried', 'store', 'useHold'])
/** The calls that give a term's value opened. */
const OPENS = new Set(['evalNode', 'evalRowTerm', 'openedWhole', 'readWhole', 'whole'])

/** Each module that holds: where its value comes from, and what each value it opens is for. */
const holders: Readonly<Record<string, { readonly from: string; readonly opens?: string[] }>> = {
  'writeHoldRun.ts': { from: 'holdWrite, which asks givenTo itself' },
  'writeHoldsChoice.ts': {
    from: 'the held row from writeHolds',
    opens: ['readWhole: compare how the destination would read the stored row'],
  },
  'loweredChoice.ts': { from: 'the held row from the printed plan' },
  'storeChoice.ts': { from: 'the plan of a place with several members' },
  'loweredHold.ts': { from: 'the same plan, on a page' },
  'loweredStep.ts': { from: 'a write of a page (compileLower.ts)' },
  'writeHolds.ts': { from: 'the plan of a place, and the plans inside it' },
  'transitionStep.ts': { from: 'evaluateWith, to holdWrite' },
  'placeEmit.ts': { from: 'the record evaluated as a term, to holdWrite' },
  'machineEachFold.ts': { from: 'the evaluator the step runs by, to holdWrite' },
  'keptReceive.ts': { from: 'evaluateWith (storedRowOf), to holdWrite' },
  'migrationStore.ts': {
    from: 'evalTerm, which asks givenTo',
    opens: ['evalNode: which places were carried, no part of what is stored'],
  },
  'fnRun.ts': { from: 'evaluateWith, to holdWrite, where the result is declared' },
  'migrationRun.ts': { from: 'evalTerm', opens: ['evalNode: the guard'] },
  'historyMigrate.ts': {
    from: 'evalTerm, or a value as it was recorded',
    opens: ['evalNode: the guard of an upcast'],
  },
  'loweredForms.ts': { from: 'the value a migration has already been given' },
  'loweredCarry.ts': { from: 'the value the page was given (compileMigration.ts)' },
  'compileLower.ts': { from: 'a write lowered at its place (compileGiven.ts)' },
  'compileEmit.ts': { from: 'an emitted record lowered at its place (compileGiven.ts)' },
  'compileMigration.ts': { from: 'the transform lowered at the target (compileGiven.ts)' },
  'loweredObserved.ts': { from: 'a notice of a step, whose value is stored already' },
  'loweredObservedTable.ts': { from: 'the rows of such a notice' },
  'path.ts': { from: "a caller's value: no term gave it" },
  'storesExactly.ts': { from: 'a literal' },
  'prove/transition.ts': { from: 'a literal' },
  'sqlStatements.ts': {
    from: 'a literal, or a value a call was given',
    opens: ['evalNode: a condition that reads nothing'],
  },
  'keptPositions.ts': {
    from: 'evaluateWith, to the store of the next stage',
    opens: ['evalNode: a term of a row that stores nothing'],
  },
  'keptDistinct.ts': {
    from: 'a key: scalars, or a record or a list of them, in which no part is held another way',
    opens: ['evalRowTerm: that key'],
  },
  'keptGroup.ts': {
    from: 'a key and folds, as in keptDistinct.ts',
    opens: ['evalRowTerm: that key'],
  },
  // `hold` is a function of their own here, and runs no plan.
  'placeBefore.ts': { from: 'the key fields of a row that stands' },
  'writeChecks.ts': { from: 'a claim about two orders of writing' },
}

const calls = (file: string, text: string): ReadonlyArray<string> => {
  const found: Array<string> = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (ts.isIdentifier(callee)) found.push(callee.text)
      else if (ts.isPropertyAccessExpression(callee)) found.push(callee.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file, text))
  return found
}

test('each module that stores by a plan is given what a term held, not what a term reads', () => {
  const found = [...loadSources()].flatMap(([file, text]) => {
    const called = calls(file, text)
    return called.some(name => HOLDS.has(name))
      ? [[file, called.filter(name => OPENS.has(name))] as const]
      : []
  })
  const said = Object.entries(holders).map(
    ([file, { opens = [] }]) => [file, opens.map(why => why.split(':')[0])] as const,
  )
  const byName = (all: ReadonlyArray<readonly [string, unknown]>) =>
    Object.fromEntries([...all].sort(([a], [b]) => (a < b ? -1 : 1)))
  expect(byName(found)).toEqual(byName(said))
})
