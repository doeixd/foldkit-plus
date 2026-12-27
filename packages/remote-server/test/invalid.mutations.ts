/**
 * An invariant's refusal, each step broken in turn:
 * `pnpm mutate packages/remote-server/test/invalid.mutations.ts` checks that a
 * test fails for every one.
 */
const server = '../src/index.ts'
const tests = ['packages/remote-server/test/invalid.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the writer’s words reach whoever asks',
    server,
    'Effect.flatMap(toldOf(refused, given), Effect.fail)',
    'Effect.fail(refusedAs(refused))',
  ),
  edit(
    'the row before is taken for the caller’s own',
    server,
    'before: broken.flatMap(({ before }) => before),',
    'before: unset(broken.flatMap(({ before }) => before)),',
  ),
  edit(
    'a value given in the input is not the caller’s own',
    server,
    'keys.filter(key => !own.has(key))',
    'keys',
  ),
  edit(
    'a member given is not named where the rule reads another name of its value',
    server,
    'onSome: givenAs }',
    'onSome: () => [] }',
  ),
  edit(
    'a member given is named for the value it held before',
    server,
    'if (before.length > 0) return []',
    '',
  ),
  edit(
    'a rule over another row is told by its own members',
    server,
    'return broken.length === 0 || broken.some(held => beyond.has(held))',
    'return broken.length === 0',
  ),
  edit(
    'a path outside any rule is told',
    server,
    ': Option.some({ before: [], after: unset(refused.path) }),',
    ': Option.some({ before: [], after: [] }),',
  ),
  edit(
    'a rule the write is not judged by is told',
    server,
    'return broken.length === 0 || broken.some(held => beyond.has(held))',
    'return broken.some(held => beyond.has(held))',
  ),
  edit(
    'words that rest on nothing named are told',
    server,
    'refused.path.length === 0\n',
    'false\n',
  ),
  edit(
    'the path beside a rule is told unasked',
    server,
    '                      ...refused.path,\n',
    '',
  ),
  edit(
    'any invalid refusal matches every invariant',
    '../../remote/src/mutationDescriptor.ts',
    '  Option.contains(refusal.rule, invariant.id)',
    '  true',
  ),
  edit(
    'an unnamed refusal matches every invariant',
    '../../remote/src/mutationDescriptor.ts',
    'Option.contains(refusal.rule, invariant.id)',
    'Option.getOrElse(Option.map(refusal.rule, rule => rule === invariant.id), () => true)',
  ),
  edit(
    'a declared invariant carries no id',
    '../../entity/src/invariant.ts',
    'id: { value: id, enumerable: true },',
    "id: { value: '', enumerable: true },",
  ),
  edit(
    'a writer that judges no invariant is taken',
    server,
    'if (unjudged.length > 0) {',
    'if (false) {',
  ),
  edit('the refusal names no rule', server, 'rule: refused.rule,', 'rule: Option.none(),'),
  edit('the refusal has no path', server, 'path: refused.path,', 'path: [],'),
  edit(
    'a plain write cannot be refused as invalid',
    '../../remote/src/mutationDescriptor.ts',
    'conflictUnmetOrInvalid : conflictOrInvalid)',
    'conflictUnmetOrInvalid : conflict)',
  ),
  edit(
    'a writer that judges no transition is taken',
    server,
    'held => kind.hasBefore || !Entity.readsBefore(held),',
    'held => !Entity.readsBefore(held),',
  ),
  edit(
    'an insert needs a writer that judges transitions',
    server,
    'held => kind.hasBefore || !Entity.readsBefore(held),',
    'held => true || held,',
  ),
  ...[
    [
      'a writer that judges no postcondition is taken',
      'if (Option.isSome(write.ensures) && writer.postconditions !== true) {',
      'if (false) {',
    ],
    [
      'an update is handed no postcondition',
      '                      when: yield* when,\n                      ensures: Option.getOrUndefined(write.ensures),',
      '                      when: yield* when,',
    ],
    [
      'an insert is handed no postcondition',
      '                      request: yield* request,\n                      ensures: Option.getOrUndefined(write.ensures),',
      '                      request: yield* request,',
    ],
    [
      'an insert leaving unset what its postcondition reads is taken',
      'const judged = [...declared, ...Option.toArray(write.ensures)]',
      'const judged = declared',
    ],
  ].map(([name, find, replace]) => ({
    name: name!,
    edits: [{ file: server, find: find!, replace: replace! }],
    tests: ['packages/remote-server/test/memoryWriter.test.ts'],
  })),
]
