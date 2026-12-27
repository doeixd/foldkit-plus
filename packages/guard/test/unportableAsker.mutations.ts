/**
 * A value no two readers agree on, asked for before anything is decided, each
 * check broken in turn: `pnpm mutate packages/guard/test/unportableAsker.mutations.ts`.
 */
const tests = ['packages/guard/test/unportableAsker.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'SQL decides a part before it asks what it was given',
    '../../remote-drizzle/src/lowering.ts',
    'if (Option.isSome(problem)) throw new QueryCompileError(',
    'if (false && Option.isSome(problem)) throw new QueryCompileError(',
  ),
  edit(
    'Guard’s judge reads what no statement is written with',
    '../src/condition.ts',
    '  Option.isSome(inputProblem(condition, input))',
    '  false && Option.isSome(inputProblem(condition, input))',
  ),
  edit(
    'only text is asked about',
    '../../entity/src/expr/dependencies.ts',
    '? !Number.isFinite(value)',
    '? false',
  ),
  edit(
    'only numbers are asked about',
    '../../entity/src/expr/dependencies.ts',
    '? value.includes(String.fromCharCode(0))',
    '? false',
  ),
  edit(
    'a refusal leaves no word of which field',
    '../src/policyMembers.ts',
    'problem => Effect.logWarning(`[foldkit-guard] ${name}: ${problem}`)',
    '() => Effect.void',
  ),
]
