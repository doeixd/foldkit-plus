/**
 * Mutations verifying that `soundness-wave1-codex.test.ts` catches regressions
 * across Codex Wave 1 findings H1, H2, H3, H4, and M1.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-wave1-codex.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-wave1-codex.test.ts']
const assemble = '../src/transitionAssemble.ts'
const preserve = '../src/transitionPreserve.ts'
const lift = '../src/transitionLift.ts'
const states = '../src/machineMakeStates.ts'
const each = '../src/machineEach.ts'
const eachInput = '../src/machineEachInput.ts'
const load = '../src/interpreterLoad.ts'

export default [
  // H1: Transition.assemble write-target disjointness
  {
    name: 'H1: Transition.assemble skips writeTargetsProblem check',
    edits: [
      {
        file: assemble,
        find: '  const targetProblem = writeTargetsProblem(parts.writes.map(write => write.target))\n  if (Option.isSome(targetProblem)) {\n    throw new Error(`[metakit] Transition.assemble: ${targetProblem.value}`)\n  }',
        replace: '',
      },
    ],
    tests,
  },

  // H2: Machine.each loaded input, supplied, read-once, and row state admission
  {
    name: 'H2: Machine.each drops loaded struct input admission (returns only key Schema)',
    edits: [
      {
        file: eachInput,
        find: "    if (childInput._tag === 'Anything' && Option.isNone(transition.keeps.input)) {",
        replace: '    if (true) {',
      },
    ],
    tests,
  },
  {
    name: 'H2: Machine.each treats colliding loaded input key as flat instead of nested',
    edits: [
      {
        file: eachInput,
        find: '    const nested = childInput.fields.some(field => field.name === key)',
        replace: '    const nested = false',
      },
    ],
    tests,
  },
  {
    name: 'H2: Machine.each drops read-once keeps on nested loaded input',
    edits: [
      {
        file: eachInput,
        find: '      return {\n        schema: Option.none(),\n        nested: true,\n        recorded: { accepts: placedAccepts, keeps: placedKeeps },\n      }',
        replace:
          '      return {\n        schema: Option.none(),\n        nested: true,\n        recorded: { accepts: placedAccepts, keeps: Option.none() },\n      }',
      },
    ],
    tests,
  },
  {
    name: 'H2: Machine.each drops read-once keeps on flat loaded input',
    edits: [
      {
        file: eachInput,
        find: '    return {\n      schema: Option.none(),\n      nested: false,\n      recorded: { accepts: placedAccepts, keeps: placedKeeps },\n    }',
        replace:
          '    return {\n      schema: Option.none(),\n      nested: false,\n      recorded: { accepts: placedAccepts, keeps: Option.none() },\n    }',
      },
    ],
    tests,
  },
  {
    name: 'H2: Machine.each skips preserveAdmission on assembled transition',
    edits: [
      {
        file: each,
        find: '  return preserveAdmission(transition, base, {\n    keepState: false,\n    ...(placedInput.recorded === undefined ? {} : { input: placedInput.recorded }),\n  })',
        replace: '  return base',
      },
    ],
    tests,
  },
  {
    name: 'H2: Machine.each skips keepingRows when child has recorded-only stricter state owners',
    edits: [
      {
        file: each,
        find: '    !hasRecordedOwners(transition) &&',
        replace: '    true &&',
      },
    ],
    tests,
  },

  // H3: Declared-state placement guard update preserves admission
  {
    name: 'H3: insideState re-assembles through assemble instead of withGuard',
    edits: [
      {
        file: states,
        find: "import { withGuard } from './transitionPreserve.js'",
        replace: "import { assemble } from './transitionAssemble.js'",
      },
      {
        file: states,
        find: '    withGuard(\n      transition,\n      wrap(',
        replace: '    assemble({\n      ...transition,\n      when: wrap(',
      },
      {
        file: states,
        find: '        }),\n      ),\n    ),\n    Option.getOrThrow(placementOf(transition)),',
        replace: '        }),\n      ),\n    }),\n    Option.getOrThrow(placementOf(transition)),',
      },
    ],
    tests,
  },

  // H4: Binding and lifting preserve and shift recorded state ownership
  {
    name: 'H4: preserveAdmission drops recorded-only state owners',
    edits: [
      {
        file: preserve,
        find: '  const extraOwners =\n    options?.keepState === false ? [] : source.keeps.owners.slice(liveOwnerCount(source))',
        replace: '  const extraOwners: ReadonlyArray<(typeof source.keeps.owners)[number]> = []',
      },
    ],
    tests,
  },
  {
    name: 'H4: composeWritten skips second stage copy (State stage)',
    edits: [
      {
        file: preserve,
        find: '  copy: given => Result.flatMap(first.copy(given), copied => second.copy(copied)),',
        replace: '  copy: given => first.copy(given),',
      },
    ],
    tests,
  },
  {
    name: 'H4: composeWritten skips second stage check (Written stage)',
    edits: [
      {
        file: preserve,
        find: '  check: (before, candidate, writes, given) =>\n    Result.flatMap(first.check(before, candidate, writes, given), checked =>\n      second.check(before, checked, writes, given),\n    ),',
        replace:
          '  check: (before, candidate, writes, given) => first.check(before, candidate, writes, given),',
      },
    ],
    tests,
  },
  {
    name: 'H4: Transition.lift omits path shift when preserving loaded state ownership',
    edits: [
      {
        file: lift,
        find: '  return preserveAdmission(transition, base, { at: path.segments })',
        replace: '  return preserveAdmission(transition, base)',
      },
    ],
    tests,
  },

  // M1: Single normalized read of definition.keeps and definition.accepts
  {
    name: 'M1: Interpreter.load re-reads definition.keeps after checking non-empty',
    edits: [
      {
        file: load,
        find: '      keeps: keepsOf(accepts, kept),',
        replace: '      keeps: keepsOf(accepts, definition.keeps),',
      },
    ],
    tests,
  },
  {
    name: 'M1: Interpreter.load re-reads definition.accepts when building recorded transition',
    edits: [
      {
        file: load,
        find: '      accepts,\n',
        replace: '      accepts: definition.accepts,\n',
      },
    ],
    tests,
  },
]
