/**
 * The compiled reader against the reference where the cross-reader review of
 * 2026-12-18 found them apart, each fault restored in turn:
 * `pnpm mutate packages/metakit/test/compiled-transition-option-and-read-once.mutations.ts`.
 */
const tests = ['packages/metakit/test/compiled-transition-option-and-read-once.test.ts']
const ops = '../src/loweredOps.ts'
const step = '../src/compileStep.ts'
const copy = '../src/loweredCopy.ts'
const check = '../src/loweredWrittenCheck.ts'
const structured = '../src/loweredStructured.ts'

export default [
  {
    name: "a lazy walk reads every element of a fold's source list, not only what the fold reads",
    edits: [
      {
        file: '../src/pathRead.ts',
        find: '  const copy = rows ? safeListRead(value, reads) : copyRead(value, reads)',
        replace: '  const copy = copyRead(value, reads)',
      },
    ],
    tests: [...tests, 'packages/metakit/test/footprint-agreement.test.ts'],
  },
  {
    name: 'a value a path ends at is copied again at every read of it',
    edits: [
      {
        file: '../src/copyWalk.ts',
        find: '    if (known !== undefined) return known\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an own accessor read in lazy mode runs its getter',
    edits: [
      {
        file: '../src/copyWalk.ts',
        find: "  return hasOwn(descriptor, 'value')\n    ? { ...descriptor, value: descriptor.value }\n    : new Stop<S>([], undefined)",
        replace:
          "  return hasOwn(descriptor, 'value')\n    ? { ...descriptor, value: descriptor.value }\n    : { value: Reflect.get(owner, key), enumerable: descriptor.enumerable === true }",
      },
    ],
    tests,
  },
  {
    name: "evaluation's path reads the caller's value in place",
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'return readHeld(base, path, reads, rows)',
        replace: 'return readSegments(base, path.segments, undefined, path, rows)',
      },
      {
        file: '../src/ops/eval.ts',
        find: '  readFoldResult,\n',
        replace: '  readFoldResult,\n  readSegments,\n',
      },
    ],
    tests,
  },
  {
    name: "residualize's path reads the caller's value in place",
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'Option.match(lookupRead(env, path, reads), {',
        replace: 'Option.match(lookupRead(env, path), {',
      },
    ],
    tests,
  },
  {
    name: "a compiled expression's path reads the caller's value in place",
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "const at = scope.reads === undefined ? use(scope.unit, 'at') : J.member(scope.reads, 'at')",
        replace: "const at = use(scope.unit, 'at')",
      },
    ],
    tests,
  },
  {
    name: 'a lazy read of an Effect Some refuses another own key beside its value',
    edits: [
      {
        file: '../src/readOnce.ts',
        find: '  const read = effectOption(value, state.reads?.shape)\n',
        replace:
          "  const read = Reflect.ownKeys(value).length > 1 ? { read: 'accessor' as const } : effectOption(value, state.reads?.shape)\n",
      },
    ],
    tests: [...tests, 'packages/metakit/test/compiled-option-recognition.test.ts'],
  },
  {
    name: 'a lazy read refuses a kind no copy rebuilds (a keyed list, a class instance) instead of reading it in place',
    edits: [
      {
        file: '../src/readOnce.ts',
        find: 'walkWith((_side, _guide, value) => value)',
        replace: "walkWith(() => new Stop([], 'an object of a kind no copy rebuilds'))",
      },
    ],
    tests: [...tests, 'packages/metakit/test/keyed-reads.test.ts'],
  },
  {
    name: "arr.with's index screen reads an Effect Some, not what it holds",
    edits: [
      {
        file: structured,
        find: "const finite = screened('arr.with', index)",
        replace: 'const finite = index',
      },
    ],
    tests,
  },
  {
    name: "arr.move's index screen reads an Effect Some, not what it holds",
    edits: [
      {
        file: structured,
        find: "const at = screened('arr.move', index)",
        replace: 'const at = index',
      },
    ],
    tests,
  },
  {
    name: "arr.move's key screen passes an Effect Option",
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "      : new Refusal('unsupported', at, UNDECLARED_OPTION)",
        replace: '      : undefined',
      },
    ],
    tests,
  },
  {
    name: 'Compile.transition runs against the page runtime, whose copy refuses an Effect Option',
    edits: [
      {
        file: step,
        find: 'const step = executeModule(program, hostLowered, LoweredStructured) as Step<',
        replace: 'const step = executeModule(program, Lowered, LoweredStructured) as Step<',
      },
    ],
    tests,
  },
  {
    name: "the host's copy knows no Effect Option by its prototypes",
    edits: [
      {
        file: copy,
        find: 'proto !== null && (proto === effect.someProto || proto === effect.noneProto)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: "the host's copy takes a Some with another own key beside its value",
    edits: [
      {
        file: copy,
        find: "keys.length === 1 && keys[0] === 'value'",
        replace: "keys[0] === 'value'",
      },
    ],
    tests,
  },
  {
    name: 'the whole check reads only the plain form, refusing the Effect Option the copy rebuilt',
    edits: [
      {
        file: check,
        find: '(isObject(value) && ours.has(value) && !isPlainRecord(value) ? effectOption(value) : undefined)',
        replace: 'undefined',
      },
    ],
    tests,
  },
  {
    name: 'the arithmetic non-finite screen reads an Effect Some, not what it holds',
    edits: [
      {
        file: ops,
        find: '    const value = screened(id, values[i])\n',
        replace: '    const value = values[i]\n',
      },
    ],
    tests,
  },
  {
    name: 'the comparison NaN screen reads an Effect Some, not what it holds',
    edits: [
      {
        file: ops,
        find: 'if (objectIs(screened(id, a), NaN) || objectIs(screened(id, b), NaN)) throw unordered(id)',
        replace: 'if (objectIs(a, NaN) || objectIs(b, NaN)) throw unordered(id)',
      },
    ],
    tests,
  },
  {
    name: '#867: evaluation reads a value a path ends at by its positions, as a fold reads its source',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: '  const copy = rows ? safeListRead(value, reads) : copyRead(value, reads)',
        replace: '  const copy = safeListRead(value, reads)',
      },
    ],
    tests: ['packages/metakit/test/k13-eval-outcomes.test.ts'],
  },
  {
    name: '#867: the compiled reader reads a value a path ends at by its positions, as a fold reads its source',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "J.invoke(J.member(scope.reads, rows ? 'list' : 'end'), [expr])",
        replace: "J.invoke(J.member(scope.reads, 'list'), [expr])",
      },
      {
        file: '../src/compileNode.ts',
        find: "J.invoke(J.member(scope.reads, rows ? 'list' : 'end'), [walked])",
        replace: "J.invoke(J.member(scope.reads, 'list'), [walked])",
      },
    ],
    tests: ['packages/metakit/test/k13-eval-outcomes.test.ts'],
  },
  {
    name: '#867: the equality kernel walks a value that holds itself',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '    if (open.has(value)) return holdsItself(at)\n',
        replace: '',
      },
    ],
    tests: [
      'packages/metakit/test/equality-kernel.test.ts',
      'packages/metakit/test/k13-eval-outcomes.test.ts',
    ],
  },
  {
    name: '#867: the lowered equality screen walks a value that holds itself',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "  if (within.open.has(value)) return new Refusal('unsupported', at, 'a value that holds itself')\n",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/equality-kernel.test.ts'],
  },
]
