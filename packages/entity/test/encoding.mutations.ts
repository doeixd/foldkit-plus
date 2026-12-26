/**
 * The refusal of a decoded input or literal, dropped at each door in turn:
 * `pnpm mutate packages/entity/test/encoding.mutations.ts`.
 */
const encoding = ['packages/entity/test/encoding.test.ts']

const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = encoding,
) => ({ name, edits: [{ file: `../src/${file}`, find, replace }], tests })

export default [
  mutation(
    'every input is taken as given',
    'given.ts',
    'value === undefined || value === null || admitted(ast, value)',
    'true',
  ),
  mutation(
    'an input not given is refused',
    'given.ts',
    'value === undefined || value === null || admitted(ast, value)',
    'admitted(ast, value)',
  ),
  mutation(
    'a run asks nothing of its where',
    'evaluate.ts',
    '  checkGiven(body, body.where, input)\n  checkTermsGiven',
    '  checkTermsGiven',
  ),
  mutation('a run asks nothing of its order', 'evaluate.ts', 'checkTermsGiven(terms, input)', ''),
  mutation('compareRows asks nothing', 'rowOrder.ts', 'checkTermsGiven(terms, scope.input)', ''),
  mutation(
    'Judge.query asks nothing',
    'evaluate.ts',
    '  checkGiven(body, body.where, input)\n  // Every predicate is asked',
    '  // Every predicate is asked',
  ),
  mutation(
    'Judge.predicate asks nothing',
    'evaluate.ts',
    'checkGiven(predicate, [predicate], options.input ?? {})\n  return verdictOf(',
    'return verdictOf(',
  ),
  mutation(
    'Judge.pins asks nothing',
    'evaluate.ts',
    'for (const predicate of predicates) checkGiven(predicate, [predicate], options.input ?? {})',
    '',
  ),
  mutation(
    'a value or a truth asked alone asks nothing',
    'evaluate.ts',
    'checkGiven(key, [node], over.input)',
    '',
  ),
  mutation(
    'an exists filter keeps its inputs to itself',
    'expr/dependencies.ts',
    'inner.inputs.forEach((asts, key) => addInput(found, key, asts))',
    '',
  ),
  mutation('Expr.eq takes a decoded literal', 'expr/logic.ts', "checkForms('eq', ...sides)", ''),
  mutation('Expr.in takes a decoded literal', 'expr/logic.ts', "checkForms('in', ...sides)", ''),
  mutation(
    'SQL binds an input it cannot read',
    '../../remote-drizzle/src/lowering.ts',
    'if (Option.isSome(refused)) throw',
    'if (false) throw',
    ['packages/remote-drizzle/test/compile.test.ts'],
  ),
]
