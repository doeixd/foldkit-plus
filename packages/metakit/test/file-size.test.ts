import { readFileSync, readdirSync } from 'node:fs'
import { expect, test } from 'vitest'

const srcDir = new URL('../src/', import.meta.url)

/** A source file holds one concern and is read whole; past this many characters it is split. */
const LIMIT = 20_000

/** Files over the limit, each with the work that splits it. An entry whose file is within the limit fails: the list only shrinks. */
const over: Readonly<Record<string, string>> = {
  'abstract/ops.ts':
    'split after prover/expr3 soundness passes (operand-kind checks and division/rem rules)',
  'abstract/stepCheck.ts':
    'split after prover soundness pass H2/H3 (variant recordFits and wrapper checks)',
  'artifactDecode.ts': 'split after expr3 soundness pass (HoldPlan wire hydration)',
  'compileNode.ts':
    'split after footprint4/expr3 soundness passes (HoldPlan keyed fields and Option lowering)',
  'compileScope.ts': 'split after footprint4/expr3 soundness passes (HoldPlan scope helpers)',
  'loweredObserved.ts':
    'split after machine2/footprint4 soundness passes (observed replay and plain-array held forms)',
  'loweredObservedTable.ts':
    'split after machine2/footprint4 soundness passes (keyed-table observed replay)',
  'loweredRows.ts': 'split after expr3 soundness pass (safe-integer sum and move screening)',
  'machineEachFold.ts':
    'split after machine2/hold-plan soundness passes (HoldPlan field holds and refusal order)',
  'machineMake.ts':
    'split after machine2/hold-plan soundness passes (state-scoped checks and plainHeld)',
  'machineMakeStates.ts':
    "split after third design review H1 ('internal' origin and multi-edge answer validation)",
  'path.ts': 'split after expr3 soundness pass (Path.set HoldPlan integration)',
  'prove/shape.ts':
    'split after prover soundness pass H5/H15 (descendant NUL/NaN and nested Option handling)',
  'prove/transition.ts':
    'split after prover soundness pass H2/H3 (fitsScalarType and variant fit goals)',
  'sqlBuilders.ts':
    'split after fifth SQL soundness pass (the foreign result screen and checked operators)',
  'sqlLowering.ts':
    'split after fifth SQL soundness pass (checked operands, the foreign call and the reduce paths)',
  'sqlShapes.ts':
    'split after the fourth and fifth SQL soundness passes (operand kinds, NaN reading)',
  'sqlStatements.ts':
    'split after sql2/sql3 soundness passes (toCheckExact and variantRefusal CASE gating)',
  'transitionObserveSchema.ts':
    'split after machine2 soundness pass (Record index signatures and untagged unions)',
  'writeHolds.ts':
    'split remaining HoldPlan execution from plan projections after writeHoldRun/writeHoldsCodec split',
}

const sizes = new Map(
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => path.endsWith('.ts') && !path.split('/').some(part => part.startsWith('.')))
    .map(path => [path, readFileSync(new URL(path, srcDir), 'utf8').length] as const),
)

test('no source file passes the size limit, but the ones listed', () => {
  const tooLarge = [...sizes]
    .filter(([path, size]) => size > LIMIT && !Object.hasOwn(over, path))
    .map(([path, size]) => `${path}: ${size} characters`)
  expect(tooLarge).toEqual([])
})

test('every file listed as over the limit still is', () => {
  const stale = Object.keys(over).filter(path => (sizes.get(path) ?? 0) <= LIMIT)
  expect(stale).toEqual([])
})
