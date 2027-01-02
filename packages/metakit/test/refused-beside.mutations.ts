/** `pnpm mutate packages/metakit/test/refused-beside.mutations.ts` */
const tests = ['packages/metakit/test/refused-beside.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a prepared rule refuses a record for a part no one looks at',
    'interpreterPrepare.ts',
    '!byRows && passesRefusal(op, values) ? whole(env, reads) : apply(values, reads)',
    'apply(values, reads)',
  ),
  mutation(
    'a residual refuses a record for a part no one looks at',
    'ops/residualize.ts',
    'if (Option.isSome(beside)) return literalOf(beside.value, current)',
    '',
  ),
  mutation(
    'a judge refuses a record for a part no one looks at',
    'ops/judge.ts',
    'if (Option.isSome(beside)) return beside.value',
    '',
  ),
  mutation(
    'a residual keeps the refusal of an operand beside one not known',
    'ops/residualize.ts',
    'isOpen && takesReading(op, index)',
    'false',
  ),
  mutation(
    'a residual keeps the refusal of an arm not yet taken',
    'ops/residualize.ts',
    `otherwise: keptRead(
            branch.otherwise,
            visit(branch.otherwise, env, elseFacts, true, waits),
          ),`,
    'otherwise: visit(branch.otherwise, env, elseFacts, true, waits),',
  ),
  mutation(
    'every operator is asked again',
    'ops/eval.ts',
    'isRefusedRead(value) && takesReading(op, at)',
    'false',
  ),
]
