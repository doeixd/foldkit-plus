const tests = ['packages/metakit/test/compiled-key-hold.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'load selector support for a field-only hold',
    '../src/loweredRows.ts',
    'pageHold<FieldPlan>(fieldHolding)',
    'pageHold<FieldPlan>(keyedHolding)',
  ),

  edit(
    'trust a partial list by shape alone',
    '../src/loweredRows.ts',
    'if (isPart(table))',
    'if (false)',
  ),
  edit(
    'lose the prior row under a structured key',
    '../src/loweredRows.ts',
    'probe: probeKey(selector)',
    'probe: () => undefined',
  ),
  edit(
    'skip the row hold of a structured list',
    '../src/loweredRows.ts',
    'const kept = positioned(holdAt(row, plan.row, prior(row), state))',
    'const kept = row',
  ),
  edit(
    'refuse an unindexable nested term',
    '../src/loweredRows.ts',
    "phase === 'term'\n      ? withIndex",
    'false\n      ? withIndex',
  ),
  edit(
    'Written trusts a mismatched selector',
    '../src/loweredWrittenTable.ts',
    'if (!selected || !reader.indexes(field))',
    'if (!selected)',
  ),
  edit(
    'forget the selector on indexed move',
    '../src/loweredSelector.ts',
    'return parts === undefined ? table : tableOf(table, parts)',
    'return table',
  ),
  edit(
    'move matches in their old places after losing the index',
    '../src/loweredStructured.ts',
    'return is(candidate, raw)',
    'return false',
  ),
  edit(
    'a structured edit trusts a different selector',
    '../src/loweredStructured.ts',
    "reader?.kind === 'selector' && reader.indexes(id)",
    "reader?.kind === 'selector'",
  ),
]
