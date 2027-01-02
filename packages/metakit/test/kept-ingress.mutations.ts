const copy = 'copyRow(row)'
const mutation = (name: string, replace: string) => ({
  name,
  edits: [{ file: '../src/keptIngress.ts', find: `const copy = ${copy}`, replace }],
  tests: ['packages/metakit/test/kept-ingress.test.ts'],
})

export default [
  {
    name: 'the copier splits aliases',
    edits: [
      {
        file: '../src/stateCopyForms.ts',
        find: 'memo ??= aliases<Nodes>(state)',
        replace: 'undefined',
      },
    ],
    tests: ['packages/metakit/test/kept-ingress.test.ts'],
  },
  mutation(
    'a refusal retries the caller row',
    `const first = ${copy}\n    const copy = isStop(first) ? ${copy} : first`,
  ),
  mutation(
    'a nested fallback rereads the start of the row',
    `Object.getOwnPropertyDescriptor(row, 'name')\n    const copy = ${copy}`,
  ),
]
