/**
 * The domain of an answer as a step reads it:
 *   `pnpm mutate packages/metakit/test/domain-as-read.mutations.ts`
 */
const mutation = (name: string, find: string, replace: string, file = 'domain') => ({
  name,
  edits: [{ file: `../src/abstract/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/domain-as-read.test.ts'],
})

export default [
  mutation(
    'a value is covered as it is held alone',
    'const read = asRead(checked.success)',
    'const read = checked.success',
  ),
  mutation(
    'any value a read changes is left out',
    'return Result.isFailure(admitted) ? admitted : checked',
    'return Result.fail(WholeFailure.Invalid({ at: [] }))',
  ),
  mutation(
    'an undefined is read as the null it is not stored as',
    "if (typeof value === 'string' || typeof value === 'number') return readHeld(value)",
    "if (typeof value !== 'object') return readHeld(value)",
  ),
  mutation(
    'what an Option holds is not read',
    'const held = asRead(option.held)',
    'const held = option.held',
  ),
  mutation(
    'what a set holds is not read',
    'return read === undefined ? value : new Set(read)',
    'return value',
  ),
  mutation(
    'what a keyed list holds is not read',
    'return read === undefined ? value : value.rebuild(read)',
    'return value',
  ),
  mutation('a field under a symbol is lost', 'const out = { ...value }', 'const out = {}'),
  mutation(
    'the state after is asked for as it is read',
    'const check = declaredCheck(schema)\n  return (value: unknown): boolean => invalid(check, value)',
    'const check = domainCheck(schema)\n  return (value: unknown): boolean => invalid(check, value)',
    'replay',
  ),
  mutation(
    "a counterexample's input need not be covered",
    '      admits(inputCheck, input) &&\n',
    '',
    'replay',
  ),
]
