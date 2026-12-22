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
    '  for (const key of ownKeys(value)) frozenData(descriptorOf(value, key)?.value)\n',
    '',
  ),
  one(
    'H1: a sealed object is not frozen',
    recorded,
    '  sealedAs.set(value, as)\n  return freeze(value)',
    '  sealedAs.set(value, as)\n  return value',
  ),
  one(
    'H2: a transform takes keeps this module did not seal',
    recorded,
    "    !isSealed(parts.keeps, 'keeps') ||\n",
    '',
  ),
  one(
    'H2: a transform takes accepts this module did not seal',
    recorded,
    "    !isSealed(parts.accepts, 'accepts') ||\n    !parts",
    '    !parts',
  ),
  one(
    'H2: a transform takes writes this module did not seal',
    recorded,
    '    !parts.writes.every(isSealedWrite)\n',
    '    false\n',
  ),
  one(
    'H2: a transform reads its source again after the check',
    recorded,
    '  return parts as typeof parts & Authentic<T>',
    '  return source as typeof parts & Authentic<T>',
  ),
  one(
    'H2: isTransition answers by the prototype alone',
    recorded,
    "    isSealed(dataAt(u, 'keeps'), 'keeps') &&\n    isSealed(dataAt(u, 'accepts'), 'accepts') &&\n",
    '',
  ),
  one(
    'H2: isTransition does not ask about the writes',
    recorded,
    '    writes.every(isSealedWrite)\n',
    '    true\n',
  ),
  one(
    'H2: Machine.make keeps an arm of unsealed obligations unbound',
    '../src/machineTypes.ts',
    "    if ('keeps' in arm) {",
    '    if (false) {',
  ),
  one(
    'loaded writes: assemble drops what a loaded write must find',
    reassemble,
    'dutiesOf(taken[at]!), () => Option.isSome(recorded.state)',
    'dutiesOf(taken[at]!), () => false',
  ),
  one(
    'loaded writes: assemble drops how a loaded write is held',
    reassemble,
    '              ? { holds, optionHold }\n',
    '              ? {}\n',
  ),
  one(
    'assemble drops a recorded check of the input where no live Schema gives one',
    reassemble,
    '          ? recorded.input.value.accepts\n          : live.accepts.input',
    '          ? live.accepts.input\n          : live.accepts.input',
  ),
  one(
    'assemble drops a recorded check of the supplied values where no live Schema gives one',
    reassemble,
    '          ? recorded.supplied.value.accepts\n          : live.accepts.supplied',
    '          ? live.accepts.supplied\n          : live.accepts.supplied',
  ),
  one(
    'assemble drops the recorded whole check of the input',
    reassemble,
    'input: keepsBoth(live.keeps.input, recorded.input)',
    'input: live.keeps.input',
  ),
  one(
    'assemble drops the recorded whole check of the supplied values',
    reassemble,
    'supplied: keepsBoth(live.keeps.supplied, recorded.supplied)',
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
    '      writes: shiftedWrites.map(sealWrite),',
    '      writes: parts.writes,',
  ),
  one(
    'loaded writes: the executable hash leaves out what a loaded write must find',
    '../src/transitionHash.ts',
    'recorded: { ...recorded, writes }',
    'recorded',
  ),
]
