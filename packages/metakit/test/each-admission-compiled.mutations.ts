/**
 * Mutations for the compiled `Machine.each`'s check of the row it addresses:
 *   `pnpm mutate packages/metakit/test/each-admission-compiled.mutations.ts`
 */
const tests = ['packages/metakit/test/each-admission-compiled.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  edit(
    'a compiled guard is asked of a row no check admitted',
    'compileRows.ts',
    'if (eachStarted === undefined) return guard',
    'if (true) return guard',
  ),
  {
    ...edit(
      'a compiled guard reads the row it was handed, not the checked copy',
      'compileRows.ts',
      'J.assign(element, J.invoke(eachStarted, [J.name(element)])),',
      'J.invoke(eachStarted, [J.name(element)]),',
    ),
    survives:
      "every compiled step copies its whole start (`State`) before a guard runs, so the row handed over is already MetaKit's own copy; the copy is passed so the guard's input is the checked one by construction",
  },
  edit(
    "a compiled guard's refusal hides the row's own",
    'loweredStep.ts',
    "why: refusal.cause ?? { _tag: 'GuardRefused', refusal }",
    "why: { _tag: 'GuardRefused', refusal }",
  ),
  edit(
    'a started row is refused as a written one',
    'loweredWritten.ts',
    "row, [], row, copying(), guide, 'State')",
    'row, [], row, copying(), guide)',
  ),
  edit(
    "a child's check with no plain form is left out",
    'compileRows.ts',
    "onNone: () => refuse(scope, 'a row Schema whose whole check has no plain form', rows),",
    'onNone: () => [{ _tag: "Any" }, at] as never,',
  ),
  {
    name: 'a host step checks a started row as a page does',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: '    startedRow: (\n      owners: Owners,\n      base: unknown,\n      list: ReadonlyArray<string>,\n      keyField: string,\n      row: unknown,\n    ): unknown => startedRow(owners, base, list, keyField, row, guide),',
        replace: '',
      },
    ],
    tests,
  },
]
