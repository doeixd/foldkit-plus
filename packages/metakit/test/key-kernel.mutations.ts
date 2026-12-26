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
  edit(
    'the compiled step screens a key for equality before it asks whether it is a scalar',
    'loweredKey.ts',
    '  const value = keyRead(raw)\n  return isRefusal(value) ? value : scalarKey(value, keyRefusals)',
    "  if (raw === undefined || raw === null) return null\n  const refused = equalityRefusal('keyed', raw)\n  if (refused !== undefined) return refused\n  return scalarKey(raw, keyRefusals)",
  ),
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
