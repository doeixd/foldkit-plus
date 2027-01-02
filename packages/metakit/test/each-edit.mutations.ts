const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/each-edit.test.ts'],
})
export default [
  edit(
    'Machine.each takes a sibling field as the destination',
    'listEdit',
    'segments.length === 1 && segments[0] === target',
    'segments.length === 1',
  ),
  edit(
    'specialize the packed write as an ordinary call',
    'passes/frontDefinition',
    'const destination = plan.targets[rhs]',
    'const destination = undefined',
  ),
  edit(
    'compile a row edit as a fresh list',
    'compileRowField',
    'lower(inner, node, takes, into)',
    'lower(inner, node, undefined, into)',
  ),
  edit(
    'partially judge a keyed child on its projected data',
    'machineEachFold',
    "Option.isSome(known) && Node.$is('Path')(sourceNode) ? lookup(sourceNode) : known",
    'known',
  ),
  edit(
    'carry projected rows into a residual guard',
    'machineEachFold',
    'reader.judge(sourceNode, partialEnv, true)',
    'source',
  ),
]
