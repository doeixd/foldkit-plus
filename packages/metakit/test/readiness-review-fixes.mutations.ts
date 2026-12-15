const tests = ['packages/metakit/test/readiness-review-fixes.test.ts']

export default [
  {
    name: 'H1: lowerNode instead of lowerPredicate skips boolean domain check',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: "import { defaultRowPrefix, literal, lowerPredicate, type Sql } from '../sqlLowering.js'",
        replace:
          "import { defaultRowPrefix, literal, lowerNode, lowerPredicate, type Sql } from '../sqlLowering.js'",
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
        find: '          return paramCount > PARAMETER_LIMIT.postgres',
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
        find: '        !isLiteralPrefix(rowPrefix.segments, segs) &&\n        !isBoundInPartial(partialEnv, segs, Option.fromUndefinedOr(pathAsts.get(pathKey(segs)))),',
        replace: '        !isLiteralPrefix(rowPrefix.segments, segs) && true,',
      },
    ],
    tests,
  },
]
