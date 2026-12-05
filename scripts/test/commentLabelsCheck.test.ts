// @vitest-environment node
/**
 * `pnpm comments:check`: a label that names a document is found in a comment,
 * and the same text in code is not.
 */
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { check, debt, labelsIn } from '../comment-labels-check.mjs'

test.each([
  ['an issue number', '// shared in the result (#703).', ['#703']],
  ['a decision row', '/** held as a list is (row 120). */', ['row 120']],
  ['a ledger label', " * within K7's node limit.", ['K7']],
  ['a workstream', ' * (W4 C6): a proof is keyed', ['W4']],
  ['a plan section', ' * (plan §5.2): its state diagram', ['§5']],
  ['a workstream item', ' * (W12 item 41 part c)', ['W12', 'item 41']],
  ['a plan rule', '  // see rule 11', ['rule 11']],
  ['a trailing comment', 'const a = 1 // row 4 says so', ['row 4']],
])('finds %s in a comment', (_, source, expected) => {
  expect(labelsIn(source).map(({ label }: { label: string }) => label)).toEqual(expected)
})

test.each([
  ['an issue number in code', 'const key = "#703"'],
  ['a colour', '// the colour #fff'],
  ['a row of a table', '// each row of the table'],
  ['a point of a list', ' * left to point 4'],
  ['a word that holds a letter and a number', '// W3C and P2P'],
])('does not find %s', (_, source) => {
  expect(labelsIn(source)).toEqual([])
})

test('the MetaKit sources hold no label in a comment, but in the files listed', () => {
  expect(check(resolve(import.meta.dirname, '../..'))).toEqual([])
  expect(Object.keys(debt).length).toBeGreaterThan(0)
})
