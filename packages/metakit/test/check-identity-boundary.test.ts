/**
 * A check's identity is read in one place. Effect names each of its checks by a
 * representation identity (`effect/schema/isInt`), and the table in
 * `schemaChecks.ts` says what each identity means to every reader. A reader that
 * compares an identity itself keeps a second list of identities, which drifts
 * from the table the first time Effect or MetaKit adds a check.
 */
import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript-6'
import { expect, test } from 'vitest'
import { INTEGER_CHECK_ID } from '../src/intCheck.js'
import { KNOWN_CHECK_IDS } from '../src/schemaChecks.js'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const read = (path: string, dir = packageDir) => readFileSync(new URL(path, dir), 'utf8')

/** Modules that hold identities, and why each may. */
const holders: Readonly<Record<string, string>> = {
  'schemaChecks.ts': 'the table: every identity and its meaning',
  'schemaNumericChecks.ts': 'the numeric and text descriptors the table and the readers share',
  'intCheck.ts':
    'the one identity a bundle-light module (`aggregates`) must read without the table',
  // `pathSchema`'s reading of a keyed or set declaration, a module of its own since row 244.
  'pathSchemaLists.ts': "`Arr.keyed`'s check, which the declaration that makes it names",
  'domain/id.ts': 'defines the check it names (`Id.make`)',
  'domain/ordinal.ts': 'defines the check it names (`OrderedEnum`, `Ordinal`)',
  'domain/text.ts': 'defines the check it names (`Text.schema`)',
}

const identities: ReadonlySet<string> = new Set([...KNOWN_CHECK_IDS, INTEGER_CHECK_ID])
// A constant that holds an identity: comparing against one is comparing the identity.
const constants: ReadonlySet<string> = new Set(['INTEGER_CHECK_ID', 'KEYED_ANNOTATION_KEY'])
const equality: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
])

const lastName = (node: ts.Node): string | undefined =>
  ts.isIdentifier(node)
    ? node.text
    : ts.isPropertyAccessExpression(node)
      ? node.name.text
      : undefined

/** What in `text` names a check identity: a literal of one, or a comparison against a constant that holds one. */
const identityReads = (file: string, text: string): ReadonlyArray<string> => {
  const found: Array<string> = []
  const visit = (node: ts.Node): void => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      identities.has(node.text)
    ) {
      found.push(`${file}: the identity '${node.text}'`)
    }
    if (ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind)) {
      for (const side of [node.left, node.right]) {
        const name = lastName(side)
        if (name !== undefined && constants.has(name)) {
          found.push(`${file}: a comparison against ${name}`)
        }
      }
    }
    if (ts.isCaseClause(node)) {
      const name = lastName(node.expression)
      if (name !== undefined && constants.has(name)) found.push(`${file}: a case on ${name}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return found
}

const sourceFiles = (): ReadonlyArray<string> =>
  readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))

test('no module outside the table reads a check identity itself', () => {
  const outside = sourceFiles().filter(file => !(file in holders))
  const reads = outside.flatMap(file => identityReads(file, read(file, srcDir)))
  expect(reads).toEqual([])
})

test('every module the boundary lets hold an identity exists and holds one', () => {
  const files = new Set(sourceFiles())
  for (const holder of Object.keys(holders)) expect(files.has(holder)).toBe(true)
  const holding = Object.keys(holders).filter(
    file => identityReads(file, read(file, srcDir)).length > 0,
  )
  expect(holding.sort()).toEqual(Object.keys(holders).sort())
})
