/**
 * The reader review of `Sql.toWhere` and `Sql.toValue` (2026-12-14), killed by
 * `sql-where-review.test.ts`:
 *   `pnpm mutate packages/metakit/test/sql-where-review.mutations.ts`
 */
const test = 'packages/metakit/test/sql-where-review.test.ts'

export default [
  {
    // Either guard alone keeps the walk linear: a remembered answer, or one question for each operand.
    name: 'an integer term asks an operand twice and remembers no answer, so a nested sum doubles per level',
    edits: [
      {
        file: '../src/ops/integerTerm.ts',
        find: '  const known = integerTerms.get(node)',
        replace: '  const known = undefined as boolean | undefined',
      },
      {
        file: '../src/ops/integerTerm.ts',
        find: '(integerOps.has(op.id) && termsAndLiterals(args)),',
        replace:
          '(integerOps.has(op.id) && args.some(isIntegerTerm) && args.every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))),',
      },
    ],
    tests: [test],
  },
  {
    name: 'a symbol in env is specialized, so toWhere throws where the front keys it',
    edits: [
      {
        file: '../src/sqlParameters.ts',
        find: "    if (typeof from === 'symbol') return Option.none()",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-env.test.ts'],
  },
  {
    name: 'only a symbol itself is refused, not one a list or an object holds',
    edits: [
      {
        file: '../src/sqlParameters.ts',
        find: '    for (const [key, inner] of Object.entries(from)) {',
        replace: '    for (const [key, inner] of Object.entries({})) {',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-env.test.ts'],
  },
  {
    name: 'a statement binding more values than the dialect takes is lowered',
    edits: [
      { file: '../src/sqlText.ts', find: 'if (params.length > limit) {', replace: 'if (false) {' },
    ],
    tests: ['packages/metakit/test/sql-where-review-parameters.test.ts'],
  },
  {
    name: 'the dialect bound is read as the other dialect',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: 'const limit = PARAMETER_LIMIT[options.dialect]',
        replace: "const limit = PARAMETER_LIMIT['postgres']",
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-parameters.test.ts'],
  },
  {
    name: 'a statement binds text with its lone surrogates',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: ': textAsRead(given)',
        replace: ': given',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-text.test.ts'],
  },
  {
    name: 'a statement binds a list with the lone surrogates of its texts',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: 'given.map(textAsRead)',
        replace: 'given',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-text.test.ts'],
  },
  {
    name: "a rope's long list of parts is spread into push, which overflows the stack at 65,535 candidates",
    edits: [
      {
        file: '../src/sqlRope.ts',
        find: '      for (let index = part.#parts.length - 1; index >= 0; index--)\n        pending.push(part.#parts[index]!)',
        replace: '      pending.push(...part.#parts.toReversed())',
      },
    ],
    tests: ['packages/metakit/test/sql-where-review-parameters.test.ts'],
  },
]
