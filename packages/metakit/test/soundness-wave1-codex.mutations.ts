/**
 * Mutations verifying that `soundness-wave1-codex.test.ts` catches regressions
 * across Codex Wave 1 findings H1–H4, M1, confirming review Round 1 High 1–3 &
 * Mediums 1–2, and confirming review Round 2 High 1–2 & Mediums 1–2.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-wave1-codex.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-wave1-codex.test.ts']
const assemble = '../src/transitionAssemble.ts'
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
        find: '    writes: writes.map(write => {',
        replace: '    writes: parts.writes.map(write => {',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H1: Transition.assemble skips freezing/copying write target arrays (target getter)',
    edits: [
      {
        file: assemble,
        find: 'const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>\n  Object.freeze(Array.from(items, segment => segment))',
        replace:
          'const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> => items',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H1: Transition.assemble and recorded keep mutable caller target array',
    edits: [
      {
        file: assemble,
        find: 'const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> =>\n  Object.freeze(Array.from(items, segment => segment))',
        replace:
          'const snapshotStrings = (items: ReadonlyArray<string>): ReadonlyArray<string> => items',
      },
      {
        file: recorded,
        find: 'const target = Object.freeze(Array.from(write.target, segment => segment))',
        replace: 'const target = write.target',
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
    name: 'Round 2 M1: Machine.each drops child rowWritten (reintroduces broken parentKeeps omission)',
    edits: [
      {
        file: each,
        find: '  const rowWritten = Option.getOrUndefined(transition.keeps.written)',
        replace: '  const rowWritten = undefined',
      },
    ],
    tests,
  },

  // Confirm High 3 & Round 2 High 2 / Medium 2: Machine.each starting-row state admission across readers & no duplicate check
  {
    name: 'Confirm H3: Machine.each omits rowWritten from eachGuardFold (skips starting-row check on 0-write / unchanged / guard)',
    edits: [
      {
        file: each,
        find: '    rowsOver(eachGuardFold(key, rowWritten, rowOwners), listNode, { where: elementCond, binder }),',
        replace: '    rowsOver(eachGuardFold(key), listNode, { where: elementCond, binder }),',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H3: eachGuardFold skips checkStartingRow on held Keyed lists',
    edits: [
      {
        file: eachFold,
        find: '                if (rowWritten !== undefined) {\n                  const checked = checkStartingRow(rows, env, found.value, keyField, rowWritten)\n                  if (!checked.ok) return checked.refusal\n                  return run(where.then, withEach(env, checked.row, rows.binder))\n                }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H3: eachGuardFold skips checkStartingRow on plain arrays',
    edits: [
      {
        file: eachFold,
        find: '          if (rowWritten !== undefined) {\n            const checked = checkStartingRow(rows, env, matched, keyField, rowWritten)\n            if (!checked.ok) return checked.refusal\n            return run(where.then, withEach(env, checked.row, rows.binder))\n          }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H2: eachGuardFold.judge skips checkStartingRow on held Keyed lists',
    edits: [
      {
        file: eachFold,
        find: '                  if (rowWritten !== undefined) {\n                    const checked = checkStartingRow(rows, outer, targetRow, keyField, rowWritten)\n                    if (!checked.ok) return reader.value(checked.refusal)\n                    targetRow = checked.row\n                  }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H2: eachGuardFold.judge skips checkStartingRow on plain arrays',
    edits: [
      {
        file: eachFold,
        find: '          if (rowWritten !== undefined) {\n            const checked = checkStartingRow(rows, outer, targetRow, keyField, rowWritten)\n            if (!checked.ok) return reader.value(checked.refusal)\n            targetRow = checked.row\n          }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H2: eachGuardFold omits EACH_ROW_KEY metadata when rowWritten is set',
    edits: [
      {
        file: eachFold,
        find: '      rowWritten !== undefined && rowOwners !== undefined\n        ? { [EACH_ROW_KEY]: { keyField, owners: rowOwners } satisfies RowKept }\n        : {},',
        replace: '      {},',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 M2: keepingRows reintroduces duplicate written.copy(before) on changed rows',
    edits: [
      {
        file: eachFold,
        find: '          for (const [row] of changedRows(source, next, rows, env, run)) {\n            // Starting-row admission ran once in `eachGuardFold` before the guard; check only the post-write row here.\n            const checked = written.check(undefined, row, [])',
        replace:
          '          for (const [row, before] of changedRows(source, next, rows, env, run)) {\n            const started = before === undefined ? undefined : written.copy(before)\n            const checked = started !== undefined && Result.isFailure(started) ? started : written.check(undefined, row, [])',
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
        replace: "import { assemble } from './transitionAssemble.js'",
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
    name: 'Confirm H2: Transition.assemble re-reads parts.stateSchema in keepsOf instead of snapshot',
    edits: [
      {
        file: assemble,
        find: '    keeps: keepsOf({ stateSchema, inputSchema, suppliedSchema, carried, recorded: rec }),',
        replace:
          '    keeps: keepsOf({ stateSchema: parts.stateSchema, inputSchema, suppliedSchema, carried, recorded: rec }),',
      },
    ],
    tests,
  },
  {
    name: 'Confirm H2: Transition.assemble drops keeps.recorded during reassembly',
    edits: [
      {
        file: assemble,
        find: '  const rec = unsealRecorded(parts.keeps)',
        replace: '  const rec = unsealRecorded(undefined)',
      },
    ],
    tests,
  },
  {
    name: 'Round 2 H1: unsealRecorded trusts unsealed caller-forged keeps.recorded',
    edits: [
      {
        file: recorded,
        find: "  const sealed = sealedAdmissions.get(raw)\n  if (sealed === undefined) {\n    throw new Error(\n      '[metakit] Transition.assemble: untrusted or forged keeps.recorded; recorded admission must come from a MetaKit Transition or transform',\n    )\n  }\n  return sealed",
        replace: '  return sealedAdmissions.get(raw) ?? raw',
      },
    ],
    tests,
  },
  {
    name: 'H4: composeWritten skips second stage copy (State stage)',
    edits: [
      {
        file: assemble,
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
        file: assemble,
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
        find: '  const shiftedRecorded = shiftRecorded(transition.keeps.recorded, pathSegments)',
        replace: '  const shiftedRecorded = transition.keeps.recorded',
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
