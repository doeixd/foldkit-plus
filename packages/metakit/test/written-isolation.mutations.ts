/** Row 243: mutations of how a class instance is copied, of what a made value reaches, and of the captured built-ins, each killed by a case of the ninth soundness review or the static guard. */
const cases = [
  'packages/metakit/test/written-isolation.test.ts',
  'packages/metakit/test/written-copy.test.ts',
  'packages/metakit/test/check-builtins.test.ts',
]
const forms = '../src/stateCopyForms.ts'

export default [
  {
    name: "copy a subclass's instance as an instance of the class its place declares",
    edits: [
      {
        file: forms,
        find: '    else if (inheritsFrom(proto, each.proto)) return subclassOf(proto, each)\n',
        replace: '    else if (inheritsFrom(proto, each.proto)) form = each\n',
      },
      {
        file: forms,
        find: '  if (form.proto !== proto) {\n',
        replace: '  if (form.proto !== proto && !inheritsFrom(proto, form.proto)) {\n',
      },
      {
        file: forms,
        find: '  if (protoOf(rebuilt) !== proto ||',
        replace: '  if (protoOf(rebuilt) !== form.proto ||',
      },
    ],
    tests: cases,
  },
  {
    name: 'copy a class instance holding a key its fields do not declare',
    edits: [
      {
        file: forms,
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
        find: 'return ownExactly(value, []) ? Option.none() : new Stop<Segment>([], undefined)',
        replace: 'return Option.none()',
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
        find: 'kindCopiers.set(Object.freeze(Keyed.prototype),',
        replace: 'kindCopiers.set(Keyed.prototype,',
      },
    ],
    tests: cases,
  },
  {
    name: "leave a keyed table's prototype open",
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'if (!sealed) sealed = Object.isFrozen(Object.freeze(KeyedTable.prototype))',
        replace: 'if (!sealed) sealed = true',
      },
    ],
    tests: cases,
  },
  {
    name: 'read what a place held before the step through any value',
    edits: [
      {
        file: '../src/stateCopy.ts',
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
        file: '../src/stateCopy.ts',
        find: 'const key = find(ownKeys(value), each => !allowed(each))',
        replace: 'const key = ownKeys(value).find(each => !allowed(each))',
      },
    ],
    tests: cases,
  },
  {
    name: "walk the lowered check's struct fields with the array iterator as it is now",
    edits: [
      {
        file: '../src/loweredWritten.ts',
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
        find: 'export const scratch = <A>(): Array<A> => protoSet([], listProto)',
        replace: 'export const scratch = <A>(): Array<A> => []',
      },
    ],
    tests: cases,
  },
  // The guard reads the modules' source from disk, which a mutation (applied in memory to loaded
  // modules) never changes: its own rules are mutated instead.
  {
    name: 'the source guard lets a module-level collection through',
    edits: [{ file: './support/builtinGuard.ts', find: '    atLoad: true,\n', replace: '' }],
    tests: ['packages/metakit/test/check-builtins.test.ts'],
  },
  {
    name: 'the source guard lets for…of through',
    edits: [
      {
        file: './support/builtinGuard.ts',
        find: 'pattern: /\\bfor \\((const|let|var) [^;]* of /,',
        replace: 'pattern: /\\bfor \\((const|let|var) [^;]* off /,',
      },
    ],
    tests: ['packages/metakit/test/check-builtins.test.ts'],
  },
]
