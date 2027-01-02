/** `pnpm mutate packages/metakit/test/history-member.mutations.ts`: a text of a union says which member wrote it. */
const tests = [
  'packages/metakit/test/history-member.test.ts',
  'packages/metakit/test/union-member-kept.test.ts',
]

const each = (name: string, file: string, find: string, replace: string, survives?: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
  ...(survives === undefined ? {} : { survives }),
})

export default [
  each(
    'a text two members read apart is written without its member',
    'historyMember',
    'isOwed(text) ? new Said(member, text) : text',
    'text',
  ),
  each(
    'a text two members read apart is read by the first that takes it',
    'historyMember',
    'if (apart) return refused(UNSAID)',
    'void apart',
  ),
  each(
    'every text of such a union is written with its member',
    'historyMember',
    'isOwed(text) ? new Said(member, text) : text',
    'new Said(member, text)',
  ),
  each(
    'the member a union inside says is taken for the outer one’s',
    'historyMember',
    'text instanceof Said || readings(text).apart',
    'readings(text).apart',
  ),
  each(
    'a null beside one union makes a union of two',
    'historyMember',
    'if (union.types.filter(member => !holdsNothing(member)).length < 2) return false',
    '',
  ),
  each(
    'a member no text needed is taken',
    'historyMember',
    'read === undefined || !isOwed(text.text)',
    'read === undefined',
  ),
  each(
    'a value is written by the first member that takes it, though its text is read as another',
    'historyMember',
    'if (same || Option.isNone(taken)) taken',
    'if (Option.isNone(taken)) taken',
    'only a class takes a value whose text it would read as another, and a class with no identity of its own is refused where a history pins its Schemas',
  ),
  each(
    'why a text is refused says nothing of its member',
    'historyMember',
    'Schema.isSchemaError(error) && isUnsaid(error.issue) ? `${detail}: ${UNSAID}` : detail',
    '(void isUnsaid, void error, detail)',
  ),
  each(
    'a format before the member was said may say it',
    'historyEscape',
    "notIn: ['metakit-history@1', 'metakit-history@2', 'metakit-journal@2', 'metakit-journal@3'],",
    'notIn: [],',
  ),
]
