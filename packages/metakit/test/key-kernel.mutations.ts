/**
 * Each reader of key identity given back its own copy, which the key kernel
 * law (`key-kernel.test.ts`) must catch:
 * `pnpm mutate packages/metakit/test/key-kernel.mutations.ts`.
 */
const tests = ['packages/metakit/test/key-kernel.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  {
    name: 'the compiled step screens a key for equality before it asks whether it is a scalar',
    edits: [
      {
        file: '../src/loweredKey.ts',
        find: "import { effectOption } from './loweredOption.js'",
        replace:
          "import { effectOption } from './loweredOption.js'\nimport { equalityRefusal } from './loweredScreen.js'",
      },
      {
        file: '../src/loweredKey.ts',
        find: '  return isRefusal(value) ? value : scalarKey(value, keyRefusals)',
        replace:
          "  if (isRefusal(value)) return value\n  const refused = value === null ? undefined : equalityRefusal('keyed', value)\n  return refused ?? scalarKey(value, keyRefusals)",
      },
    ],
    tests,
  },
  edit(
    'the compiled step reads an Option held at a key field as no scalar',
    'loweredKey.ts',
    '  if (option === undefined) return raw',
    '  if (option !== null) return raw',
  ),
  edit(
    'the hold codec keeps rows two of which hold one key',
    'writeHoldsCodec.ts',
    '    return Node.isRefusal(built) ? built : rows',
    '    return rows',
  ),
  edit(
    'the observed table writes a text for any object',
    'loweredSelector.ts',
    'admittedText(value, isKeyData)',
    'admittedText(value, () => true)',
  ),
  edit(
    'Machine.each words its duplicate refusal itself',
    'machineEachFold.ts',
    '  new Node.Refusal(duplicateKey(keyField, rowKey(element, keyField)))',
    "  new Node.Refusal({ reason: 'duplicate-key', at: 'keyed', detail: `two rows hold the key ${String(rowKey(element, keyField))} on field \"${keyField}\"` })",
  ),
  edit(
    "the lowered Machine.each guard reads the duplicate's key raw",
    'loweredStep.ts',
    '    else throw duplicate(keyField, rowKey(row, keyField))',
    '    else throw duplicate(keyField, (row as Record<string, unknown>)[keyField])',
  ),
  edit(
    'the kernel keeps two rows of one key',
    'keyRow.ts',
    '    if (found.has(key)) return duplicateKey(field, key)',
    '',
  ),
  edit(
    'the copy of a key follows one that holds itself for ever',
    'keyRow.ts',
    '  if (depth > DEEPEST) return undefined\n',
    '',
  ),
]
