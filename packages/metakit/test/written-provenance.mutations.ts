/** Row 241: mutations of what a check trusts as it is, each killed by a case of the seventh soundness review or the law over a state a step gave. */
const cases = [
  'packages/metakit/test/written-provenance.test.ts',
  'packages/metakit/test/written-incremental.test.ts',
]
const copy = '../src/stateCopy.ts'
const builtins = '../src/stateCopyBuiltins.ts'
const classes = '../src/stateCopyClass.ts'
const decimal = '../src/stateCopyDecimal.ts'
const loweredCopy = '../src/loweredCopy.ts'
const noop = ['packages/metakit/test/written-incremental.test.ts']

export default [
  {
    name: 'check and copy a state no write changed',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: 'if (same(candidate, before) && standsAsGiven(given))',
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
        find: 'if (before !== undefined && same(state, before) && standsAsGiven(given))',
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
        file: builtins,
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
        file: decimal,
        find: 'if (match) return copy(value, proto, state)',
        replace: 'return copy(value, proto, state)',
      },
    ],
    tests: cases,
  },
  {
    name: 'leave a BigDecimal copy open to rewriting',
    edits: [
      {
        file: decimal,
        find: "put(out, 'normalized', normal ?? out)\n  return freeze(out)",
        replace: "put(out, 'normalized', normal ?? out)\n  return out",
      },
    ],
    tests: cases,
  },
  {
    name: 'trust a class instance a copy made',
    edits: [
      {
        file: classes,
        find: '  return keep(rebuilt, false, state)\n',
        replace: '  return keep(rebuilt, true, state)\n',
      },
    ],
    tests: cases,
  },
  {
    name: 'build a URL copy with the global URL as it is now',
    edits: [{ file: builtins, find: 'new UrlOf(href)', replace: 'new URL(href)' }],
    tests: cases,
  },
  {
    name: "read a Set's elements by `Set.prototype.values` as it is now",
    edits: [
      {
        file: '../src/platform.ts',
        find: 'drained(apply(setValues, set, []), setNext)',
        replace: '[...Set.prototype.values.call(set as Set<unknown>)]',
      },
    ],
    tests: cases,
  },
  {
    name: 'convert a typed array under the prototype of another kind',
    edits: [
      {
        file: builtins,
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
        file: builtins,
        find: "stays(value, state) && priorAt(value, 'lastIndex') === 0",
        replace: 'stays(value, state)',
      },
    ],
    tests: cases,
  },
  {
    name: 'refuse an Effect Option on the lowered side at its own place, not what it holds',
    edits: [
      {
        file: loweredCopy,
        find: 'option.held, undefined)\n      if (isStop(part)) return part\n',
        replace: 'option.held, undefined)\n',
      },
    ],
    tests: cases,
  },
]
