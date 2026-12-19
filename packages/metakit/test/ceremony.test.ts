import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import { run } from './smallestLanguage.js'

/**
 * The ceremony of the smallest working language (plan W3 step 8), counted on
 * `test/smallestLanguage.ts`: one operation defined, grouped into a `Language`, implemented,
 * completed into a table, and one expression over it evaluated. Counted from its syntax tree:
 * `lines` are the lines that hold code (no blank line, no comment-only line), `imports` the
 * import declarations, `calls` the call expressions. Measured on 2026-11-29: 25 lines, 5
 * imports, 9 calls; on 2026-12-01, once `version` defaults to 1 (#713) and the defaults
 * `nulls: 'strict'` and `as const` are left out, 19 lines, 5 imports, 9 calls. Checked with
 * `tsc --extendedDiagnostics` on that file alone (no budget mechanism exists in the repo):
 * 116,980 instantiations, 46,794 types, 2026-11-29. A ceiling, not an equality: lowering it is the goal.
 */
const ceiling = { lines: 19, imports: 5, calls: 9 }

const count = (path: string) => {
  const text = readFileSync(path, 'utf8')
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  let imports = 0
  let calls = 0
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) imports++
    if (ts.isCallExpression(node)) calls++
    ts.forEachChild(node, visit)
  }
  visit(file)
  const lines = text.split('\n').filter(line => {
    const trimmed = line.trim()
    return (
      trimmed !== '' &&
      !trimmed.startsWith('//') &&
      !trimmed.startsWith('*') &&
      !trimmed.startsWith('/*')
    )
  }).length
  return { lines, imports, calls }
}

test('the smallest working language evaluates, within its ceremony ceiling', () => {
  expect(run()).toBe(3)
  const counted = count(join(import.meta.dirname, 'smallestLanguage.ts'))
  expect(counted.lines).toBeLessThanOrEqual(ceiling.lines)
  expect(counted.imports).toBeLessThanOrEqual(ceiling.imports)
  expect(counted.calls).toBeLessThanOrEqual(ceiling.calls)
})
