/**
 * `pnpm mutate packages/metakit/test/small-agreement.mutations.ts`: per
 * reader of absence and the step's stages, one mutation that breaks its use
 * of the kernel (W12 item 74's done-when), each killed by the agreement on
 * every small input. The loaded bundle's is owed: its use of the kernel is
 * being moved by row 290 (`#880`), and an anchor in code not yet committed
 * would not hold on `main`.
 */
const tests = ['packages/metakit/test/small-agreement.test.ts']

export default [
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
        find: '          : heldAbsence(forms, write, previous, !absent)',
        replace: '          : null',
      },
    ],
    tests,
  },
]
