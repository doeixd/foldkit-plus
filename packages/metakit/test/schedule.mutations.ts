/**
 * Each mutation reorders two stages in the kernel's one order
 * (`writeStepOrder.ts`), once per reader: every reader follows it, so each
 * reader's own test, which holds it to §6, must fail.
 */
const order = '../src/writeStepOrder.ts'
const readers = {
  step: 'packages/metakit/test/schedule-step.test.ts',
  compile: 'packages/metakit/test/schedule-compile.test.ts',
  each: 'packages/metakit/test/schedule-each.test.ts',
  sql: 'packages/metakit/test/schedule-sql.test.ts',
}

const writeOrder = "['Variant', 'InsideOption', 'MissingParent', 'Hold', 'Mutate']"

const swaps = [
  {
    name: 'the supplied values are checked before the input',
    find: "  'Input',\n  'Supplied',\n  'State',\n  'Guard',",
    replace: "  'Supplied',\n  'Input',\n  'State',\n  'Guard',",
  },
  {
    name: 'the guard runs before the supplied values are checked',
    find: "  'Supplied',\n  'State',\n  'Guard',",
    replace: "  'Guard',\n  'Supplied',\n  'State',",
  },
  {
    name: 'emits are evaluated before write values',
    find: "  'WriteValues',\n  'EmitValues',",
    replace: "  'EmitValues',\n  'WriteValues',",
  },
  {
    name: 'writes are made before emits are evaluated',
    find: "  'EmitValues',\n  'Writes',",
    replace: "  'Writes',\n  'EmitValues',",
  },
  {
    name: 'a write is held before its variant is checked',
    find: writeOrder,
    replace: "['Hold', 'Variant', 'InsideOption', 'MissingParent', 'Mutate']",
  },
  {
    name: 'a write is held before its parent is checked',
    find: writeOrder,
    replace: "['Variant', 'InsideOption', 'Hold', 'MissingParent', 'Mutate']",
  },
  {
    name: "a write's parent is checked before the Options above it",
    find: writeOrder,
    replace: "['Variant', 'MissingParent', 'InsideOption', 'Hold', 'Mutate']",
  },
]

/** Why a reader's test cannot see a swap. */
const blind: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  each: {
    "a write's parent is checked before the Options above it":
      'Machine.each refuses, when it is built, a child that writes inside an Option, so no row step meets that check',
  },
  // Writes before emits is the one swap it sees: the step then refuses before it evaluates an
  // emit, so a refused emit no longer refuses the step, and SQL's screen still leaves the row.
  sql: Object.fromEntries(
    swaps
      .filter(({ name }) => name !== 'writes are made before emits are evaluated')
      .map(({ name }) => [
        name,
        "SQL refuses only the input before it reads a row (Sql.toUpdate takes no supplied values), and its screen leaves a row unwritten whichever stage refuses, so no order of stages changes SQL's answer",
      ]),
  ),
}

export default swaps.flatMap(swap =>
  Object.entries(readers).map(([reader, test]) => ({
    name: `${swap.name} (${reader})`,
    edits: [{ file: order, find: swap.find, replace: swap.replace }],
    tests: [test],
    ...(blind[reader]?.[swap.name] === undefined ? {} : { survives: blind[reader][swap.name] }),
  })),
)
