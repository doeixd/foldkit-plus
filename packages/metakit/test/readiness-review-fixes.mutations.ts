const tests = ['packages/metakit/test/readiness-review-fixes.test.ts']

export default [
  {
    name: 'H1: lowerNode instead of lowerPredicate skips boolean domain check',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: "import { defaultRowPrefix, lowerPredicate, type Sql } from '../sqlLowering.js'",
        replace:
          "import { defaultRowPrefix, lowerNode, lowerPredicate, type Sql } from '../sqlLowering.js'",
      },
      {
        file: '../src/graph/readiness.ts',
        find: "          lowerPredicate(residual.node, { dialect: 'postgres', rowPrefix }, 'toWhere'),",
        replace: "          lowerNode(residual.node, { dialect: 'postgres', rowPrefix }),",
      },
    ],
    tests,
  },
  {
    name: 'H2: wildcard * matches rowPrefix',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '    if (prefix[i] !== target[i]) return false',
        replace:
          "    if (prefix[i] !== target[i] && prefix[i] !== '*' && target[i] !== '*') return false",
      },
    ],
    tests,
  },
  {
    name: 'H3: skip column name collision check',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '        Column: ({ segments }) => column(segments),',
        replace: '        Column: () => Result.succeed(undefined),',
      },
    ],
    tests,
  },
  {
    name: 'H3: skip nested related rows check',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '          if (of.length > 0) {',
        replace: '          if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H3: skip Postgres 65,535 parameter limit check',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '          return paramCount > POSTGRES_PARAMETER_LIMIT',
        replace: '          return false',
      },
    ],
    tests,
  },
  {
    name: 'H4: treat provided Opaque reads in branch as missing',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '      segs => !isLiteralPrefix(rowPrefix.segments, segs) && !isBoundInPartial(partialEnv, segs),',
        replace: '      segs => !isLiteralPrefix(rowPrefix.segments, segs) && true,',
      },
    ],
    tests,
  },
]
