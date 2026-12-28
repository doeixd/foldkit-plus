// Rule 19 for docs/semantics.md section 8 (a kept value): one mutation per case
// that breaks the behaviour the sentence claims.
const sort = '../src/keptSort.ts'
const distinct = '../src/keptDistinct.ts'
const group = '../src/keptGroup.ts'
const joinState = '../src/keptJoinState.ts'
const folds = '../src/keptFolds.ts'
const ops = '../src/keptOperators.ts'
const map = '../src/keptMap.ts'
const pipeline = '../src/keptPipeline.ts'

const file = 'packages/metakit/test/semantics-claims-kept.test.ts'
const tests = [file]

export default [
  {
    name: 'sort lets a non-finite key through',
    edits: [
      { file: sort, find: '      if (!Number.isFinite(raw)) {', replace: '      if (false) {' },
    ],
    tests,
  },
  {
    name: 'a kept fold ignores a non-finite value in its step',
    edits: [
      {
        file: '../src/keptSum.ts',
        find: '  if (!Number.isFinite(v)) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'join keeps a refused key as an unpaired parent',
    edits: [
      {
        file: joinState,
        find: '    if (Result.isFailure(res)) return keptRefused(res.failure)\n    if (res.success !== null) {',
        replace: '    if (Result.isFailure(res)) continue\n    if (res.success !== null) {',
      },
    ],
    tests,
  },
  {
    name: 'distinct keeps a removed row in its reverse index (clause 2 auxiliary state)',
    edits: [{ file: distinct, find: '    reverse = reverse.remove(k)\n', replace: '' }],
    tests,
  },
  {
    name: 'a group keeps an emptied bucket fold (clause 2 auxiliary state)',
    edits: [
      {
        file: group,
        find: '      folds = folds.remove(gKey)\n      foldRefusals = foldRefusals.remove(gKey)',
        replace: '      foldRefusals = foldRefusals.remove(gKey)',
      },
    ],
    tests,
  },
  {
    name: 'a least value needs its index after its row leaves, and the index forgets the removal',
    edits: [
      {
        file: folds,
        find: '      refusals = removeAuxKey(refusals, key)\n      order = order.remove(key).index\n    },\n    Updated: ({ key, after }) => {\n      if (sync.oldOrd === undefined || sync.newOrd === undefined) return\n      refusals = removeAuxKey(refusals, key)\n      const res = evalOne(after)',
        replace:
          '      refusals = removeAuxKey(refusals, key)\n    },\n    Updated: ({ key, after }) => {\n      if (sync.oldOrd === undefined || sync.newOrd === undefined) return\n      refusals = removeAuxKey(refusals, key)\n      const res = evalOne(after)',
      },
    ],
    tests,
  },
  {
    name: 'a resumable pipeline marked unknown is never rebuilt',
    edits: [
      {
        file: pipeline,
        find: '        resumable: asResumable(state),\n        outcome: pipelineOutcome(state),\n        rebuilt: true,',
        replace:
          '        resumable: asResumable(state),\n        outcome: pipelineOutcome(state),\n        rebuilt: false,',
      },
    ],
    tests,
  },
  {
    name: 'a map moves a row without emitting the change of key order',
    edits: [
      {
        file: ops,
        find: 'if (oldRank !== newRank) out.push(movedDelta(k, oldRank, newRank, val))',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'filter orders its output by the key text',
    edits: [
      {
        file: ops,
        find: '        : keptValue(entriesOfTable(s.table) as ReadonlyArray<readonly [unknown, unknown]>),\n    Map:',
        replace:
          '        : keptValue(\n            [...entriesOfTable(s.table)].sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)) as ReadonlyArray<readonly [unknown, unknown]>,\n          ),\n    Map:',
      },
    ],
    tests,
  },
  {
    name: 'join orders its parents by the key text',
    edits: [
      {
        file: joinState,
        find: '  return keptValue(out)\n}',
        replace:
          '  return keptValue(out.sort((x, y) => (String(x[0]) < String(y[0]) ? -1 : 1)))\n}',
      },
    ],
    tests,
  },
  {
    name: 'sort ties a Key.by key by its encoded text, ignoring the source list declaration',
    edits: [
      {
        file: '../src/keptKeyOrder.ts',
        find: '  return structured === undefined ? canonicalKeyOrder : structuredKeyOrder(structured)',
        replace: '  return canonicalKeyOrder',
      },
    ],
    tests,
  },
  {
    name: 'sort ties by the key text where the source is a plain array',
    edits: [
      {
        file: sort,
        find: '    return keyOrder.compare(a[orderBy.length], b[orderBy.length])',
        replace: '    return String(a[orderBy.length]) < String(b[orderBy.length]) ? -1 : 1',
      },
    ],
    tests,
  },
  {
    name: 'compareCodePoint orders by UTF-16 code unit',
    edits: [
      {
        file: '../src/textOrder.ts',
        find: '    const x = codePointAt(a, i)\n    const y = codePointAt(b, j)',
        replace:
          '    const x = a.charCodeAt(i) || undefined\n    const y = b.charCodeAt(j) || undefined',
      },
    ],
    tests,
  },
  {
    name: 'a canonical key orders numbers by their text',
    edits: [
      {
        file: map,
        find: '    return na < nb ? -1 : na > nb ? 1 : 0\n  }\n  if (ra === 3)',
        replace:
          '    return String(na) < String(nb) ? -1 : String(na) > String(nb) ? 1 : 0\n  }\n  if (ra === 3)',
      },
    ],
    tests,
  },
  {
    name: 'a canonical key puts true before false',
    edits: [
      {
        file: map,
        find: '  if (ra === 1) return a ? 1 : -1',
        replace: '  if (ra === 1) return a ? -1 : 1',
      },
    ],
    tests,
  },
  {
    name: 'a canonical key puts null last',
    edits: [
      {
        file: map,
        find: '  if (ra !== rb) return ra - rb',
        replace: '  if (ra !== rb) return rb - ra',
      },
    ],
    tests,
  },
  {
    name: 'distinct orders a tuple by its length first',
    edits: [
      {
        file: distinct,
        find: '      for (let i = 0; i < x.length && i < y.length; i++) {\n        const c = compareCanonicalKey(x[i], y[i])',
        replace:
          '      if (x.length !== y.length) return x.length - y.length\n      for (let i = 0; i < x.length && i < y.length; i++) {\n        const c = compareCanonicalKey(x[i], y[i])',
      },
      {
        file: distinct,
        find: '        const c = compareCanonicalKey(x[i], y[i])',
        replace: '        const c = compareCanonicalKey(y[i], x[i])',
      },
    ],
    tests,
  },
  {
    name: 'distinct orders a record by its values before its field names',
    edits: [
      {
        file: distinct,
        find: '      const named = byCodePoint(xs[i]!, ys[i]!)\n      if (named !== 0) return named\n      const c = compareCanonicalKey(Reflect.get(x, xs[i]!), Reflect.get(y, ys[i]!))\n      if (c !== 0) return c',
        replace:
          '      const c = compareCanonicalKey(Reflect.get(x, xs[i]!), Reflect.get(y, ys[i]!))\n      if (c !== 0) return c\n      const named = byCodePoint(xs[i]!, ys[i]!)\n      if (named !== 0) return named',
      },
    ],
    tests,
  },
  {
    name: 'a composite join key compares its null parts as equal',
    edits: [
      {
        file: joinState,
        find: 'return Result.succeed(hasNull ? null : tupleText(parts))',
        replace: 'return Result.succeed(tupleText(parts))',
      },
    ],
    tests,
  },
  {
    name: 'a composite join key reads only its first part',
    edits: [
      {
        file: joinState,
        find: '  if (fields.length === 1) return readJoinPart(row, fields[0]!, at)',
        replace: '  return readJoinPart(row, fields[0]!, at)',
      },
    ],
    tests,
  },
  {
    name: 'a composite join key compares its parts as text',
    edits: [
      {
        file: joinState,
        find: 'return Result.succeed(hasNull ? null : tupleText(parts))',
        replace: "return Result.succeed(hasNull ? null : parts.join('|'))",
      },
    ],
    tests,
  },
  {
    name: 'a null part decides before a refusing part',
    edits: [
      {
        file: joinState,
        find: '    if (part.success === null) hasNull = true',
        replace: '    if (part.success === null) return Result.succeed(null)',
      },
    ],
    tests,
  },
  {
    name: 'distinct drops a value while another row still holds it',
    edits: [
      {
        file: distinct,
        find: '    if (count > 1) {\n      counts = counts.set(text, count - 1)\n      return\n    }',
        replace: '    if (count > 1) {\n      counts = counts.set(text, count - 1)\n    }',
      },
    ],
    tests,
  },
  {
    name: 'distinct gives a change for a second row with the same value',
    edits: [
      {
        file: distinct,
        find: '    if (count > 0) return\n    const up = values.upsert(text, value, held as Out)',
        replace: '    const up = values.upsert(text, value, held as Out)',
      },
    ],
    tests,
  },
  {
    name: 'distinct gives a change for a row that keeps its value',
    edits: [
      {
        file: distinct,
        find: '      if (Result.isSuccess(res) && reverse.get(k) === res.success.text) return\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'distinct takes a nested record as a value',
    edits: [
      {
        file: '../src/logicalDomain.ts',
        find: 'return key === undefined ? illTyped(at, expected[part], raw) : key',
        replace: 'return key === undefined ? raw : key',
      },
    ],
    tests,
  },
  {
    name: 'distinct keeps text holding NUL as a value',
    edits: [
      {
        file: distinct,
        find: '  const unequal = Node.refusedForEquality(AT, raw)',
        replace: '  const unequal = undefined',
      },
    ],
    tests,
  },
  {
    name: 'distinct accepts an infinity',
    edits: [
      {
        file: '../src/logicalDomain.ts',
        find: "if (typeof raw === 'number' && !isFiniteNumber(raw))",
        replace: 'if (raw === Infinity || raw === -Infinity) return raw; if (Number.isNaN(raw))',
      },
    ],
    tests,
  },
]
