/** `pnpm mutate packages/metakit/test/history-altered.mutations.ts`. */
const tests = ['packages/metakit/test/history-altered.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'the emitted records are not compared',
    'historyWitness',
    'Option.map(answerUnlike(expected[index], actual[index]), _tag => ({',
    'Option.map(Option.none<Unlike>(), _tag => ({',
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
    "{ secrets: 'compared', unread }",
    "{ secrets: 'apart', unread }",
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
    "return Result.fail(new UnrecordableError({ reason: 'unencodable', at: [tag] }))\n        }\n",
    "throw new Error('unencodable')\n        }\n",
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
