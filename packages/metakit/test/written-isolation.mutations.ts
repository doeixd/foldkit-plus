/** Row 243: mutations of how a class instance is copied, of what a made value reaches, and of the captured built-ins, each killed by a case of the ninth soundness review or the static guard. */
const cases = [
  'packages/metakit/test/written-isolation.test.ts',
  'packages/metakit/test/written-copy.test.ts',
  'packages/metakit/test/check-builtins.test.ts',
]
const forms = '../src/stateCopyForms.ts'
const classes = '../src/stateCopyClass.ts'

export default [
  {
    name: "copy a subclass's instance as an instance of the class its place declares",
    edits: [
      {
        file: classes,
        find: '    else if (inheritsFrom(proto, each.proto)) ancestor = each\n',
        replace: '    else if (inheritsFrom(proto, each.proto)) form = each\n',
      },
      {
        file: classes,
        find: '  if (form.proto !== proto) {\n',
        replace: '  if (form.proto !== proto && !inheritsFrom(proto, form.proto)) {\n',
      },
      {
        file: classes,
        find: '  if (rebuiltProto !== proto) return unrebuilt(proto)\n',
        replace: '  if (rebuiltProto !== form.proto) return unrebuilt(proto)\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'copy a class instance holding a key its fields do not declare',
    edits: [
      {
        file: classes,
        find: '    if (guide.length === 0) return unrebuilt(proto)\n',
        replace: '',
      },
    ],
    tests: cases,
  },
  {
    name: 'take a none as it is, whatever it holds',
    edits: [
      {
        file: forms,
        find: '    if (!ownExactly(value, [], state.reads?.shape)) return new Stop<Segment>([], undefined)',
        replace: '',
      },
    ],
    tests: cases,
  },
  {
    name: 'leave a structured key open',
    edits: [
      { file: '../src/key.ts', find: 'return sealedKey(structured)', replace: 'return structured' },
    ],
    tests: cases,
  },
  {
    name: "leave a keyed list's prototype open",
    edits: [
      {
        file: '../src/keyedList.ts',
        find: 'freeze(Keyed.prototype),\n  keyedCopyBy(',
        replace: 'Keyed.prototype,\n  keyedCopyBy(',
      },
    ],
    tests: cases,
  },
  {
    name: "leave a keyed table's prototype open",
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'if (!sealed) sealed = isFrozen(freeze(KeyedTable.prototype)) && isFrozen(freeze(KeyedTable))',
        replace: 'if (!sealed) sealed = true',
      },
    ],
    tests: cases,
  },
  {
    name: 'read what a place held before the step through any value',
    edits: [
      {
        file: '../src/stateCopyMarks.ts',
        find: '  isObject(earlier) && ours.has(earlier) ? priorAt(earlier, key) : undefined',
        replace: '  priorAt(earlier, key)',
      },
    ],
    tests: cases,
  },
  {
    name: "find a built-in's own property with Array.prototype.find as it is now",
    edits: [
      {
        file: '../src/stateCopyBuiltins.ts',
        find: `  const keys = ownKeys(value)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    if (!allowed(key)) return new Stop<S>([side.keySegment(key)], undefined)
  }
  return undefined`,
        replace: `  const key = ownKeys(value).find(each => !allowed(each))
  return key === undefined ? undefined : new Stop<S>([side.keySegment(key)], undefined)`,
      },
    ],
    tests: cases,
  },
  {
    name: "walk the lowered check's struct fields with the array iterator as it is now",
    edits: [
      {
        file: '../src/loweredWrittenCheck.ts',
        find: '      for (let at = 0; at < check.fields.length; at++) {\n        const each = check.fields[at]!\n        if (!holds(value, each.name)) {',
        replace:
          '      for (const each of check.fields) {\n        if (!holds(value, each.name)) {',
      },
    ],
    tests: cases,
  },
  {
    name: "fill the copy's own lists on Array.prototype",
    edits: [
      {
        file: '../src/platform.ts',
        find: 'export const scratch = <A>(): Scratch<A> => protoSet([], listProto)',
        replace: 'export const scratch = <A>(): Scratch<A> => []',
      },
    ],
    tests: cases,
  },
  // The guard's own rules are mutated in `check-builtins.mutations.ts`.
]
