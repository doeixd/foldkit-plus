/** Row 233: mutations of each guard that holds a state to data, read once. */
const tests = [
  'packages/metakit/test/written-data.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
  'packages/metakit/test/whole-check.test.ts',
  'packages/metakit/test/written-readers.test.ts',
]
const seal = '../src/seal.ts'
const lowered = '../src/loweredWritten.ts'
const oracle = '../src/wholeCheck.ts'
const step = '../src/stepCheck.ts'
const forms = '../src/wholeCheckForms.ts'
const places = '../src/loweredPlaces.ts'

/** Row 239: a check reads a state that cannot change while it is read. */
const row239 = [
  {
    name: 'the seal freezes only plain parts',
    edits: [
      {
        file: seal,
        find: '  const still = read !== readHashMap && frozen(value)\n',
        replace: '  const still = read !== readHashMap && plain && frozen(value)\n',
      },
    ],
    tests,
  },
  {
    name: 'the seal freezes a HashMap',
    edits: [
      {
        file: seal,
        find: '  const still = read !== readHashMap && frozen(value)\n',
        replace: '  const still = frozen(value)\n',
      },
    ],
    tests,
  },
  {
    name: "a Date's time is not remembered",
    edits: [{ file: seal, find: '  if (value instanceof Date) return readDate\n', replace: '' }],
    tests,
  },
  {
    name: "a typed array's bytes are not remembered",
    edits: [
      {
        file: seal,
        find: '  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) return readBytes\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the oracle looks for no accessor where the seal passes',
    edits: [
      {
        file: oracle,
        find: '  if (sealed !== Sealed) {\n',
        replace: '  if (sealed === Fails) {\n',
      },
    ],
    tests,
  },
  {
    name: "the oracle admits a Set's own property",
    edits: [
      {
        file: forms,
        find: '    if (own !== undefined) return Option.some([Segment.Key({ key: own })])\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the oracle admits an inherited field',
    edits: [
      {
        file: forms,
        find: '      ? node.propertySignatures.find(each => inherited(value, each.name))\n',
        replace: '      ? node.propertySignatures.find(() => false)\n',
      },
    ],
    tests,
  },
  {
    name: "the lowered check admits a Set's own property",
    edits: [
      {
        file: places,
        find: "    if (own !== undefined) return [{ _tag: 'Key', key: own }]\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the lowered check admits an inherited field',
    edits: [
      {
        file: places,
        find: '  const unowned = names.fields?.find(each => inherited(value, each.name))\n',
        replace: '  const unowned = names.fields?.find(() => false)\n',
      },
    ],
    tests,
  },
  {
    name: 'the lowered check reads past a Redacted',
    edits: [{ file: places, find: '  if (isRedacted(value)) return []\n', replace: '' }],
    tests,
  },
  {
    name: "the step reads a keyed row's inherited field",
    edits: [
      {
        file: step,
        find: '  return rows.some(each => Option.isSome(accessorAt(row, each))) ? Fails : shown\n',
        replace: '  return shown\n',
      },
    ],
    tests,
  },
  {
    name: "the lowered check reads a keyed row's inherited field",
    edits: [
      {
        file: lowered,
        find: '  return rows.some(each => accessorAt(row, each) !== undefined) ? Fails : shown\n',
        replace: '  return shown\n',
      },
    ],
    tests,
  },
]

export default [
  ...row239,
  {
    name: 'seal an accessor as plain data',
    edits: [
      {
        file: seal,
        find: "      if (!('value' in descriptor) || seal(descriptor.value, tables, open) === Passes) {\n",
        replace:
          "      if ('value' in descriptor && seal(descriptor.value, tables, open) === Passes) {\n",
      },
    ],
    tests,
  },
  {
    name: 'the lowered check names no accessor before it reads',
    edits: [
      {
        file: lowered,
        find: '  accessorAt(check, value) ?? dataAt(check, value)\n',
        replace: '  dataAt(check, value)\n',
      },
    ],
    tests,
  },
  {
    name: 'the oracle reads a value before it looks for an accessor',
    edits: [
      {
        file: oracle,
        find: '    const held = accessorAt(type, value)\n',
        replace: '    const held = Option.none()\n',
      },
    ],
    tests,
  },
  {
    name: 'a set changed while the check read is never seen',
    edits: [
      {
        file: seal,
        find: '    for (const [value, before] of read) if (changedSince(value, before)) return [shown, true]\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the lowered check admits a state whose set changed while it read',
    edits: [
      {
        file: lowered,
        find: '    if (passes && !changed) continue\n',
        replace: '    if (passes) continue\n',
      },
    ],
    tests,
  },
  {
    name: 'the step admits a state whose set changed while it read',
    edits: [
      {
        file: step,
        find: '    if (shown !== Fails && !changed) return passed\n',
        replace: '    if (shown !== Fails) return passed\n',
      },
    ],
    tests,
  },
  {
    name: 'the oracle admits a state whose set changed while it read',
    edits: [
      {
        file: oracle,
        find: '  if (Result.isFailure(outcome) || !changed) return outcome\n',
        replace: '  if (Result.isFailure(outcome) || true) return outcome\n',
      },
    ],
    tests,
  },
  {
    name: 'the lowered check reads a set itself, not as it first read it',
    edits: [
      {
        file: lowered,
        find: '      for (const element of contentsOf(value))\n',
        replace: '      for (const element of value)\n',
      },
    ],
    tests,
  },
  {
    name: 'the lowered check stops sealing rows at the first that is not sealed',
    edits: [
      {
        file: lowered,
        find: '  for (const each of rows) shown = least(shown, seal(each, tableRows))\n',
        replace:
          '  for (const each of rows) {\n    shown = least(shown, seal(each, tableRows))\n    if (shown !== Sealed) break\n  }\n',
      },
    ],
    tests,
  },
  {
    name: 'the lowered seal does not look through a keyed table',
    edits: [
      {
        file: lowered,
        find: 'const tableRows = (value: object): ReadonlyArray<unknown> | undefined => tableRead(value)?.rows()\n',
        replace: 'const tableRows = (_: object): ReadonlyArray<unknown> | undefined => undefined\n',
      },
    ],
    tests,
  },
  {
    name: "the step's seal does not look through a keyed list",
    edits: [
      {
        file: forms,
        find: '  if (isHeldList(value)) return value.toArray()\n',
        replace: '',
      },
    ],
    tests,
  },
]
