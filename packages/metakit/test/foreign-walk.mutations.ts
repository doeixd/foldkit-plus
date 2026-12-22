/** Mutations for `foreign-walk.test.ts`: `pnpm mutate packages/metakit/test/foreign-walk.mutations.ts`. */

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/foreign-walk.test.ts'],
})

export default [
  each(
    'a reduction’s operation is not visited',
    'nodeReads',
    'if (rows.op !== undefined) operation(rows.op)',
    '',
  ),
  each(
    'a fold’s source is not visited',
    'nodeReads',
    'visit(rowsSource(rows.over))\n        rowsBody',
    'rowsBody',
  ),
  each('a fold’s body is not visited', 'nodeReads', 'rowsBody(rows).forEach(visit)', ''),
  each('an operation’s arguments are not visited', 'nodeReads', 'args.forEach(visit)', ''),
  each(
    'a choice’s condition is not visited',
    'nodeReads',
    '[cond, then, otherwise].forEach(visit)',
    '[then, otherwise].forEach(visit)',
  ),
  each(
    'a match’s last arm is not visited',
    'nodeReads',
    ', ...Option.toArray(otherwise)].forEach(visit)',
    '].forEach(visit)',
  ),
  each(
    'a derived operation hides what defines it',
    'nodeReads',
    '=> foreignOps(node, true)',
    '=> foreignOps(node, false)',
  ),
  each(
    'a direct call includes what defines it',
    'nodeReads',
    '=> foreignOps(node, false)',
    '=> foreignOps(node, true)',
  ),
  each(
    'a recording pins the direct calls alone',
    'historyRecord',
    'for (const name of foreignNamesOf(arm)) foreignSet.add(name)',
    'for (const name of foreignNamesOf(arm, () => [])) foreignSet.add(name)',
  ),
  each(
    'the runner needs no implementation',
    'historyRunner',
    'foreignNamesOf(arm, foreignCallsIn)',
    'foreignNamesOf(arm, () => [])',
  ),
  each(
    'a history’s predicate may reduce by a foreign operation',
    'historySchema',
    'foreignCallsIn(node).length === 0',
    'foreignCallsIn(node).length >= 0',
  ),
  each(
    'a core-only copy keeps a foreign reduction',
    'historyBudget',
    'if (coreOnly && op !== undefined) throw new Error(CORE_ONLY)',
    '',
  ),
  each(
    'the checker counts what the host lacks of a direct call alone',
    'abstract/replay',
    'foreignRunBy(node)',
    'foreignRunBy(node).slice(0, 1)',
  ),
  each(
    'evidence is kept with a defining operation unnamed',
    'interpreterPrepare',
    'foreignRunBy(root)',
    'foreignRunBy(root).slice(0, 1)',
  ),
]
