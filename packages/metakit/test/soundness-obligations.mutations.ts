/**
 * Mutations of the sealed transition obligations (row 298, W12 item 80 (a)).
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-obligations.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-obligations.test.ts']
const recorded = '../src/transitionRecorded.ts'
const assemble = '../src/transitionAssemble.ts'
const reassemble = '../src/transitionReassemble.ts'

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  one(
    'H1: an Option of a sealed obligation stays writable',
    recorded,
    'Option.isSome(option) ? freeze(Option.some(option.value)) : Option.none()',
    'Option.isSome(option) ? Option.some(option.value) : Option.none()',
  ),
  one(
    'H1: a check is frozen at its top alone',
    recorded,
    '  for (const key of ownKeys(value)) if (key !== LIVE) frozenData(descriptorOf(value, key)?.value)\n',
    '',
  ),
  one(
    'H1: a sealed object is not frozen',
    '../src/made.ts',
    '  freeze(target)\n',
    "  if (kind !== 'admission-value') freeze(target)\n",
  ),
  one(
    'the hold of a write that holds no key or set can be changed',
    recorded,
    '{ optionHold: frozenData(optionHold) }',
    '{ optionHold }',
  ),
  one(
    'the hold of a write that holds a key or a set can be changed',
    recorded,
    '{ holds: frozenData(holds) }',
    '{ holds }',
  ),
  one(
    "a transition's writes freeze what the program keeps on a Schema",
    recorded,
    'if (isEffectAst(value) || frozenWhole.has(value)) return value',
    'if (frozenWhole.has(value)) return value',
  ),
  one(
    'H2: a step and a transform run one MetaKit did not build',
    '../src/made.ts',
    '  if (!isAuthentic(kind, value)) throw new Error(refused)\n',
    '',
  ),
  one(
    'H2: a step runs one MetaKit did not build',
    '../src/transitionStep.ts',
    'stages(evaluate, ownTransition(transition),',
    'stages(evaluate, transition,',
  ),
  one(
    'H2: isTransition answers for anything MetaKit made',
    '../src/transitionMade.ts',
    "isAuthentic('transition', u)",
    "typeof u === 'object' && u !== null && 'keeps' in u",
  ),
  one(
    'a mutant arm is a copy of its own',
    '../src/mutantMachine.ts',
    'notedAs(valid.definition, originalArm)',
    'Object.freeze({ ...originalArm, ...valid.definition })',
  ),
  one(
    'the declared keys of a plan are a set',
    '../src/holdPlanParts.ts',
    '    has: key => all.has(key),\n    names:',
    '    ...{ all },\n    has: key => all.has(key),\n    names:',
  ),
  one(
    'a note beside a transition makes it none',
    '../src/transitionMade.ts',
    "return made('transition', copy)",
    'return copy',
  ),
  {
    // Both readers of the arm ask, each by its type; either alone refuses it.
    name: 'H2: Machine.make binds an arm of unsealed obligations to its state Schema',
    edits: [
      {
        file: '../src/machineTypes.ts',
        find: '  const arm = ownTransition(\n',
        replace: '  const arm = ((each: any) => each)(\n',
      },
      {
        file: '../src/transitionPreserve.ts',
        find: '  const source = ownTransition(transition)\n  return assemble<State, Input, Emit, Supplied, InputServices>({\n    stateSchema,\n',
        replace:
          '  const source = transition\n  return assemble<State, Input, Emit, Supplied, InputServices>({\n    stateSchema,\n',
      },
    ],
    tests,
  },
  one(
    "assemble takes a write that is not the loaded definition's",
    reassemble,
    'Option.getOrThrowWith(\n          dutiesOf({ ...taken[at]!, target: write.target }, carried),\n          () => new Error(newWrite(write.target)),',
    'Option.getOrElse(\n          dutiesOf({ ...taken[at]!, target: write.target }, carried),\n          () => write,',
  ),
  one(
    'a write moved to another place keeps the duties of the first',
    recorded,
    '      samePlace(target, write.target),\n',
    '      true,\n',
  ),
  one(
    'a write is taken with the hold of another',
    recorded,
    '      optionHold === write.optionHold &&\n',
    '',
  ),
  one(
    'the hold of a live Schema replaces the recorded one',
    reassemble,
    "  if (given === undefined || !HoldPlan.$is('Absence')(recorded.held)) return loaded\n",
    '  if (given !== undefined) return live\n  if (given === undefined) return loaded\n',
  ),
  one(
    'the recorded hold replaces how the live Schema holds a value',
    reassemble,
    '  if (Option.isNone(inner)) return loaded\n',
    '  if (true) return loaded\n',
  ),
  one(
    'loaded writes: what a loaded write must find replaces what a live Schema asks',
    reassemble,
    '    Result.map(loaded, second => {\n',
    '    Result.map(loaded, second => {\n      if (true) return second\n',
  ),
  one(
    'the hash leaves out how a recorded write holds its value',
    '../src/transitionHash.ts',
    '      hold: holdPayload(holds ?? optionHold),\n',
    '',
  ),
  one(
    'loaded writes: assemble drops how a loaded write is held',
    reassemble,
    '            holds,\n            optionHold,\n',
    '',
  ),
  one(
    'assemble drops the recorded whole check of the input',
    reassemble,
    'input: copiedBy(live.keeps.input, recorded.input)',
    'input: live.keeps.input',
  ),
  one(
    'assemble drops the recorded whole check of the supplied values',
    reassemble,
    'supplied: copiedBy(live.keeps.supplied, recorded.supplied)',
    'supplied: live.keeps.supplied',
  ),
  one(
    'assemble drops the recorded owners of the state',
    reassemble,
    'owners: [...live.keeps.owners, ...owners]',
    'owners: live.keeps.owners',
  ),
  one(
    'assemble drops the recorded written stage beside a live one',
    reassemble,
    'onSome: first => composeWritten(first, written),',
    'onSome: first => first,',
  ),
  one(
    'assemble drops the recorded written stage where no live Schema gives one',
    reassemble,
    '              onNone: () => written,\n',
    '              onNone: () => ({ ...written, check: (_, next) => Result.succeed(next) }),\n',
  ),
  one(
    'assemble keeps no record of the admission it composed, so the next transform drops it',
    reassemble,
    '      recorded,\n    },\n',
    '      recorded: live.keeps.recorded,\n    },\n',
  ),
  one(
    'loaded writes: a live Schema replaces what a loaded write must find',
    reassemble,
    'tagWrite: Option.orElse(first.tagWrite, () => second.tagWrite),',
    'tagWrite: first.tagWrite,',
  ),
  one(
    'loaded writes: a lift under an outer Schema drops what a loaded write must find',
    '../src/transitionPreserve.ts',
    '      writes: shiftedWrites.map(write => sealWrite(write, moved)),',
    '      writes: parts.writes,',
  ),
  one(
    'loaded writes: the executable hash leaves out what a loaded write must find',
    '../src/transitionHash.ts',
    'recorded: { ...recorded, writes }',
    'recorded',
  ),
]
