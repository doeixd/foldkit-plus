const probe = (name: string, source: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${source}.ts`, find, replace }],
  tests: ['packages/metakit/test/declared-emits-each.test.ts'],
})

export default [
  probe(
    'Machine.each emits from the first row regardless of the addressed key',
    'machineEach',
    'rowsOver(findFold, listNode, { where: matchesKey, value: toElement(node), binder })',
    'rowsOver(findFold, listNode, { value: toElement(node), binder })',
  ),
  probe(
    'compilation drops a present value after Machine.each',
    'compileLower',
    '[field, lower(at, node)] as const',
    '[field, J.value(null)] as const',
  ),
  probe(
    'Machine.each loses the emitted field name',
    'machineEach',
    '[name, rewriteEmitNode(node)] as const',
    "['other', rewriteEmitNode(node)] as const",
  ),
]
