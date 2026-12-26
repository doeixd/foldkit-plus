/**
 * The mutations `list-parameter.test.ts` kills: a list bound as one parameter
 * and each door's `parameterLimit`. Run with
 * `pnpm mutate packages/metakit-drizzle/test/list-parameter.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/list-parameter.test.ts']
const binding = '../../metakit/src/sqlBinding.ts'
const operators = '../../metakit/src/sqlOperators.ts'

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'a quote or a backslash in a listed text ends its cell on Postgres',
    binding,
    ".replaceAll(/[\"\\\\]/g, '\\\\$&')",
    '',
  ),
  mutation(
    'a list of numbers takes the type of the column it meets',
    binding,
    "parameterCast(items, 'operand', dialect)",
    "['', '']",
  ),
  mutation(
    'a listed text is compared by the column’s collation alone',
    '../../metakit/src/sqlPieces.ts',
    '? q`((${test(false)}) AND (${test(true)}))`',
    '? q`(${test(false)})`',
  ),
  mutation(
    'a null among the candidates is dropped, not unknown',
    operators,
    'present.length < candidates.length ? q`(${among} OR NULL)` : among',
    'among',
  ),
  mutation(
    'a limit that is no count is taken',
    binding,
    'if (!Number.isSafeInteger(limit) || limit < 0)',
    'if (false)',
  ),
  mutation(
    'a limit that is no count is refused only where a parameter is bound',
    '../../metakit/src/sqlRenderer.ts',
    'if (Option.isSome(noCount)) return Result.fail(noCount.value)',
    '',
  ),
  mutation(
    'a limit given as a text is shown',
    binding,
    "typeof limit === 'number' ? limit : `a ${typeof limit}`",
    'limit',
  ),
  mutation(
    'the caller’s limit is not read',
    binding,
    'stated ?? PARAMETER_LIMIT[dialect]',
    'PARAMETER_LIMIT[dialect]',
  ),
]
