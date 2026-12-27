const tests = ['packages/metakit/test/copy-put.test.ts']
const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/platform.ts', find, replace }],
  tests,
})
export default [
  mutation('an index Array.prototype holds is assigned', '!hasOwn(arrayProto, key) && ', ''),
  mutation(
    'an index Object.prototype holds is assigned to an array',
    '((proto === objectProto ||',
    '(proto === arrayProto || (proto === objectProto ||',
  ),
  mutation(
    'a prototype put under Array.prototype is not asked about',
    ' && protoOf(arrayProto) === objectProto)',
    ')',
  ),
]
