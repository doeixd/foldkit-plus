/**
 * `pnpm mutate packages/metakit/test/small-agreement-equality.mutations.ts`:
 * mutations against existing code and the independent oracle that are killed
 * by `small-agreement-equality.test.ts`. Each step adds its new guarantees.
 */
const tests = ['packages/metakit/test/small-agreement-equality.test.ts']

export default [
  {
    name: 'equality laws: refuse even portable records as unportable',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "Node.refusedForEquality('eq.is', args) ??",
        replace:
          "(args[0]?.tags ? Node.unportable('eq.is') : Node.refusedForEquality('eq.is', args)) ??",
      },
    ],
    tests,
  },
  {
    name: 'equality laws: compare records despite a NUL in their tags',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "Node.refusedForEquality('eq.is', args) ??",
        replace: "(args[0]?.tags ? undefined : Node.refusedForEquality('eq.is', args)) ??",
      },
    ],
    tests,
  },
  {
    name: 'equality laws: accept a plain Some or None in place of an Option',
    edits: [
      {
        file: '../src/optionAmbiguity.ts',
        find: "return 'a union mixing Option with a struct tagged Some or None'",
        replace: 'return undefined',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: give the wrong reason for an open Option union',
    edits: [
      {
        file: '../src/optionAmbiguity.ts',
        find: "return 'a union mixing Option with Unknown or Any'",
        replace: "return 'a union mixing Option with a struct tagged Some or None'",
      },
    ],
    tests,
  },
  {
    name: 'equality laws: an indexed move leaves the row in place',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'return held.move(key.value, toIndex)',
        replace: 'return held',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: union drops the right operand on both representations',
    edits: [
      {
        file: '../src/ops/set.ts',
        find: 'return scalarSet([...a, ...b])',
        replace: 'return scalarSet(a)',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: a path treats known rows as a complete list',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: 'return isPart(leaf) ? partialList() : leaf',
        replace: 'return leaf',
      },
    ],
    tests,
  },
  ...['duplicate-key', 'ill-typed'].map(reason => ({
    name: 'equality laws: a list term refuses ' + reason + ' at its source index',
    edits: [
      {
        file: '../src/loweredTable.ts',
        find: "error.reason === '" + reason + "' ||",
        replace: '',
      },
    ],
    tests,
  })),
  {
    name: 'equality laws: eq.in refuses keyed candidates',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: 'if (!isList(haystack))',
        replace: 'if (!Array.isArray(haystack))',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: stored equality that calls any two stored values the same is caught',
    edits: [
      {
        file: '../src/storedSame.ts',
        find: 'if (Object.is(x, y)) return true',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: rec.get that stops reading a whole record field as its part is caught',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: '    return readValue(raw)',
        replace: '    return raw',
      },
    ],
    tests: ['packages/metakit/test/undeclared-parts.test.ts'],
  },
  {
    name: 'equality laws: arr.count refusing a keyed list is caught by index transparency',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: 'isList(items) ? items.length',
        replace: 'Array.isArray(items) ? items.length',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: leaf set read returning a raw Set is caught by the independent oracle',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: '  if (value instanceof Set) return canonicalSetFrom(value)',
        replace: '  if (false) return canonicalSetFrom(value)',
      },
    ],
    tests: ['packages/metakit/test/set-order.test.ts'],
  },
  {
    name: 'equality laws: oracle skipping keyed rows is caught',
    edits: [
      {
        file: './support/logicalOracle.ts',
        find: '  if (rows !== undefined)\n    return rows.flatMap((row, index) => domainViolations(row, `${at}[${index}]`, nextSeen))',
        replace: '  if (rows !== undefined) return []',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: oracle accepting arbitrary class instances is caught',
    edits: [
      {
        file: './support/logicalOracle.ts',
        find: '  return [`${at} is a class instance (${ctorName(value)})`]',
        replace: '  return []',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: oracle picking the first admitting union member instead of flagging ambiguity is caught',
    edits: [
      {
        file: './support/logicalOracle.ts',
        find: "        } else if (!oracleEqual(chosen, next.value)) {\n          return { ok: false, reason: 'ambiguous' }\n        }",
        replace:
          '        } else if (!oracleEqual(chosen, next.value)) {\n          continue\n        }',
      },
    ],
    tests,
  },
]
