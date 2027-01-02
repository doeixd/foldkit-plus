const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/nested-edits.test.ts'],
})
export default [
  edit(
    'project an untouched value in the synthesized patch',
    'readRowField',
    'Option.getOrNull(readAt(path.segments, element))',
    'run(path, env)',
  ),
  edit(
    'lower inherited storage as a term',
    'compileRowField',
    'inherit: path =>',
    'inherit: path => path.bound !== undefined ? lower(inner, path) :',
  ),
  edit(
    'drop a target below the first field of a nested record',
    'readRowField',
    'if (writes === true) return write(node, path)',
    'if (writes === true) return view.whole(node)',
  ),
]
