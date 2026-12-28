const tests = ['packages/metakit/test/equality-snapshot.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests,
})

export default [
  mutation(
    'evaluated equality compares the original object',
    'ops/eval',
    'const copy = comparisonOf(value, reads)',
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
