/** Rows 233, 239 and 240: mutations of each guard of the copy a check reads a state through. */
const tests = [
  'packages/metakit/test/written-data.test.ts',
  'packages/metakit/test/written-copy.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
  'packages/metakit/test/whole-check.test.ts',
]
const copy = '../src/copyWalk.ts'
const builtins = '../src/stateCopyBuiltins.ts'
const forms = '../src/stateCopyForms.ts'
const classes = '../src/stateCopyClass.ts'
const stage = '../src/writtenStage.ts'
const lowered = '../src/loweredWritten.ts'
const step = '../src/stepCheck.ts'
const oracle = '../src/wholeCheck.ts'

export default [
  {
    name: 'a copy runs an accessor and copies what it gives',
    edits: [
      {
        file: copy,
        find: "  return !hasOwn(descriptor, 'value') || descriptor.enumerable !== true\n    ? new Stop<S>([], undefined)\n    : (descriptor as { readonly value: unknown })\n",
        replace: '  return { value: Reflect.get(value, key) }\n',
      },
    ],
    tests,
  },
  {
    name: 'a copy takes a value it did not make as made',
    edits: [
      {
        file: copy,
        find: '    if (!isObject(value) || (memo === undefined && (made.has(value) || state.fresh.has(value))))',
        replace:
          '    if (!isObject(value) || Object.isFrozen(value) || (memo === undefined && (made.has(value) || state.fresh.has(value))))',
      },
    ],
    tests,
  },
  {
    name: 'a copy holding a part that can change is recorded as made',
    edits: [
      {
        file: copy,
        find: '  mark(out, deep)\n',
        replace: '  mark(out, true)\n',
      },
    ],
    tests,
  },
  {
    name: 'a copy admits a declared field it only inherits',
    edits: [
      {
        file: copy,
        find: '  const unowned = side.inherited(guide, out)\n  if (unowned !== undefined) return new Stop<S>([unowned], undefined)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an object of another prototype is refused without looking for its inherited fields',
    edits: [
      {
        file: copy,
        find: '  const unowned = side.inherited(guide, value)\n  if (unowned !== undefined) return new Stop<S>([unowned], undefined)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a Date is copied as the caller holds it',
    edits: [
      {
        file: builtins,
        find: 'fresh(stays(value, state) ? value : new DateOf(time), state)',
        replace: '(time, fresh(value, state))',
      },
    ],
    tests,
  },
  {
    name: 'a typed array is copied as the caller holds it',
    edits: [
      {
        file: builtins,
        find: 'fresh(stays(value, state) ? value : new typed.Typed(value), state)',
        replace: 'fresh(value, state)',
      },
    ],
    tests,
  },
  {
    name: "a Date's own property is admitted",
    edits: [
      {
        file: builtins,
        find: '    return ownProperty(plain, value) ?? fresh(stays(value, state) ? value : new DateOf(time), state)\n',
        replace: '    return fresh(stays(value, state) ? value : new DateOf(time), state)\n',
      },
    ],
    tests,
  },
  {
    name: 'an Error is copied as plain data',
    edits: [
      { file: builtins, find: "    if (at === errorProto) return 'an Error'\n", replace: '' },
    ],
    tests,
  },
  {
    name: "an Option's value is not read by its own property",
    edits: [
      {
        file: forms,
        find: "  const held = ownExactly(value, ['value'], state.reads?.shape)\n    ? dataAt(value, 'value', state.reads?.shape)\n    : undefined\n",
        replace: "  const held = { value: Reflect.get(value, 'value') }\n",
      },
    ],
    tests,
  },
  {
    name: 'a class instance whose rebuild drops an own property is admitted',
    edits: [
      {
        file: classes,
        find: '    !sameKeys(builtKeys(rebuilt, proto, declares), keys) ||\n    !constructedAlike(value, rebuilt, proto, declares, shape) ||\n    !sameAt(rebuilt, input, keys)\n  )',
        replace: '    false\n  )',
      },
    ],
    tests: [...tests, 'packages/metakit/test/written-isolation.test.ts'],
  },
  {
    name: 'a later owner checks a copy of its own',
    survives:
      "equivalent: every part of an earlier owner's copy is a copy, which a later copy gives back as it is where it reads the same; the shared set only spares the second walk",
    edits: [
      {
        file: stage,
        find: 'const checked = owner.check(earlierAt(owner.at, before), held, state)',
        replace: 'const checked = owner.check(earlierAt(owner.at, before), held)',
      },
    ],
    tests,
  },
  {
    name: 'the stage gives the candidate, not the copy it checked',
    edits: [
      {
        file: stage,
        find: '  return Result.succeed(next)\n}\n',
        replace: '  return Result.succeed(candidate)\n}\n',
      },
    ],
    tests,
  },
  {
    name: 'the step check gives the value it was handed',
    edits: [
      {
        file: step,
        find: '    if (passes(type, before, copy, wholePasses)) return Result.succeed(copy)\n',
        replace: '    if (passes(type, before, copy, wholePasses)) return Result.succeed(after)\n',
      },
    ],
    tests,
  },
  {
    name: 'the oracle parses the value it was handed',
    edits: [
      {
        file: oracle,
        find: '  const checked = checkData(type, copy)\n',
        replace: '  const checked = checkData(type, value)\n',
      },
    ],
    tests,
  },
  {
    name: 'the lowered check gives the value it was handed',
    edits: [
      {
        file: lowered,
        find: '  return { ok: true, state: next }\n',
        replace: '  return { ok: true, state }\n',
      },
    ],
    tests,
  },
]
