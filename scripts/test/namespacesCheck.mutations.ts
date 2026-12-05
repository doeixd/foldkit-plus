/**
 * The check for exported object literals of functions:
 * `pnpm mutate scripts/test/namespacesCheck.mutations.ts`.
 */
const file = '../namespaces-check.mjs'
const tests = ['scripts/test/namespacesCheck.test.ts']

export default [
  {
    name: 'a method is not a function member',
    edits: [{ file, find: '        ts.isMethodDeclaration(property) ||\n', replace: '' }],
    tests,
  },
  {
    name: 'a spread is not a function member',
    edits: [{ file, find: '        ts.isSpreadAssignment(property) ||\n', replace: '' }],
    tests,
  },
  {
    name: 'a lowercase import is not a function',
    edits: [
      {
        file,
        find: '(imported.has(name) && /^[a-z]/.test(name))',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'Object.freeze hides the literal',
    edits: [
      { file, find: "node.expression.getText() === 'Object.freeze' &&", replace: 'false &&' },
    ],
    tests,
  },
  {
    name: 'a local exported by name is missed',
    edits: [
      {
        file,
        find: 'if (literals.has(local)) exported.push([element.name.text, literals.get(local)])',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a default export is missed',
    edits: [
      {
        file,
        find: "if (ts.isObjectLiteralExpression(value)) exported.push(['default', value])",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a value naming its type is found',
    edits: [{ file, find: '  if (declaration.type !== undefined) return true\n', replace: '' }],
    tests,
  },
  {
    name: 'as const names a type',
    edits: [{ file, find: "node.type.typeName.getText() === 'const'", replace: 'false' }],
    tests,
  },
  {
    name: 'a stale list entry is not reported',
    edits: [{ file, find: '    if (!found.has(key))', replace: '    if (false)' }],
    tests,
  },
  {
    name: 'a listed debt hides nothing',
    edits: [{ file, find: '...lists.debt]', replace: ']' }],
    tests,
  },
]
