/**
 * Mutations for `@doeixd/metakit/kit` (W12 item 59):
 * `pnpm mutate packages/metakit/test/item59.mutations.ts`
 */
const kitTests = ['packages/metakit/test/kit.test.ts']

export default [
  // Kit.refs: canonical AddressText, identity equality, reserved names, empty owner
  {
    name: 'refs accepts an empty owner string',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '  if (owner.trim().length === 0) {',
        replace: '  if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'refs allows reserved property names such as then or constructor',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '    if (RESERVED_REF_NAMES.has(name)) {',
        replace: '    if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'Ref Equal.equals ignores collection token and matches refs from another refs() call',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '    return isRef(that) && this[RefToken] === (that as RefInternal)[RefToken] && this.name === that.name',
        replace: '    return isRef(that) && this.owner === that.owner && this.name === that.name',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'Ref PrimaryKey formats as owner.name instead of canonical AddressText JSON',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '  JSON.stringify([owner, name]) as AddressText',
        replace: '  `${owner}.${name}` as AddressText',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'Kit.has accepts a ref from another collection with the same key name',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '  isRef(ref) && Object.hasOwn(collection, ref.name) && collection[ref.name] === ref',
        replace: '  isRef(ref) && Object.hasOwn(collection, ref.name)',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'Kit.table accepts duplicate entries instead of refusing collisions',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '    if (byRef.has(verified)) {',
        replace: '    if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'Kit.table accepts a partial list missing refs from the collection',
    edits: [
      {
        file: '../src/kitRef.ts',
        find: '  if (missing.length > 0) {',
        replace: '  if (false) {',
      },
    ],
    tests: kitTests,
  },
  // Kit.carrier: slot validation, non-overwrite, missing reader refusal, preserving prior slots
  {
    name: 'readerSlot accepts an empty slot id',
    edits: [
      {
        file: '../src/kitCarrier.ts',
        find: '    if (id.trim().length === 0) {',
        replace: '    if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'carry overwrites an existing reader slot instead of refusing',
    edits: [
      {
        file: '../src/kitCarrier.ts',
        find: '  if (Object.hasOwn(value, slot.symbol)) {',
        replace: '  if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'carry drops previously carried symbol slots when composing a second slot',
    edits: [
      {
        file: '../src/kitCarrier.ts',
        find: '  const copy = Object.create(\n    Object.getPrototypeOf(value) as object | null,\n    Object.getOwnPropertyDescriptors(value),\n  ) as V',
        replace: '  const copy = { ...value } as V',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'readerOf returns undefined instead of throwing when slot is absent',
    edits: [
      {
        file: '../src/kitCarrier.ts',
        find: '  if (!hasReader(value, slot)) {',
        replace: '  if (false) {',
      },
    ],
    tests: kitTests,
  },
  // Kit.staged: duplicate key refusal, reserved key refusal, validate callback, empty owner
  {
    name: 'staged.step allows redefining a key from an earlier stage',
    edits: [
      {
        file: '../src/kitStaged.ts',
        find: '    if (Object.hasOwn(merged, key)) {',
        replace: '    if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'staged.step allows reserved keys such as then',
    edits: [
      {
        file: '../src/kitStaged.ts',
        find: '    if (RESERVED_STAGE_KEYS.has(key)) {',
        replace: '    if (false) {',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'staged.step skips the validate callback',
    edits: [
      {
        file: '../src/kitStaged.ts',
        find: '    validate?.(value, key)',
        replace: '    void value',
      },
    ],
    tests: kitTests,
  },
  {
    name: 'staged accepts an empty owner string',
    edits: [
      {
        file: '../src/kitStaged.ts',
        find: '  if (options?.owner !== undefined && options.owner.trim().length === 0) {',
        replace: '  if (false) {',
      },
    ],
    tests: kitTests,
  },
  // Kit.dual: explicit self position preserved
  {
    name: 'dual ignores self: 1 and always inserts receiver at index 0',
    edits: [
      {
        file: '../src/syntaxDual.ts',
        find: '        const full = [...args.slice(0, selfPos), self, ...args.slice(selfPos)]',
        replace: '        const full = [self, ...args]',
      },
    ],
    tests: kitTests,
  },
]
