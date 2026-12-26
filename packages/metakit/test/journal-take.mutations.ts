/**
 * What a caller gives a journal is taken once:
 * `pnpm mutate packages/metakit/test/journal-take.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-take.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'a raw command can masquerade as sent',
    'historyUpcastInput',
    "if (command._tag !== 'Sent') throw new Error('expected a sent command')",
    '',
  ),
  each(
    'the migration takes flight commands only when run',
    'journalMigrate',
    'const { value: inFlight } = yield* flight',
    'const { value: inFlight } = yield* (void flight, requestedFlight(options, command => prepareUpcast(mm, command)))',
  ),
  each(
    'the migration postpones reading the fields of each queued command',
    'historyMigrate',
    'applyUpcast(mm, captured, stateV1, options)',
    'applyUpcast(mm, (void captured, captureCommand(mm, command)), stateV1, options)',
  ),
  each(
    'a deferred operation captures options only when run',
    'journalTake',
    'return Effect.succeed(take())',
    'return Effect.sync(take)',
  ),
  each(
    'the revision is read through a getter',
    'journalTake',
    "numberOption(options, 'expectedRevision', undefined)",
    '(void numberOption, options?.expectedRevision)',
  ),
  each(
    'a history reads identities after recording',
    'historyRecord',
    'usedArms, (yield* ids).value',
    'usedArms, (void ids, options?.foreignIdentities)',
  ),
  each(
    'a list may have no length',
    'historyBudget',
    'if (!Number.isSafeInteger(length) || length < 0) throw',
    'if (length < 0) throw',
  ),
  each(
    'an identity that is not listed is left out',
    'journalTake',
    'Object.getOwnPropertyNames(given)',
    'Object.keys(given ?? {})',
  ),
  each(
    'a reason is the one the runner holds',
    'historyRunnerInput',
    'ownWhy(given.why)',
    '(void ownWhy, given.why as WhyWire)',
  ),
  each(
    'a reason is read without a copy',
    'historyRunnerInput',
    '(snapshotPayloadOnce(why))',
    '(why)',
  ),
  each(
    'a runner’s state is one it can change',
    'historyRunnerInput',
    'ownCopy(schema, given.next)',
    'Option.some((void ownCopy, given.next))',
  ),
  each(
    'the records are read by the arm the runner leaves',
    'journalVerify',
    'encodeEmittedList(Option.some(name), emitted.value',
    'encodeEmittedList(Option.some(command.arm), emitted.value',
  ),
  each(
    'a list is copied by its own method',
    'journalTake',
    '  for (let i = 0; i < length; i++) {\n    const value = given[i]!\n    held.push(project === undefined ? value : project(value))\n  }\n',
    '  for (const value of given) held.push(value)\n',
  ),
  each(
    'a later list getter changes an earlier item before its projection',
    'journalTake',
    '    held.push(project === undefined ? value : project(value))\n',
    '    held.push(value)\n',
  ),
  each(
    'a runner list projects records as it reads them',
    'historyRunnerInput',
    "emitted: ownList('emitted', given.emitted ?? null, ownEmission).value,",
    "emitted: ownList('emitted', given.emitted ?? null).value.map(ownEmission),",
  ),
  each(
    'an identity is not asked to be a text',
    'journalTake',
    "if (typeof value !== 'string') throw",
    'if (value === undefined) throw',
  ),
  each(
    'identities are read where each is used',
    'journalTake',
    '  return new OwnCopy(Object.freeze(held))\n}\n\n/** No identities',
    '  return new OwnCopy(given ?? held)\n}\n\n/** No identities',
  ),
  each(
    'identities are read after the step',
    'journalOps',
    'pinsOf(machine, arms, identities)',
    'pinsOf(machine, arms, (void identities, yield* requestedIds(options)))',
  ),
  each(
    'the log’s handle is asked again for an error',
    'journalMigrate',
    'new JournalLogError({ stream: named.name, segmentIndex, reason })',
    'new JournalLogError({ stream: log.stream.name, segmentIndex, reason })',
  ),
  each(
    'the commands in flight are mapped by their own list',
    'journalMigrate',
    '        inFlight.map(command =>',
    '        (void inFlight, options?.inFlight ?? []).map(value => prepareUpcast(mm, value)).map(command =>',
  ),
  each(
    'a queue’s length is asked again',
    'journalPending',
    'i < queue.length',
    'i < pending.length',
  ),
  each(
    'an answer’s tag is read again',
    'historyRunnerInput',
    '  return {\n    _tag,\n    next:',
    '  return {\n    get _tag() {\n      return given._tag as typeof _tag\n    },\n    next:',
  ),
  each(
    'the failure of a step is read where nothing holds it',
    'historyRunnerInput',
    'failed(() => ownFailure(error',
    'Effect.fail(ownFailure(error',
  ),
  each(
    'the failure to prepare is the runner’s own',
    'historyRunnerInput',
    'Effect.catch(error => failed(() => ownRefusal(error))),',
    'Effect.mapError(error => error as unknown as CannotRun),',
  ),
  each(
    'a refusal’s texts are taken at their word',
    'historyRunnerInput',
    "if (typeof kind !== 'string' || typeof id !== 'string') return invalidAnswer()\n  return { _tag: 'Unsupported', refusal: { kind, id } }",
    "return { _tag: 'Unsupported', refusal: { kind, id } as CannotRun['refusal'] }",
  ),
  each(
    'any reason is one of a run',
    'historyRunnerInput',
    '    default:\n      return invalidAnswer()',
    '    default:\n      return new RunFailed({ reason, at: [] })',
  ),
  each(
    'no table is one with no identities',
    'journalTake',
    "if (typeof given !== 'object' || given === null) {",
    "if (typeof given !== 'object' || given === null) return new OwnCopy(held)\n  if (given === null) {",
  ),
  each(
    'an answer of any other tag is an admission',
    'historyRunnerInput',
    "if (_tag !== 'Admitted') throw invalidAnswer()",
    'if (_tag === undefined) throw invalidAnswer()',
  ),
  each(
    'the records are the list the runner gave',
    'historyRunnerInput',
    'emitted: ownList(',
    'emitted: (given.emitted as ReadonlyArray<unknown>) ?? ownList(',
  ),
  each(
    'a difference is placed by the command that was run',
    'journalVerify',
    'Option.some(routeOf(own, sent))',
    'Option.some(routeOf(own, (void sent, command)))',
  ),
  each(
    'an arm that is gone is one whose hash is unknown',
    'journalPins',
    "if (!hasOwn(now, name)) return 'Gone'",
    "if (!hasOwn(now, name)) return 'Unknown'",
  ),
]
