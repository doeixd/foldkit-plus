/**
 * Each way a value a fold still waits on would be baked into what partial evaluation leaves, or
 * the judge would name reads the residual does not keep:
 *   `pnpm mutate packages/metakit/test/residual-waits.mutations.ts`
 */
const tests = [
  'packages/metakit/test/residual-waits.test.ts',
  'packages/metakit/test/residual-row-reads.test.ts',
]
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/ops/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a kept fold keeps its source as it was judged',
    'partialRows.ts',
    'waits && !isKeptForWaiting ? reader.judge(sourceNode, partialEnv, true) : source',
    'source',
  ),
  mutation(
    'a fold hands on a row that still waits',
    'partialRows.ts',
    'if (reader.waits && holdsRow(combined)) return kept()',
    '',
  ),
  mutation(
    'a read bakes in a value that waits',
    'residualize.ts',
    'waits && holdsRow(value)',
    'false',
  ),
  mutation(
    'a call bakes in the row it takes',
    'residualize.ts',
    'ofArgs || asksHeld(op, index)',
    'asksHeld(op, index)',
  ),
  mutation(
    'a call that gives a number keeps the rows it counts',
    'waits.ts',
    "waits && (op.returns === 'object' || op.returns === 'operand')",
    'waits',
  ),
  mutation(
    'an arm bakes in the row it gives',
    'residualize.ts',
    'visit(branch.then, env, thenFacts, true, waits)',
    'visit(branch.then, env, thenFacts, true)',
  ),
  mutation(
    'a case bakes in the row it gives',
    'residualize.ts',
    'keptRead(arm, visit(arm, env, activeFacts, true, waits))] as const',
    'keptRead(arm, visit(arm, env, activeFacts, true))] as const',
  ),
  mutation(
    'a body bakes in the row it hands on',
    'residualize.ts',
    'visit(body, outer, activeFacts, true, waits)',
    'visit(body, outer, activeFacts, true)',
  ),
  mutation(
    'the judge names no read of a value that waits',
    'judge.ts',
    'waits && holdsRow(value) ? open() : value',
    'value',
  ),
  mutation(
    'a fold of what its rows give waits on nothing of them',
    'waits.ts',
    'part => contains(part, asksStored(rows))',
    '() => false',
  ),
  mutation(
    'a row read as it is stored is read from what its Schema gave',
    'waits.ts',
    "return !(isConverted && forms.terminal === 'logical')",
    'return false',
  ),
  mutation(
    'every read of a row keeps its list',
    'waits.ts',
    'bound === undefined || Option.isSome(ast)',
    'bound === undefined',
  ),
  mutation(
    'a list holds no row',
    'waits.ts',
    'rows === undefined || rows.some(holdsRow)',
    'rows === undefined',
  ),
]
