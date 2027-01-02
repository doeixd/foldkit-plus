/**
 * What a journal takes from its caller:
 * `pnpm mutate packages/metakit/test/journal-callers.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-callers.test.ts']

/** Why no test sees these copies missing, and what would make one matter. */
const HANDS_COPIES =
  'the only code of the caller’s a step runs is an operation’s implementation, which is handed copies and whose answer is held as a copy (`ops/foreignCall.ts`); a journal takes no filter of the caller’s, which has no identity it can rebuild. This copy starts to matter, and needs a test that kills this, when an operation’s arguments or answer are no longer copied, or when a journal takes a caller’s filter'

const each = (name: string, file: string, find: string, replace: string, survives?: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
  ...(survives === undefined ? {} : { survives }),
})

export default [
  each(
    'a pending command is not held to what its text gives',
    'journalPending',
    'yield* commandReadsBack(sent, given, yield* readGiven(codecs, written), [])',
    'void [commandReadsBack, yield* readGiven(codecs, written)]',
    'an instance its class would build as another is refused already where it is encoded, so no known command reaches this',
  ),
  each(
    'a refused write is not named by its place',
    'journalOps',
    'placeOfWrite(ast, other)',
    '(void placeOfWrite, other, [])',
  ),
  each(
    'a refused write is named by a path the state does not declare',
    'journalOps',
    "return isValidWritePlace(ast, { kind: 'path', path, value: null })",
    'return true',
  ),
  each(
    'the recorded command holds the caller’s date',
    'historyRecord',
    '): Option.Option<A> => copied(schema, value, apart())',
    '): Option.Option<A> => copied(schema, value, (void apart, copying()))',
  ),
  each(
    'a step runs on a second reading',
    'historyRecord',
    '= partCopy(transition.inputSchema, read.input)',
    '= Option.orElse(partCopy(transition.inputSchema, read.input), () => partCopy(transition.inputSchema, read.input))',
  ),
  each(
    'a log is indented by any text',
    'journalCodec',
    "numberOf('space', options?.space)",
    '(void numberOf, options?.space)',
  ),
  each(
    'a queue is indented by any text',
    'journalPending',
    "numberOf('space', options?.space)",
    '(void numberOf, options?.space)',
  ),
  each(
    'a pending command is not read back',
    'journalPending',
    'yield* commandReadsBack(sent, given, yield* readGiven(codecs, written), [])',
    'void [commandReadsBack, sent]',
  ),
  each(
    'a log is written unasked',
    'journalCodec',
    'const log = Result.getOrThrow(heldLog(ownStream(given.stream).value, given))',
    'const log = (void heldLog, given)',
  ),
  each(
    'a place names a key object of the caller’s',
    'redactedFlow',
    'const segments = held === -1 ? given : given.slice(0, held)',
    'const segments = held === -2 ? [] : given',
  ),
  each(
    'what the step gave goes forward',
    'journalEntry',
    'if (settled(absent)) return',
    'if ((void settled, true)) return',
    HANDS_COPIES,
  ),
  each(
    'a step runs on the input that is recorded',
    'transitionStep',
    'env = { ...env, [part]: admitted.success }',
    "if (stage !== 'Input') env = { ...env, [part]: admitted.success }",
    HANDS_COPIES,
  ),
  each(
    'the caller’s code runs on the state the log is written from',
    'journalOps',
    'const given = yield* lent(schema, state)',
    'const given = (void lent, state)',
    HANDS_COPIES,
  ),
  each(
    'the runner is given the state it is compared with',
    'journalVerify',
    'yield* Effect.option(lent(schema, before))',
    'Option.some((void lent, before))',
  ),
  each(
    'a state that can change is lent as it is',
    'journalHead',
    '  settled(state)\n    ? Effect.succeed(state)\n    : Effect.map(writeStart',
    '  settled(state) || true\n    ? Effect.succeed(state)\n    : Effect.map(writeStart',
  ),
  each(
    'a pin that is missing is not asked for',
    'journalChoose',
    "'Unknown', 'Missing')",
    "'Unknown')",
  ),
  each(
    'what is needed now is not held to what was pinned',
    'journalPins',
    '[...new Set([...Object.keys(recorded), ...Object.keys(now)])]',
    '[...Object.keys(recorded)]',
  ),
  each(
    'any list accepts migrations',
    'journalCompact',
    'keptFrom(log, acceptedOf(options?.acceptMigrations))',
    'keptFrom(log, (void acceptedOf, options?.acceptMigrations ?? []))',
  ),
  each('a length is asked again', 'journalSegment', 'i < length; i++', 'i < segments.length; i++'),
  each(
    'a policy keeps the caller’s option',
    'journalRetention',
    'return Object.freeze(Option.some(n))',
    'return value',
  ),
  each(
    'a policy’s option can be written to',
    'journalRetention',
    'return Object.freeze(Option.some(n))',
    'return Option.some(n)',
  ),
  each(
    'a restored policy is taken as it was decoded',
    'journalCodec',
    'asked(() => makeRetention(envelope.policy),',
    'asked(() => (void makeRetention, envelope.policy),',
  ),
  each(
    'an index is not counted',
    'journalSegment',
    "if (!isCount(segment.index)) return past('index')",
    '',
  ),
  each(
    'an end revision is not counted',
    'journalSegment',
    '!isCount(segment.baseRevision) || !isCount(endRevision(segment))',
    '!isCount(segment.baseRevision)',
  ),
  each(
    'a stream’s handle is taken at its word',
    'journalTake',
    'new OwnCopy(stream(handle.name))',
    'new OwnCopy((void stream, handle))',
  ),
  each(
    'an authority’s handle is taken at its word',
    'journalTake',
    'new OwnCopy(authority(handle.name))',
    'new OwnCopy((void authority, handle))',
  ),
  each(
    'a migration is not told from another',
    'journalMigrate',
    'compareHash(fromLog(boundary.migration), yield* migrationHash(mm))',
    "(void compareHash, void fromLog, void migrationHash, 'Same' as const)",
  ),
  each(
    'a migration’s source Schema is not asked',
    'journalMigrate',
    '(yield* schemaHash(mm.from.stateSchema)) !== boundary.fromStateSchema',
    'false',
  ),
  each(
    'the predicate is given the caller’s result',
    'journalOps',
    'collapse === undefined ? next : yield* lent(schema, next)',
    'stepped.recording.state',
  ),
  each(
    'a later append completes the pins',
    'journalPins',
    'if (unsure || called) return Option.none()',
    'void [unsure, called]',
  ),
  each(
    'any new foreign operation opens a segment',
    'journalPins',
    'if (unsure || called) return Option.none()',
    'return (void [unsure, called], Option.none())',
  ),
  each(
    'a migration runs where a pin is missing',
    'journalMigrate',
    "pinnedAs(head.pins, now, 'Changed', 'Gone', 'Missing')",
    "pinnedAs(head.pins, now, 'Changed', 'Gone')",
  ),
  each(
    'a runner’s own hashes are not read',
    'journalVerify',
    'others.length > 0',
    'others.length < 0',
  ),
  each(
    'a runner that says nothing is believed',
    'historyIdentity',
    "compareHash(own, prepared.get(name) ?? Option.none()) === 'Changed'",
    "compareHash(own, Option.orElse(prepared.get(name) ?? Option.none(), () => own)) === 'Changed'",
  ),
  each(
    'the arm a raw command reaches is not asked about',
    'historyVerified',
    'const reached = rawArm(machine, history.mode, raw)',
    'const reached = Option.none()',
  ),
  each(
    'a history is run by a runner of other definitions',
    'historyVerify',
    'others.length > 0',
    'others.length < 0',
  ),
  each(
    'a length is coerced',
    'journalSegment',
    '!isCount(length) || length === 0',
    '!(length > 0)',
  ),
  each(
    'an option of another type is compared',
    'journalTypes',
    "value !== undefined && typeof value !== 'number'",
    'value !== value',
  ),
  each(
    'a migration reads its foreign operations twice',
    'journalMigrate',
    'hosted(implementations, foreign => run(state, foreign))',
    'hosted(implementations, () => run(state, options?.foreign))',
  ),
  each(
    'a runner is given the list its hashes are checked by',
    'historyRunnerInput',
    'runner.prepare(machine, [...arms], mode)',
    'runner.prepare(machine, arms, mode)',
  ),
  each(
    'a version is not asked to be a text',
    'journalSegment',
    "typeof version === 'string' ?",
    'version !== undefined ?',
  ),
  each(
    'ids that repeat are written',
    'journalPending',
    "(before.has(id) ? 'a duplicate id' : undefined)",
    'undefined',
  ),
  each(
    'a limit is asked again',
    'historyTake',
    'withinLimits(text, { maxBytes, maxDepth })',
    'withinLimits(text, limits)',
  ),
  each(
    'a runner is asked for an arm the machine has not',
    'journalVerify',
    'hasOwn(own.value.transitions, arm)',
    '(void hasOwn, arm.length > 0)',
  ),
  each(
    'a budget of another type is reported',
    'journalVerify',
    "numberOf('budget.steps', steps)",
    'steps',
  ),
  each(
    'a segment nobody made is replayed across',
    'journalSegment',
    "if (!isOwned(segment)) return refuse(i, 'not-owned')",
    'if (!isOwned(segment)) { held.push(segment as never); continue }',
  ),
  {
    ...each(
      'a compaction keeps a migration’s start its Schema refuses',
      'journalCompact',
      'yield* folded(startOf(next, yield* schemaOf(next)))',
      'yield* schemaOf(next)',
    ),
    tests: ['packages/metakit/test/tla-conformance-journal.test.ts'],
  },
  {
    ...each(
      'a segment restore refuses is committed',
      'journalOps',
      'Option.match(misshapen(each), {',
      'Option.match((void misshapen, Option.none<string>()), {',
    ),
    survives:
      'journalSegment.ts refuses each count itself as it makes a segment, and every other field is built here from checked values, so no operation makes a segment restore refuses. The check holds the two modules to one shape where a field is added.',
  },
  each(
    'a segment is not refused for its authority',
    'journalCodec',
    "Result.isSuccess(asked(() => validateIdentifier('authority', name), ''))",
    '(void name, true)',
  ),
  each(
    'an installed write keeps the caller’s fields',
    'journalOps',
    'if (!every(copied, isWrite))',
    'if (!every(copied, (write): write is ObservedWrite => (void isWrite, write !== copied)))',
  ),
  each(
    'an emitted record is compared as its fields alone',
    'historyWitness',
    'if (filled === held) return unlike(found.value)',
    'if (filled === held) return Option.none()',
  ),
  each(
    'a record emitted beyond those stored agrees',
    'historyWitness',
    'expected.length === actual.length',
    'expected.length <= actual.length',
  ),
  each(
    'the accepted migrations are the caller’s list',
    'journalCompact',
    '  return read.success\n}',
    '  return given ?? []\n}',
  ),
]
