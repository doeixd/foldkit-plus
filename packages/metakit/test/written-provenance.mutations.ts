/** Row 241: mutations of what a check trusts as it is, each killed by a case of the seventh soundness review or the law over a state a step gave. */
const cases = [
  'packages/metakit/test/written-provenance.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
]
const copy = '../src/stateCopy.ts'
const forms = '../src/stateCopyForms.ts'
const loweredCopy = '../src/loweredCopy.ts'
const noop = ['packages/metakit/test/written-incremental.test.ts']

export default [
  {
    name: 'check and copy a state no write changed',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: 'if (Object.is(candidate, before) && standsAsGiven(candidate))',
        replace: 'if (false)',
      },
    ],
    tests: noop,
  },
  {
    name: 'check and copy a lowered state no write changed',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: 'if (before !== undefined && Object.is(state, before) && standsAsGiven(state))',
        replace: 'if (false)',
      },
    ],
    tests: noop,
  },
  {
    name: 'a refused update hands back a copy of its state',
    edits: [
      {
        file: '../src/machineRun.ts',
        find: '    onFailure: () => [state, []] as const,\n',
        replace: '    onFailure: () => [{ ...state }, []] as const,\n',
      },
    ],
    tests: noop,
  },
  {
    name: 'trust a built-in a copy made, whatever its prototype',
    edits: [
      {
        file: copy,
        find: '  const plain = side as Guide<unknown, S>\n',
        replace:
          '  const plain = side as Guide<unknown, S>\n  if (ours.has(value) && ownProperty(plain, value) === undefined) return fresh(value, state)\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'take a BigDecimal on any prototype that carries the type id',
    edits: [
      {
        file: forms,
        find: "  if (all.some(each => Taught.$is('Proto')(each) && each.proto === proto))\n",
        replace: '  if (true)\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'give back a BigDecimal a copy made as it is',
    edits: [
      {
        file: forms,
        find: '  const other = Reflect.ownKeys(value).find(key => !decimalKeys.includes(key))\n',
        replace:
          '  if (ours.has(value)) return value\n  const other = Reflect.ownKeys(value).find(key => !decimalKeys.includes(key))\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'trust a class instance a copy made',
    edits: [
      {
        file: forms,
        find: '  return keep(rebuilt, false, state)\n',
        replace: '  return keep(rebuilt, true, state)\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'build a URL copy with the global URL as it is now',
    edits: [{ file: copy, find: 'new UrlOf(href)', replace: 'new URL(href)' }],
    tests: cases,
  },
  {
    name: "read a Set's elements by `Set.prototype.values` as it is now",
    edits: [
      {
        file: copy,
        find: 'drained(apply(setValues, value, []), setNext)',
        replace: '[...Set.prototype.values.call(value as Set<unknown>)]',
      },
    ],
    tests: cases,
  },
  {
    name: 'convert a typed array under the prototype of another kind',
    edits: [
      {
        file: copy,
        find: '    if (textOf(typedName, value) !== typed.name) return new Stop<S>([], kindOf(proto))\n',
        replace: '',
      },
    ],
    tests: cases,
  },
  {
    name: 'give back a RegExp a copy made, whatever its lastIndex',
    edits: [
      {
        file: copy,
        find: "ours.has(value) && priorAt(value, 'lastIndex') === 0",
        replace: 'ours.has(value)',
      },
    ],
    tests: cases,
  },
  {
    name: 'refuse an Effect Option on the lowered side at its own place, not what it holds',
    edits: [
      {
        file: loweredCopy,
        find: '      if (part instanceof Stop) return part\n',
        replace: '',
      },
    ],
    tests: cases,
  },
]
