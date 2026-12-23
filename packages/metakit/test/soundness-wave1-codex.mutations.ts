/**
 * Mutations verifying that `soundness-wave1-codex.test.ts` catches regressions
 * across Codex Wave 1 findings H1–H4, M1, confirming review Round 1 High 1–3 &
 * Mediums 1–2, and confirming review Round 2 High 1–2 & Mediums 1–2.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-wave1-codex.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-wave1-codex.test.ts']
const assemble = '../src/transitionAssemble.ts'
const reassemble = '../src/transitionReassemble.ts'
const preserve = '../src/transitionPreserve.ts'
const recorded = '../src/transitionRecorded.ts'
const states = '../src/machineMakeStates.ts'
const each = '../src/machineEach.ts'
const eachFold = '../src/machineEachFold.ts'
const eachInput = '../src/machineEachInput.ts'
const load = '../src/interpreterLoad.ts'
const step = '../src/transitionStep.ts'

export default [
  // H1 & Confirm High 1: Transition.assemble read-once snapshot & write-target disjointness
  {
    name: 'H1: Transition.assemble skips writeTargetsProblem check',
    edits: [
      {
        file: assemble,
        find: '  const targetProblem = writeTargetsProblem(writes.map(write => write.target))\n  if (Option.isSome(targetProblem)) {\n    throw new Error(`[metakit] Transition.assemble: ${targetProblem.value}`)\n  }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H1: Transition.assemble re-reads parts.writes instead of using snapshotted writes',
    edits: [
      {
        file: assemble,
        find: '    writes: writes.map(({ target, value }) => {',
        replace: '    writes: parts.writes.map(({ target, value }) => {',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H1: Transition.assemble skips freezing/copying write target arrays (target getter)',
    edits: [
      {
        file: recorded,
        find: 'freeze(Array.from(items, segment => segment))',
        replace: 'items',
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
        find: '    if (childInput.length === 0 && Option.isNone(transition.keeps.input)) {',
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
        find: '    const nested = childInput.some(check => namesField(check, key))',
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
        find: '      return {\n        schema: Option.none(),\n        nested: true,\n        recorded: Object.freeze({ accepts: placedAccepts, keeps: placedKeeps }),\n      }',
        replace:
          '      return {\n        schema: Option.none(),\n        nested: true,\n        recorded: Object.freeze({ accepts: placedAccepts, keeps: Option.none() }),\n      }',
      },
    ],
    tests,
  },
  {
    name: 'H2: Machine.each drops read-once keeps on flat loaded input',
    edits: [
      {
        file: eachInput,
        find: '    return {\n      schema: Option.none(),\n      nested: false,\n      recorded: Object.freeze({ accepts: placedAccepts, keeps: placedKeeps }),\n    }',
        replace:
          '    return {\n      schema: Option.none(),\n      nested: false,\n      recorded: Object.freeze({ accepts: placedAccepts, keeps: Option.none() }),\n    }',
      },
    ],
    tests,
  },
  {
    name: 'H2: assemblePlacedEach drops recorded input/supplied admission when assembling',
    edits: [
      {
        file: preserve,
        find: '    keeps: { recorded: sealed },',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 M1: Machine.each drops the child row admission (reintroduces broken parentKeeps omission)',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'Option.map(transition.keeps.written, (written): RowAdmission',
        replace: 'Option.map(Option.none(), (written): RowAdmission',
      },
    ],
    tests,
  },

  // Confirm High 3 & Round 2 High 2 / Medium 2: Machine.each starting-row state admission across readers & no duplicate check
  {
    name: 'Confirm H3: Machine.each omits rowWritten from eachGuardFold (skips starting-row check on 0-write / unchanged / guard)',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'eachGuardFold(key, admission)',
        replace: 'eachGuardFold(key)',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H3: eachGuardFold skips admission on held Keyed lists',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: 'return evalAddressedRow(rows, env, found.value, where.then, run, admission)',
        replace: 'return evalAddressedRow(rows, env, found.value, where.then, run, undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H3: eachGuardFold skips admission on plain arrays',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: 'return evalAddressedRow(rows, env, matched, where.then, run, admission)',
        replace: 'return evalAddressedRow(rows, env, matched, where.then, run, undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H2: eachGuardFold.judge skips admission on held Keyed lists',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '                    kept,\n                    admission,\n',
        replace: '                    kept,\n                    undefined,\n',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H2: eachGuardFold.judge skips admission on plain arrays',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: 'matched, where.then, reader, kept, admission)',
        replace: 'matched, where.then, reader, kept, undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H2: eachGuardFold omits EACH_ROW_KEY metadata when rowWritten is set',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: 'admission === undefined ? {} : { [EACH_ROW_KEY]: admission },',
        replace: '{},',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 M2: keepingRows reintroduces duplicate written.copy(before) on changed rows',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '          for (const [row] of changedRows(source, next, rows, env, run)) {\n            // Starting-row admission ran once in `eachGuardFold` before the guard; check only the post-write row here.\n            const checked = admission.written.check(undefined, row, [])',
        replace:
          '          for (const [row, before] of changedRows(source, next, rows, env, run)) {\n            const started = before === undefined ? undefined : admission.written.copy(before)\n            const checked = started !== undefined && Result.isFailure(started) ? started : admission.written.check(undefined, row, [])',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H3: guardRefusal does not unwrap cause Refused (turns Why.State into GuardRefused)',
    edits: [
      {
        file: step,
        find: '  if (isRefusal(answer) && isRefused(answer.cause)) return answer.cause\n',
        replace: '',
      },
    ],
    tests,
  },

  // H3: Declared-state placement guard update preserves admission
  {
    name: 'H3: insideState re-assembles without recorded keeps instead of withGuard',
    edits: [
      {
        file: states,
        find: "import { withGuard } from './transitionPreserve.js'",
        replace: "import { assemble } from './transitionReassemble.js'",
      },
      {
        file: states,
        find: '    withGuard(\n      transition,\n      wrap(',
        replace:
          '    assemble({\n      stateSchema: transition.stateSchema,\n      inputSchema: transition.inputSchema,\n      suppliedSchema: transition.suppliedSchema,\n      carried: transition.carried,\n      writes: transition.writes,\n      emits: transition.emits,\n      ensures: transition.ensures,\n      when: wrap(',
      },
      {
        file: states,
        find: '        }),\n      ),\n    ),\n    Option.getOrThrow(placementOf(transition)),',
        replace: '        }),\n      ),\n    }),\n    Option.getOrThrow(placementOf(transition)),',
      },
    ],
    tests,
  },

  // H4 & Round 2 High 1: Unforgeable sealed keeps.recorded, stateSchema getter, and composition across assemble/bind/lift
  {
    name: 'Confirm H2: Transition.assemble re-reads parts.stateSchema for its checks instead of snapshot',
    edits: [
      {
        file: assemble,
        find: 'Option.toArray(Option.map(stateSchema, schema => ({ schema, at: [] }))),',
        replace: 'Option.toArray(Option.map(parts.stateSchema, schema => ({ schema, at: [] }))),',
      },
      // `Transition.assemble` hands on a snapshot of its own, so the reading again shows only without it.
      {
        file: reassemble,
        find: '      stateSchema,\n      inputSchema,\n',
        replace:
          '      get stateSchema() {\n        return parts.stateSchema\n      },\n      inputSchema,\n',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H2: Transition.assemble drops keeps.recorded during reassembly',
    edits: [
      {
        file: reassemble,
        find: '  const carried = authenticRecorded(keeps)',
        replace: '  const carried = authenticRecorded(undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H1: authenticRecorded trusts unsealed caller-forged keeps.recorded',
    edits: [
      {
        file: recorded,
        find: "  if (!isAuthentic('admission', admission)) {",
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H4: composeWritten skips second stage copy (State stage)',
    edits: [
      {
        file: reassemble,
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
        file: reassemble,
        find: '  check: (before, candidate, writes, given) =>\n    Result.flatMap(first.check(before, candidate, writes, given), checked =>\n      second.check(before, checked, writes, given),\n    ),',
        replace:
          '  check: (before, candidate, writes, given) => first.check(before, candidate, writes, given),',
      },
    ],
    tests,
  },
  {
    name: 'H4: liftTransitionParts omits path shift when preserving loaded state ownership',
    edits: [
      {
        file: preserve,
        find: '  const moved = sealRecorded(recordedUnder(source.keeps.recorded, path))',
        replace: '  const moved = source.keeps.recorded',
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
