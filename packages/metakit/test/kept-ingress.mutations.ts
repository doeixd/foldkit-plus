const copy = 'copyUnder(ast, row, undefined, state, aliases(state))'
const mutation = (name: string, replace: string) => ({
  name,
  edits: [{ file: '../src/keptIngress.ts', find: `const copy = ${copy}`, replace }],
  tests: ['packages/metakit/test/kept-ingress.test.ts'],
})

export default [
  mutation('the copier splits aliases', 'const copy = copyUnder(ast, row, undefined, state)'),
  mutation(
    'a refusal retries the caller row',
    `const first = ${copy}\n    const copy = isStop(first) ? ${copy} : first`,
  ),
  mutation(
    'a nested fallback rereads the start of the row',
    `Object.getOwnPropertyDescriptor(row, 'name')\n    const copy = ${copy}`,
  ),
]
