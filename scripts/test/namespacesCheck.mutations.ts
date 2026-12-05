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
  {
    name: 'a star import exported by name is not a namespace export',
    edits: [
      {
        file,
        find: '        if (starImports.has((element.propertyName ?? element.name).text))\n',
        replace: '        if (false)\n',
      },
    ],
    tests,
  },
  {
    name: 'a star import is not a bound namespace',
    edits: [
      {
        file,
        find: '    if (ts.isNamespaceImport(bindings)) bound.add(bindings.name.text)\n    else',
        replace: '    if (ts.isNamespaceImport(bindings)) void bindings\n    else',
      },
    ],
    tests,
  },
  {
    name: 'every named import is a namespace',
    edits: [
      {
        file,
        find: '!element.isTypeOnly && namespaces.has((element.propertyName ?? element.name).text)',
        replace: '!element.isTypeOnly',
      },
    ],
    tests,
  },
  {
    name: 'a destructuring inside a function is not read',
    edits: [
      {
        file,
        find: '    ts.forEachChild(node, visit)\n  }\n  visit(source)',
        replace:
          '    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit)\n  }\n  visit(source)',
      },
    ],
    tests,
  },
]
