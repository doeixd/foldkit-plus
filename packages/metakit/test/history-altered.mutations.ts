/** `pnpm mutate packages/metakit/test/history-altered.mutations.ts`. */
const tests = ['packages/metakit/test/history-altered.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'a step copies nested text into history without making it well formed',
    'termText',
    'const next = data ? visit(field.value) : field.value',
    'const next = field.value',
  ),
  each(
    'exact unreadable state masks a known emission difference',
    'historyVerify',
    'if (Option.isNone(act.next)) return judgedOf(unreadState, emissions)',
    'if (Option.isNone(act.next)) return unreadState',
  ),
  each(
    'authored unreadable state masks a known emission difference',
    'historyVerify',
    'if (Option.isNone(normalizedAnswer.next)) return judgedOf(unreadState, emissions)',
    'if (Option.isNone(normalizedAnswer.next)) return unreadState',
  ),
  each(
    'unreadable state masks an outcome kind difference',
    'historyVerify',
    'const normalizedAnswer = stepRes.success',
    `const normalizedAnswer = stepRes.success
      if (normalizedAnswer._tag === 'Admitted' && Option.isNone(normalizedAnswer.next)) {
        return yield* finishRun({ _tag: 'Incomparable', entry: i, fields: [{ _tag: 'State', place: [] }] })
      }`,
  ),
  each(
    'the emitted records are not compared',
    'historyWitness',
    'onSome: value => answerUnlike(expected[index], value, withheld),',
    'onSome: () => Option.none<Unlike>(),',
  ),
  each(
    'a state that differs is not placed in its fields',
    'historyWitness',
    'fields.length > 0 ? fields.map',
    'fields.length > 1e9 ? fields.map',
  ),
  each(
    'two secrets are never one',
    'historyWitness',
    '{ secrets: { withheld }, unread }',
    "{ secrets: (void withheld, 'apart'), unread }",
  ),
  each(
    'what cannot be looked into is passed over',
    'historyWitness',
    "if (!found('apart'))",
    "if (!found('passed'))",
  ),
  each(
    'what cannot be looked into is said to differ',
    'historyWitness',
    "found('passed') ? 'Differs'",
    "found('apart') ? 'Differs'",
  ),
  each(
    'what cannot be compared is said before a difference',
    'historyWitness',
    "found.find(({ _tag }) => _tag === 'Differs')",
    "found.find(({ _tag }) => _tag === 'Incomparable')",
  ),
  each(
    'a write that has no form throws',
    'historyRecord',
    'Result.getSuccess(\n            Result.try(() => writesWithoutContent(transition, state, stepped.state)),\n          )',
    'Option.some(writesWithoutContent(transition, state, stepped.state))',
  ),
  each(
    'any two secrets are one',
    'journalSame',
    'return differs(Redacted.value(a), Redacted.value(b), depth, reading) === undefined',
    'return differs(Redacted.value(a), Redacted.value(b), depth, reading) === undefined || a !== b',
  ),
  each(
    'any two maps are one',
    'journalSame',
    'if (proto === mapProto) return',
    'if (proto === mapProto) return undefined\n  if (proto === mapProto) return',
  ),
  each(
    'any two sets are one',
    'journalSame',
    'if (proto === setProto) {',
    'if (proto === setProto) return undefined\n  if (proto === setProto) {',
  ),
  each(
    'a mutant stopped by what cannot be compared is said to survive',
    'mutantReport',
    'Option.orElse(() => incomparable),',
    '',
  ),
  each(
    'a mutant stopped by what cannot be compared is not counted',
    'mutantReportFormat',
    '        incomparable++\n',
    '',
  ),
  each(
    'a value of a kind of its own is kept as a record of its keys',
    'historyReplay',
    'if (!declared && proto !== Object.prototype && proto !== null) return value',
    'void proto',
  ),
]
