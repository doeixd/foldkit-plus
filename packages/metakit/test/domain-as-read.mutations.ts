/**
 * The domain of an answer as a step reads it:
 *   `pnpm mutate packages/metakit/test/domain-as-read.mutations.ts`
 */
const mutation = (name: string, find: string, replace: string, file = 'abstract/domain') => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/domain-as-read.test.ts'],
})

export default [
  mutation(
    'a value is covered as it is held alone',
    'const apart = termText(held, reject, undefined, normalizeRead)',
    'const apart = held',
  ),
  mutation(
    'any value a read changes is left out',
    'return Result.isFailure(refused) ? refused : checked',
    'return Result.fail(WholeFailure.Invalid({ at: [] }))',
  ),
  mutation(
    'an undefined is read as the null it is not stored as',
    '    return part\n  }\n  if (typeof value',
    '    return part ?? null\n  }\n  if (typeof value',
    'termText',
  ),
  mutation(
    'what an Option holds is not read',
    'const next = visit(option.held, at?.inside())',
    'const next = option.held',
    'termText',
  ),
  mutation(
    'what a set holds is not read',
    'return next === rows ? part : setFromRows(next)',
    'return part',
    'termText',
  ),
  mutation(
    'what a keyed list holds is not read',
    'return next !== rows && isArray(next) ? termRebuild(part, next) : part',
    'return part',
    'termText',
  ),
  mutation(
    'a field under a symbol is lost',
    'const keys = shape.ownKeys(part)',
    'const keys = Object.keys(part)',
    'termText',
  ),
  mutation(
    'check record values but retain unread keys',
    "const name = data && typeof key === 'string' ? wellFormed(key) : key",
    'const name = key',
    'termText',
  ),
  mutation(
    'admit a refused read as though the held value alone decided',
    'return Result.fail(rejected)',
    'return checked',
  ),
  mutation(
    'the state after is asked for as it is read',
    'const check = declaredCheck(schema)\n  return (value: unknown): boolean => invalid(check, value)',
    'const check = domainCheck(schema)\n  return (value: unknown): boolean => invalid(check, value)',
    'abstract/replay',
  ),
  mutation(
    "a counterexample's input need not be covered",
    '      admits(inputCheck, input) &&\n',
    '',
    'abstract/replay',
  ),
]
