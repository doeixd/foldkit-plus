const tests = [
  'packages/metakit/test/list-key-review.test.ts',
  'packages/metakit/test/pairs-conformance.test.ts',
]
const own = ['packages/metakit/test/list-key-review.test.ts']

export default [
  {
    name: 'move compares the Option itself, not the value a path reads',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: '? readable((item as Record<string, unknown>)[keyField])',
        replace: '? (item as Record<string, unknown>)[keyField]',
      },
    ],
    tests,
  },
  {
    name: 'move moves only the first match',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'if (normCand === normKey) {',
        replace: 'if (normCand === normKey && matched.length === 0) {',
      },
    ],
    tests: own,
  },
  {
    name: 'move does not clamp a negative index to 0',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'Math.max(0, Math.min(rest.length, toIndex))',
        replace: 'Math.min(rest.length, toIndex)',
      },
    ],
    tests: own,
  },
  {
    name: 'a literal takes an instance of a class that extends Array',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '} else if (Object.getPrototypeOf(value) !== Array.prototype) {',
        replace: '} else if (false) {',
      },
    ],
    tests: own,
  },
  {
    name: 'a literal takes an undefined inside an array or object',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "if ('value' in descriptor && descriptor.value === undefined) return true",
        replace: '',
      },
    ],
    tests: own,
  },
  {
    name: 'a key selector takes a field the element Schema does not declare',
    edits: [
      {
        file: '../src/fieldSelector.ts',
        find: 'if (declaredOnly && Option.isSome(declared)) {',
        replace: 'if (false) {',
      },
    ],
    tests: own,
  },
  {
    name: 'the set refusal names the kind of the value for both',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'Node.illTyped(id, `a ${typeof a} in a set of ${typeof a}s`, b)',
        replace: 'Node.illTyped(id, `a ${typeof b} in a set of ${typeof b}s`, a)',
      },
    ],
    tests: own,
  },
]
