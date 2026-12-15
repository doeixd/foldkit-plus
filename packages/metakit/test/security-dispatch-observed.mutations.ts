const tests = ['packages/metakit/test/security-dispatch-observed.test.ts']
const step = '../src/loweredStep.ts'
const observe = '../src/transitionObserve.ts'
const schema = '../src/transitionObserveSchema.ts'

export default [
  {
    name: 'Medium 1.1: dispatched coerces missing/null/boolean _tag back to string',
    edits: [
      {
        file: step,
        find: "  if (typeof held !== 'string' && typeof held !== 'number') return no(unknownTag(''))\n  const tag = typeof held === 'string' ? held : asText(held)",
        replace:
          "  const tag = held === null || (typeof held !== 'object' && typeof held !== 'function' && typeof held !== 'symbol') ? asText(held) : ''",
      },
    ],
    tests,
  },
  {
    name: 'Medium 1.2a: applyObserved skips options.schema validation',
    edits: [
      {
        file: observe,
        find: '  if (options?.schema !== undefined) {',
        replace: '  if (false && options?.schema !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'Medium 1.2b: reviveAgainst blindly revives { _id: Option } without schema or prior Option',
    edits: [
      {
        file: schema,
        find: '    ancestors.delete(value)\n    return decodeWireValue(value, false, depth, ancestors)',
        replace:
          '    ancestors.delete(value)\n    return decodeWireValue(value, true, depth, ancestors)',
      },
    ],
    tests,
  },
  {
    name: 'Medium 1.2c: guardTraversal drops max depth check',
    edits: [
      {
        file: schema,
        find: "  if (depth > MAX_OBSERVED_DEPTH) {\n    throw new Error('[metakit] applyObserved: value exceeds maximum traversal depth')\n  }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Medium 1.2c: guardTraversal drops cycle check',
    edits: [
      {
        file: schema,
        find: "  if (ancestors.has(value)) {\n    throw new Error('[metakit] applyObserved: cyclic value is not supported')\n  }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Medium 1.2c: decodeWireValue forgets to remove ancestor on exit (falsely rejects shared DAG)',
    edits: [
      {
        file: schema,
        find: '  } finally {\n    ancestors.delete(value)\n  }\n}\n\n/** Decode lossless wire sentinels',
        replace: '  } finally {\n  }\n}\n\n/** Decode lossless wire sentinels',
      },
    ],
    tests,
  },
]
