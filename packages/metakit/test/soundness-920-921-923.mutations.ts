/**
 * Mutations verifying that `soundness-920-921-923.test.ts` catches regressions
 * in the #920 (P7), #921 (P5), and #923 (H4) soundness fixes.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-920-921-923.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-920-921-923.test.ts']
const assemble = '../src/transitionAssemble.ts'
const load = '../src/interpreterLoad.ts'
const loadable = '../src/bundleLoadable.ts'
const machineTypes = '../src/machineTypes.ts'

export default [
  // #920 (P7): stale write hold plans on reassembly
  {
    name: 'P7: transitionAssemble spreads old write, leaking stale holds/optionHold',
    edits: [
      {
        file: assemble,
        find: "      return Object.freeze({ _tag: 'WriteEquation' as const, target, value })",
        replace:
          "      return Object.freeze({ ...write, _tag: 'WriteEquation' as const, target, value })",
      },
      {
        file: assemble,
        find: '        _tag: write._tag,\n        target: write.target,\n        value: write.value,',
        replace: '        ...write,',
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
        find: '  if (Option.isNone(stateSchema) && carried.length === 0 && Option.isNone(rec.state)) {',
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
        find: '  if (kept.length === 0) return Result.fail(new MissingAdmission())\n',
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
        file: load,
        find: "  const input = Option.some(admittedStage(accepts.input, 'Input'))",
        replace: '  const input = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H4: Interpreter.load skips read-once supplied stage',
    edits: [
      {
        file: load,
        find: "  const supplied = Option.some(admittedStage(accepts.supplied, 'Supplied'))",
        replace: '  const supplied = Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H4: loaded admittedStage skips decoded-form check',
    edits: [
      {
        file: load,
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
        file: load,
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
        find: '    ensures: transition.ensures,\n    keeps: transition.keeps,\n  })',
        replace: '    ensures: transition.ensures,\n  })',
      },
    ],
    tests,
  },
]
