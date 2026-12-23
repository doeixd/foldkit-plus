/**
 * `pnpm mutate packages/metakit/test/small-agreement.mutations.ts`: per
 * reader of absence and the step's stages, one mutation that breaks its use
 * of the kernel (W12 item 74's done-when), each killed by the agreement on
 * every small input.
 */
const tests = ['packages/metakit/test/small-agreement.test.ts']

export default [
  {
    name: "the loaded step's hold ignores the write's absence (row 290)",
    edits: [
      {
        file: '../src/interpreterLoad.ts',
        find: 'hold: (value, before) => (value === null ? heldAbsence(forms, write, before) : value)',
        replace: 'hold: value => value',
      },
    ],
    tests,
  },
  {
    name: "the loaded step's State stage takes the start as given (row 290)",
    edits: [
      {
        file: '../src/interpreterLoad.ts',
        find: 'return copied.ok ? Result.succeed(copied.state) : Result.fail(refusedOf(copied.why))',
        replace: 'return Result.succeed(given)',
      },
    ],
    tests,
  },
  {
    name: 'the compiled step walks the stages in the wrong order',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: '  for (const stage of StepOrder) {',
        replace: '  for (const stage of [...StepOrder].reverse()) {',
      },
    ],
    tests,
  },
  {
    name: 'the Abstract checker reads every written null as a key left out',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "        if (absence.absentWrite === 'omit') return proved('concrete')",
        replace: "        if (absence.absentWrite !== undefined) return proved('concrete')",
      },
    ],
    tests,
  },
  {
    name: 'the Z3 prover reads a null as fitting every place',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "const nullFits = (info: PathInfo): boolean => info.nullWrite === 'fits'",
        replace: 'const nullFits = (info: PathInfo): boolean => info.nullWrite !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'SQL writes beneath a parent without asking whether it holds a value',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    if (!mayHoldNoValue(ast.value)) continue',
        replace: '    if (mayHoldNoValue(ast.value) || true) continue',
      },
    ],
    tests,
  },
  {
    name: 'the reference stores a written null as null wherever it holds no value',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '        ? heldAbsence(forms, write, before)\n',
        replace: '        ? null\n',
      },
    ],
    tests,
  },
  {
    name: 'the reference holds a write in the Option the place held before, whatever its Schema says (#916)',
    edits: [
      {
        file: '../src/writeHoldRun.ts',
        find: '  if (!isEffectOption(held) || plan?.holdsOption === true)',
        replace: '  if (!isEffectOption(held))',
      },
    ],
    tests,
  },
  {
    name: 'the reference stores a value at a union beside an Option as it is, even where only the Option admits it (#916)',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: '): boolean => beside.inside(kept) && (holdsOption || !beside.bare(value))',
        replace: '): boolean => beside.inside(kept) && holdsOption',
      },
    ],
    tests,
  },

  // The floors: a sweep that asks less, or meets no refusal of a kind, says so.
  {
    name: 'the absence row sweeps the smallest machines alone',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: 'smallSteps(scope.schemaSize)',
        replace: 'smallSteps(scope.schemaSize - 1)',
      },
    ],
    tests,
  },
  {
    name: 'the refusal row has no step whose guard refuses',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: '      refusalSteps(),',
        replace: '      refusalSteps().filter((_, at) => at !== 1),',
      },
    ],
    tests,
  },
  {
    name: 'the refusal row has no step that leaves its Schema',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: '      refusalSteps(),',
        replace: '      refusalSteps().slice(0, 2),',
      },
    ],
    tests,
  },
  {
    name: 'the refusal row has no step whose two writes both refuse',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: '      refusalSteps(),',
        replace: '      refusalSteps().slice(1),',
      },
    ],
    tests,
  },
  {
    name: 'the portability row leaves out the steps over a text',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: 'portableSteps(), readers',
        replace: 'portableSteps().slice(0, -3), readers',
      },
    ],
    tests,
  },
  {
    name: 'the undeclared-key row leaves out the Option of a struct',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: '      undeclaredKeySteps(),',
        replace: '      undeclaredKeySteps().slice(0, -2),',
      },
    ],
    tests,
  },
  {
    name: 'the rows are asked no input their Schema refuses',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: 'filter(typed.isInput)',
        replace: 'filter(typed.isInput).filter(each => isInputAdmitted(each))',
      },
    ],
    tests,
  },
  {
    name: 'the rows are asked no start their Schema refuses',
    edits: [
      {
        file: './small-agreement.test.ts',
        find: 'filter(typed.isState)',
        replace: 'filter(typed.isState).filter(each => isAdmitted(each))',
      },
    ],
    tests,
  },
]
