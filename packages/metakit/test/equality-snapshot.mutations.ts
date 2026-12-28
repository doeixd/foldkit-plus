const tests = ['packages/metakit/test/equality-snapshot.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests,
})

export default [
  {
    name: 'direct equality invents an environment traversal for evaluated values',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'openedWhole(applyHeld(op, values, args, reads))',
        replace: 'openedWhole(applyHeld(op, values, args, reads ?? reading()))',
      },
    ],
    tests: ['packages/metakit/test/soundness-expr.test.ts'],
  },
  mutation(
    'evaluated equality compares the original object',
    'ops/eval',
    'const copy = comparisonOf(value, traversal)',
    'const copy = value',
  ),
  mutation(
    'printed equality compares the original object',
    'compileNode',
    "J.invoke(J.member(scope.reads, 'compare'), [value])",
    'value',
  ),
  mutation('comparison reuses identity-preserving path results', 'readOnce', 'apart: true,', ''),
  mutation(
    'comparison asks for the keys again',
    'readOnce',
    'reads: { ...reads, snapshots: undefined, options: undefined }',
    'reads: { ...reads, shape: directShape, snapshots: undefined, options: undefined }',
  ),
  mutation(
    'the path gives its private comparison copy to the caller',
    'loweredCopy',
    'end: whole,',
    'end: value => comparisonOf(whole(value), state),',
  ),
]
