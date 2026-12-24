/**
 * `pnpm mutate packages/metakit/test/small-agreement-equality.mutations.ts`:
 * mutations against existing code and the independent oracle that are killed
 * right now by `small-agreement-equality.test.ts`. The ten design-note
 * mutations covering Steps 2–9's new guarantees (shallow read, eager keyed
 * read, `arr.append` refusing non-row or
 * `duplicate-key`, `rec.make` building Option, kernel equating Option/plain,
 * kernel ignoring non-enumerable prop, operator calling `readHeld`, union
 * choosing first admitting member) join this spec as each step lands.
 */
const tests = ['packages/metakit/test/small-agreement-equality.test.ts']

export default [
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
        find: '    return readHeld(raw)',
        replace: '    return raw',
      },
    ],
    tests,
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
    tests,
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
