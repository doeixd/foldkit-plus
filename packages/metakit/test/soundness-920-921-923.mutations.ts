/**
 * Mutations verifying that `soundness-920-921-923.test.ts` catches regressions
 * in the #920 (P7), #921 (P5), and #923 (H4) soundness fixes.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-920-921-923.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-920-921-923.test.ts']
const assemble = '../src/transitionAssemble.ts'
const reassemble = '../src/transitionReassemble.ts'
const load = '../src/interpreterLoad.ts'
const stages = '../src/loadedStages.ts'
const loadable = '../src/bundleLoadable.ts'
const machineTypes = '../src/machineTypes.ts'

export default [
  // #920 (P7): stale write hold plans on reassembly
  {
    name: 'P7: drop the destination Array plan when no element needs a hold',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'return Option.some(HoldPlan.Array({ elements: [], rest }))',
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'P7: deduplicate a destination Array like a Set',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'if (Node.isRefusal(rows) || (elements.length === 0 && Option.isNone(rest))) return rows',
        replace:
          'if (Node.isRefusal(rows)) return rows\n  if (elements.length === 0 && Option.isNone(rest)) return Array.from(new Set(rows))',
      },
    ],
    tests,
  },
  {
    name: 'P7: transitionAssemble spreads old write, leaking stale holds/optionHold',
    edits: [
      {
        file: assemble,
        find: 'Array.from(parts.writes, ({ target, value }) => ({\n    target: snapshotStrings(target),\n    value,',
        replace:
          'Array.from(parts.writes, ({ target, value, ...write }) => ({\n    ...write,\n    target: snapshotStrings(target),\n    value,',
      },
      {
        file: assemble,
        find: 'writes: writes.map(({ target, value }) => {',
        replace: 'writes: writes.map(({ target, value, ...write }) => {',
      },
      {
        file: assemble,
        find: "        _tag: 'WriteEquation' as const,\n",
        replace: "        ...write,\n        _tag: 'WriteEquation' as const,\n",
      },
    ],
    tests,
  },

  // #921 (P5): admission checks required in assemble, load, and encodeLoadable
  {
    name: 'P5: transitionAssemble allows parts with no stateSchema and no carried owners',
    edits: [
      {
        file: assemble,
        find: '  if (Option.isNone(stateSchema) && carried.length === 0 && !admitted) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'P5: Interpreter.load accepts empty keeps',
    edits: [
      {
        file: load,
        find: "  if (kept.length === 0) return Result.fail(new MissingAdmission({ of: 'state' }))\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'P5: encodeLoadable writes a loadable definition with empty keeps',
    edits: [
      {
        file: loadable,
        find: '    if (keeps.length === 0) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },

  // #923 (H4): read-once input/supplied on loaded steps and loaded machine arms
  {
    name: 'H4: Interpreter.load skips read-once input stage',
    edits: [
      {
        file: stages,
        find: "  const input = Option.some(admittedStages(accepts.input, 'Input'))",
        replace: '  const input = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H4: Interpreter.load skips read-once supplied stage',
    edits: [
      {
        file: stages,
        find: "  const supplied = Option.some(admittedStages(accepts.supplied, 'Supplied'))",
        replace: '  const supplied = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H4: loaded admittedStage skips decoded-form check',
    edits: [
      {
        file: stages,
        find: '    return decoded(guide, read.value)',
        replace: '    return true',
      },
    ],
    tests,
  },
  {
    name: 'H4: loaded admittedStage collapses Unreadable to Invalid',
    edits: [
      {
        file: stages,
        find: 'return Result.fail(Failure.Unreadable({ at: placeOf(read.why.at), kind: read.why.kind }))',
        replace: 'return Result.fail(Failure.Invalid({ at: [] }))',
      },
    ],
    tests,
  },
  {
    name: 'H4: withStateSchema drops recorded accepts/keeps of a loaded arm',
    edits: [
      {
        file: '../src/transitionPreserve.ts',
        find: '    ensures: source.ensures,\n    keeps: source.keeps,\n  })',
        replace: '    ensures: source.ensures,\n  })',
      },
    ],
    tests,
  },
]
