const tests = ['packages/metakit-drizzle/test/sql-to-check-exact.test.ts']

export default [
  {
    name: 'Sql.toCheck stores the weaker CHECK, dropping omitted',
    edits: [
      {
        file: '../../metakit/src/sql.ts',
        find: '  Result.flatMap(toCheckPartial(schema, options), exactCheck)',
        replace: '  Result.map(toCheckPartial(schema, options), ({ sql }) => sql)',
      },
    ],
    tests,
  },
  {
    name: 'Drizzle.toCheck stores the weaker CHECK, dropping omitted',
    edits: [
      {
        file: '../../metakit/src/sqlWriter.ts',
        find: 'Result.flatMap(toCheckPartial(schema, table, options), exactCheck)',
        replace: 'Result.map(toCheckPartial(schema, table, options), ({ sql }) => sql)',
      },
    ],
    tests,
  },
  {
    name: 'the refusal names only the first omitted check',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '          parts: [first, ...rest],',
        replace: '          parts: [first],',
      },
    ],
    tests,
  },
  {
    name: 'a kind check is left out rather than written',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '    else kinds.push(...kind.value.success)',
        replace: '    else unread.push(check)',
      },
    ],
    tests,
  },
  {
    name: 'a kind check is dropped silently',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '  rules.push(...kinds)\n',
        replace: '\n',
      },
    ],
    tests,
  },
  {
    name: 'isInt admits a fraction',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: '  q`(${value} = ROUND(${value}) AND ${value} BETWEEN -${SAFE} AND ${SAFE})`',
        replace: '  q`(${value} BETWEEN -${SAFE} AND ${SAFE})`',
      },
    ],
    tests,
  },
  {
    name: 'isInt admits an integer past the safe range',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: '  q`(${value} = ROUND(${value}) AND ${value} BETWEEN -${SAFE} AND ${SAFE})`',
        replace: '  q`(${value} = ROUND(${value}))`',
      },
    ],
    tests,
  },
  {
    name: 'isFinite admits an infinity',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: 'Option.some(q`(${value} BETWEEN -${LARGEST} AND ${LARGEST})`)',
        replace: 'Option.some(q`(${value} >= -${LARGEST})`)',
      },
    ],
    tests,
  },
  {
    name: 'Text.schema states no NUL check on SQLite',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: "return dialect === 'sqlite' ? Option.some(q`instr(${value}, char(0)) = 0`) : Option.none()",
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a kind check refuses a null column',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: '        onSome: rule => [q`(${value} IS NULL OR ${rule})`],',
        replace: '        onSome: rule => [rule],',
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'a literal holding a lone surrogate is written as U+FFFD',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: "values.find(value => typeof value === 'string' && holdsLoneSurrogate(value))",
        replace: 'values.find(() => false)',
      },
    ],
    tests,
  },
  {
    name: 'a literal column is not checked',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: '    rules.push(lowered.success)\n  }\n  rules.push(...kinds)',
        replace: '  }\n  rules.push(...kinds)',
      },
    ],
    tests,
  },
  {
    name: 'a nullable literal column refuses null',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: 'Node.Lit({ value: mayBeNull ? [...values, null] : values }),',
        replace: 'Node.Lit({ value: values }),',
      },
    ],
    tests,
  },
  {
    name: 'a Postgres upper bound refuses NaN',
    edits: [
      {
        file: '../../metakit/src/sqlCheckExact.ts',
        find: "q`((${loweredSubject.success} = 'NaN'::float8) OR (${loweredSubject.success} ${op} ${loweredBound.success}))`",
        replace: 'q`(${loweredSubject.success} ${op} ${loweredBound.success})`',
      },
    ],
    tests,
  },
  {
    name: 'num.div calls a rounding mode it does not know "not a literal"',
    edits: [
      {
        file: '../../metakit/src/sqlIntegerDivision.ts',
        find: '      `num.div: ${JSON.stringify(modeNode.value)} is not a rounding mode`,',
        replace: "      'num.div: rounding mode is not a literal',",
      },
    ],
    tests,
  },
]
