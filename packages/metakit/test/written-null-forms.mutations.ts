/**
 * `pnpm mutate packages/metakit/test/written-null-forms.mutations.ts`: each
 * place that decides the form a written null is stored in, broken once, and
 * killed by the table of forms by doors (#926).
 */
const tests = ['packages/metakit/test/written-null-forms.test.ts']

const planFile = '../src/writeHoldsOf.ts'
const writeFile = '../src/absenceWrite.ts'

export default [
  {
    name: 'an Option place that admits a null or an undefined too stores a none over either',
    edits: [
      {
        file: planFile,
        find: 'absenceKinds.every(kind => kind === given || !forms[kind])',
        replace: "absenceKinds.every(kind => kind === given || kind !== 'omitted' || !forms[kind])",
      },
    ],
    tests,
  },
  {
    name: 'a null held is not kept',
    edits: [{ file: writeFile, find: '    if (forms.null) return previous\n', replace: '' }],
    tests,
  },
  {
    name: 'an undefined held is not kept',
    edits: [{ file: writeFile, find: '    if (forms.undefined) return previous\n', replace: '' }],
    tests,
  },
  {
    name: 'a key left out is written',
    edits: [{ file: writeFile, find: '    if (forms.omitted) return leftOut\n', replace: '' }],
    tests,
  },
  {
    name: 'the compiled step keeps no null held',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: "    if (admits('null')) return previous\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a compiled patch stores an undefined its plan gives as a null',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: '    const value = values[index]\n',
        replace: '    const value = values[index] === undefined ? null : values[index]\n',
      },
    ],
    tests,
  },
  {
    name: 'a patched row field is held by the plan that stores no null, in every reader',
    edits: [
      {
        file: planFile,
        find: '    : withAbsence(ast, body, Option.isSome(optionTargetInner(current)))',
        replace: '    : body',
      },
    ],
    tests,
  },
  {
    name: 'a patch refuses a null itself, away from the write of the list',
    edits: [{ file: planFile, find: "absenceOf(ast).absentWrite === 'refused'", replace: 'false' }],
    tests,
  },
  {
    name: 'a kept command is held as if nothing was sent',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: 'finishSent(keep.toTag, recorded(inputCopy)',
        replace:
          'finishSent(keep.toTag, plan => Option.match(plan, { onNone: () => inputCopy, onSome: each => each.hold(inputCopy) })',
      },
    ],
    tests,
  },
  {
    name: 'an upcast command`s input is held by the plan that stores no null',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: "import { writePlanOf } from './writeHoldsOf.js'",
        replace: "import { compileHoldPlan as writePlanOf } from './writeHoldsOf.js'",
      },
    ],
    tests,
  },
  {
    name: 'a loaded step is not told the form its place holds',
    edits: [
      {
        file: '../src/interpreterLoad.ts',
        find: 'heldAbsence(forms, write, previous, absent !== true)',
        replace: 'heldAbsence(forms, write, 1, true)',
      },
    ],
    tests,
  },
]
