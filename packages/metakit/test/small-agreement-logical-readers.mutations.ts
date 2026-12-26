/**
 * Each reader of `small-agreement-logical-readers.test.ts` left behind the others.
 * `pnpm mutate packages/metakit/test/small-agreement-logical-readers.mutations.ts`.
 */
const tests = ['packages/metakit/test/small-agreement-logical-readers.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name: `logical readers: ${name}`,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'a mapped row reaches the next stage without its declaration',
    'keptPipeline',
    'evaluateOperatorOver(keyOrder, op, current, outerEnv, into)',
    'evaluateOperatorOver(keyOrder, op, current, outerEnv)',
  ),
  each(
    'a foreign argument is handed as the term holds it',
    'operationParameter',
    'Result.isFailure(checked) ? checked : Result.succeed(held)',
    'Result.isFailure(checked) ? checked : Result.succeed(value)',
  ),
  each(
    "an opaque body under each is handed the parent's state",
    'machineEachRewrite',
    'state: elem,\n                input',
    'state: (env as { readonly state?: unknown }).state,\n                input',
  ),
  each(
    'a keyed list is not compared as its rows',
    'nodeText',
    '(tableRows(value) ?? value)\n\n/**\n * Two values',
    'value\n\n/**\n * Two values',
  ),
  each(
    'an emitted record is the one recorded only as one object',
    'historyWitness',
    'onSome: value => answerUnlike(expected[index], value, withheld),',
    "onSome: value => expected[index] === value ? Option.none() : Option.some<Unlike>('Differs'),",
  ),
  each(
    'a journal reads an emitted record back as one object only',
    'journalEntry',
    'yield* readsBack(yield* secretsAbsent(ran[i], ast, at), read[i], at)',
    'yield* readsBack(yield* secretsAbsent(ran[i], ast, at), undefined, at)',
  ),
  each(
    'one path under two Schemas is one term',
    'nodeKey',
    'within(node, scope, pathTermWithin)',
    'within(node, scope, pathKeyWithin)',
  ),
  // `Prove` asks the abstract checker first, so this one parts both.
  {
    name: 'logical readers: the abstract checker takes a record for its literal',
    edits: [
      {
        file: '../src/abstract/entail.ts',
        find: 'if (refusesNul(call.op) && ',
        replace: 'if (false && refusesNul(call.op) && ',
      },
      {
        file: '../src/abstract/entail.ts',
        find: 'if (refusesNaN.has(',
        replace: 'if (false && refusesNaN.has(',
      },
      {
        file: '../src/abstract/opsDecide.ts',
        find: '    if (isNull === true) return refuted()\n',
        replace:
          "    if (isNull === true) return refuted()\n    if (typeof literal === 'object') return proved('zone')\n",
      },
    ],
    tests,
  },
  each(
    'a term with a known part is settled as false',
    'ops/residualize',
    'const value = unheld(made.value, reads)',
    "const value = typeof made.value === 'object' ? null : made.value",
  ),
  each(
    'the judge takes a key it was not told for an absence',
    'ops/partial',
    'if (next === undefined) return Option.none()\n    current = next',
    'if (next === undefined) return Option.some(null)\n    current = next',
  ),
  each(
    'a written value is stored as the term holds it',
    'writeHolds',
    '  if (value === undefined) return undefined\n  if (onlyIfOption',
    "  if (value === undefined || typeof value === 'number') return value\n  if (onlyIfOption",
  ),
  each(
    'SQL takes a struct for a column',
    'sqlLowering',
    'return Option.exists(ast, holdsStruct)\n          ? unsupported(structRead(segments), current)\n          : Result.succeed(sourced(columnPiece(rel)',
    'return Option.exists(ast, () => false)\n          ? unsupported(structRead(segments), current)\n          : Result.succeed(sourced(columnPiece(rel)',
  ),
]
