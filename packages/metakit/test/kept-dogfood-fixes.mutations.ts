// W11 dogfood fixes: Kept.deltasFromObserved structured-key encoding on keyed-field,
// keyed-insert, keyed-remove, and structured key-field writes.
const deltaFile = '../src/keptDelta.ts'
const dogfoodTests = 'packages/metakit/test/kept-dogfood-fixes.test.ts'

export default [
  {
    name: 'deltasFromObserved skips structured key encoding on keyed-field writes',
    edits: [
      {
        file: deltaFile,
        find: 'const key = resolveObservedKey(write.key.value, structured)',
        replace: 'const key = normalizeKey(write.key.value)',
      },
    ],
    tests: [dogfoodTests],
  },
  {
    name: 'deltasFromObserved skips structured key encoding on keyed-insert/remove writes',
    edits: [
      {
        file: deltaFile,
        find: 'touchedKeys.add(resolveObservedKey(write.key.value, structured))',
        replace: 'touchedKeys.add(normalizeKey(write.key.value))',
      },
    ],
    tests: [dogfoodTests],
  },
  {
    name: 'deltasFromObserved checks only before.keyField instead of structured.fields',
    edits: [
      {
        file: deltaFile,
        find: 'if (isKeyField(write.field, before.keyField, structured)) {',
        replace: 'if (write.field === before.keyField) {',
      },
    ],
    tests: [dogfoodTests],
  },
  {
    name: 'deltasFromObserved ignores table.structured when resolving observed keys',
    edits: [
      {
        file: deltaFile,
        find: 'const structured = before.structured ?? after.structured',
        replace: 'const structured = undefined',
      },
    ],
    tests: [dogfoodTests],
  },
]
