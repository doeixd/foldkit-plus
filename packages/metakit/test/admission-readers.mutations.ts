/**
 * Mutations proving `admission-readers.test.ts` catches a reader that asks
 * some of the checks an input or supplied value owes:
 *   `pnpm mutate packages/metakit/test/admission-readers.mutations.ts`
 */
const tests = ['packages/metakit/test/admission-readers.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'assemble keeps the live check of an input alone',
    'transitionReassemble.ts',
    'input: [...live.accepts.input, ...recordedChecks(recorded.input)]',
    'input: live.accepts.input',
  ),
  one(
    'assemble keeps the live check of a supplied value alone',
    'transitionReassemble.ts',
    'supplied: [...live.accepts.supplied, ...recordedChecks(recorded.supplied)]',
    'supplied: live.accepts.supplied',
  ),
  one(
    'Transition.refusal asks the first check of an input',
    'guardExplain.ts',
    'admittedBy(accepts, view) ? Option.none()',
    'admittedBy(accepts.slice(0, 1), view) ? Option.none()',
  ),
  one(
    'Transition.refusal asks the first check of a supplied value',
    'guardExplain.ts',
    'view => admittedBy(accepts, view)) !== true',
    'view => admittedBy(accepts.slice(0, 1), view)) !== true',
  ),
  one(
    'a compiled step asks the first check',
    'compileLower.ts',
    'const owed = copiedUnder(checks)',
    'const owed = copiedUnder(checks).slice(0, 1)',
  ),
  one(
    'a loaded step copies under the first check, which refuses nothing more',
    'interpreterLoad.ts',
    'Object.freeze({ input: input.value,',
    'Object.freeze({ input: input.value.slice(0, 1),',
  ),
  one(
    'what is no list of checks is a list of none',
    'acceptedBy.ts',
    'if (!isArray(given)) return Option.none()',
    'if (!isArray(given)) return Option.some([])',
  ),
  one(
    'a list of checks with a hole is read without it',
    'acceptedBy.ts',
    "if (typeof item !== 'object' || item === null) return Option.none()",
    "if (typeof item !== 'object' || item === null) continue",
  ),
  one(
    'a list of checks with a hole is read from its prototype',
    'acceptedBy.ts',
    'hasOwn(list, at) ? list[at] : undefined',
    'list[at]',
  ),
  one(
    'a compiled step leaves out a check with no plain form',
    'compileLower.ts',
    "onNone: () => refuse(scope(at), 'a check that has no plain form'),",
    'onNone: () => [],',
  ),
  one(
    'Machine.each hides the recorded check of the child',
    'machineEachInput.ts',
    '    accepts: rec.accepts.map(check =>\n',
    '    accepts: rec.accepts.slice(1).map(check =>\n',
  ),
  one(
    'the hash reads no recorded check of the input',
    'transitionHash.ts',
    'Effect.forEach(entry.accepts, check => hashableCheck(check, `recorded.${part}`))',
    "Effect.forEach(part === 'input' ? entry.accepts.slice(1) : entry.accepts, check => hashableCheck(check, `recorded.${part}`))",
  ),
]
