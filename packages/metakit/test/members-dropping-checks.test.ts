/**
 * `membersOf` gives a Schema's members and the checks met around them.
 * `membersDroppingChecks` gives the members alone, so it admits more than the
 * Schema does: right for a value that is read, whatever a check took away, and
 * wrong for a claim that a value may be written there. Each module that asks
 * it is listed with why it may.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const READ = 'says what a value read there may be, and a check only takes some away'
const KIND = 'asks which kinds of value, fields or variants a place has, and claims none fits'
const BESIDE = 'judges a value to be written, and asks for the checks around it beside this'

const mayDrop: Readonly<Record<string, typeof READ | typeof KIND | typeof BESIDE | string>> = {
  'abstract/afterWrites.ts': KIND,
  'abstract/fields.ts': READ,
  'abstract/fits.ts': BESIDE,
  'abstract/fitsTypes.ts': BESIDE,
  'abstract/lists.ts': READ,
  'abstract/recordFits.ts': BESIDE,
  'abstract/support.ts': READ,
  'abstract/values.ts': READ,
  'artifactResult.ts': BESIDE,
  'artifactResultChecks.ts': BESIDE,
  'exprMatch.ts': READ,
  'fnGuardPlan.ts': READ,
  'keptSourceKeys.ts': READ,
  'keyRead.ts': 'asks whether a member may be an Option, and a check can only refuse more',
  'listElement.ts': READ,
  'logicalSchema.ts': READ,
  'machineEachSubstitute.ts': KIND,
  'machineMakeStates.ts': KIND,
  'machineRecords.ts':
    'builds the Schema of an emitted value from what a path reads, which may be wider',
  'migrationCarried.ts': KIND,
  'operationChecksSamples.ts': 'proposes samples, and keeps those the whole Schema takes',
  'operationDerived.ts': READ,
  'ops/admitted.ts': READ,
  'ops/arr.ts': READ,
  'ops/arrIndex.ts': READ,
  'ops/forSource.ts': READ,
  'ops/kind.ts': READ,
  'ops/mayGive.ts': 'asks whether an element may be null, and a check can only refuse more',
  'ops/lawsSchema.ts': 'takes the members of the source, and holds the target to its checks',
  'ops/heldWhole.ts': READ,
  'ops/shapes.ts': KIND,
  'ops/termAst.ts': KIND,
  'passes/shape.ts': READ,
  'passes/shapeKind.ts': 'takes the members of the source, and `membersToFit` those of a target',
  'passes/shapeSchema.ts': READ,
  'pathReadOf.ts': KIND,
  'pathSchema.ts': KIND,
  'prove/fits.ts': BESIDE,
  'prove/fitsKinds.ts': READ,
  'prove/lowerNode.ts': KIND,
  'prove/lowerOpsSets.ts': READ,
  'prove/lowerRows.ts': READ,
  'prove/transition.ts': BESIDE,
  'relationCheck.ts': 'refuses two keys of unlike kinds, and claims nothing of two that are alike',
  'schemaAt.ts': KIND,
  'schemaChecks.ts':
    'is where the checks of a Schema are read, those around the members by `membersOf`',
  'sqlColumns.ts': READ,
  'sqlElementAt.ts': READ,
  'sqlKeyed.ts': KIND,
  'sqlLowering.ts': READ,
  'sqlOperandKinds.ts': READ,
  'sqlPipeline.ts': KIND,
  'sqlPresence.ts': KIND,
  'sqlStatements.ts': KIND,
  'transitionReplace.ts':
    'asks whether the Schema given is one of them; the step runs the whole check',
  'transitionElement.ts': KIND,
  'variantWrite.ts': KIND,
  'writeHoldsShape.ts': KIND,
}

const src = fileURLToPath(new URL('../src/', import.meta.url))
const files = (readdirSync(src, { recursive: true }) as ReadonlyArray<string>)
  .map(file => file.replaceAll('\\', '/'))
  .filter(file => file.endsWith('.ts'))
const textOf = (file: string) => readFileSync(join(src, file), 'utf8')

describe('what drops the checks around a Schema’s members', () => {
  it('is listed with a reason, and nothing else is', () => {
    const asks = files.filter(
      file => file !== 'absenceShape.ts' && textOf(file).includes('membersDroppingChecks('),
    )
    expect(asks.sort()).toEqual(Object.keys(mayDrop).sort())
  })

  it('and reads the checks beside it where a value written is judged', () => {
    const reads = /membersOf\(|firstUnread\(|hasOuterWrapperCheck\(|wrapperUnread\(|unread/
    const judging = Object.entries(mayDrop).filter(([, why]) => why === BESIDE)
    expect(judging.length).toBeGreaterThan(0)
    for (const [file] of judging) {
      // Those two answer for `abstract/fits.ts` and the readers of a record, which ask first.
      if (['abstract/fitsTypes.ts', 'abstract/recordFits.ts'].includes(file)) continue
      expect([file, reads.test(textOf(file))]).toEqual([file, true])
    }
  })
})
