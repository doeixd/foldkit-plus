/** Mutations for reading a caller's value once at each door, killed by `takers-read-once.test.ts`. */
const tests = ['packages/metakit/test/takers-read-once.test.ts']
const once = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  ...['keep', 'find'].map(name =>
    once(
      `${name} folds over a second reading of the list`,
      'ops/arr.ts',
      `fold(${name}Fold)(held,`,
      `fold(${name}Fold)(list,`,
    ),
  ),
  once(
    'reduce folds over a second reading of the list',
    'ops/arr.ts',
    'rowsOver(reduceFold, source, {',
    'rowsOver(reduceFold, toNode(list), {',
  ),
  once(
    'set order: decide whether a duration has an order by a second reading',
    'nodeOrder.ts',
    "typeof millis === 'number' && millis % 1 === 0",
    "typeof millis === 'number' && millis % 1 === 0 && held?.millis === millis",
  ),
  once(
    'sameRead: observe the same row anew for the second operand',
    'readBySchema.ts',
    'const b = operand(right)',
    'const b = readWhole(ast, right)',
  ),
  once(
    'termOf: hand the caller’s literal on, to be read at each place it is written',
    'ops/core.ts',
    '  isExpr(input) ? input : wrapNode(toNode(input))',
    '  input as Expr<Env, A>',
  ),
  once(
    'unheld: a literal is made of the caller’s value read again where no table was in it',
    'unheld.ts',
    "return changed || mode === 'literal' ? out : part",
    'return changed ? out : part',
  ),
  once(
    'History.generated: the entry keeps the caller’s input, not the one stepped',
    'historyBuild.ts',
    '        input: input.value,\n',
    '        input: givenInput,\n',
  ),
  once(
    'Visible.enqueue: keep the caller’s intent, to be read at each rebase',
    'journalVisibleCore.ts',
    '  const { intent, whole } = ownIntent(visible.machine, given)\n',
    '  const { intent, whole } = { intent: given, whole: true }\n',
  ),
  once(
    'Journal.routeOf: name the arm by a second reading',
    'journalRoute.ts',
    '  return { arm, states',
    '  return { arm: command.arm, states',
  ),
  once(
    'a structured key: write the text of a second reading',
    'keyRow.ts',
    '  return admits(key) ? keyText(key) : undefined',
    '  return admits(key) ? keyText(value) : undefined',
  ),
  once(
    'a structured move: find the row by a second reading of the key',
    'loweredStructured.ts',
    '  const raw = ownKey(key)',
    '  const raw = key',
  ),
  once(
    'Conformance.bundleVectors: read the slots and the answer each of the caller’s environment',
    'conformanceVectors.ts',
    '    const env = ownEnvironment(given)',
    '    const env = given',
  ),
  once(
    'Machine.applyObserved: compare the writes of one reading and apply those of another',
    'transitionObserve.ts',
    'const own = ownWrites(writes, settled)',
    'const own = writes',
  ),
  once(
    'the lowered applyObserved: compare the writes of one reading and apply those of another',
    'loweredObserved.ts',
    'of ownWrites(writes)',
    'of writes',
  ),
]
