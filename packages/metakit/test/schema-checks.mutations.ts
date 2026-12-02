/**
 * Kernel table of Effect Schema check representation IDs, broken in turn:
 * `pnpm mutate packages/metakit/test/schema-checks.mutations.ts`.
 */
const tests = ['packages/metakit/test/schema-checks.test.ts']

export default [
  {
    name: 'drops a registered Effect check from SCHEMA_CHECKS',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `  'effect/schema/isPattern': refused(PATTERN_REASON),\n`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'isBetween ignores exclusiveMinimum',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `const loOp = payload['exclusiveMinimum'] === true ? gtOp : gteOp`,
        replace: `const loOp = gteOp`,
      },
    ],
    tests,
  },
  {
    name: 'isBetween ignores exclusiveMaximum',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `const hiOp = payload['exclusiveMaximum'] === true ? ltOp : lteOp`,
        replace: `const hiOp = lteOp`,
      },
    ],
    tests,
  },
  {
    name: 'isGreaterThan uses inclusive gteOp',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `'effect/schema/isGreaterThan': numericBound(gtOp, 'exclusiveMinimum'),`,
        replace: `'effect/schema/isGreaterThan': numericBound(gteOp, 'exclusiveMinimum'),`,
      },
    ],
    tests,
  },
  {
    name: 'isMultipleOf admits non-integer divisor',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `if (typeof divisor !== 'number' || !Number.isSafeInteger(divisor) || divisor <= 0) {`,
        replace: `if (typeof divisor !== 'number' || divisor <= 0) {`,
      },
    ],
    tests,
  },
  {
    name: 'isMultipleOf admits non-positive divisor',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `if (typeof divisor !== 'number' || !Number.isSafeInteger(divisor) || divisor <= 0) {`,
        replace: `if (typeof divisor !== 'number' || !Number.isSafeInteger(divisor)) {`,
      },
    ],
    tests,
  },
  {
    name: 'isMultipleOf skips integer-subject check',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `if (members.length === 0 || !members.every(isIntAst)) {`,
        replace: `if (members.length === 0) {`,
      },
    ],
    tests,
  },
  {
    name: 'lengthCheck lowers string UTF-16 length as str.len instead of refusing',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `    if (members.length > 0 && members.every(SchemaAST.isString)) {`,
        replace: `    if (members.length > 0 && members.every(SchemaAST.isString)) {\n      return measureBound(id, call(lenOp, [subject]), payload, mode, key)\n    }\n    if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'textTest skips NUL guard',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `    if (Node.holdsNul([value])) {`,
        replace: `    if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'readCheck skips own-property guard on SCHEMA_CHECKS',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `  if (!Object.prototype.hasOwnProperty.call(SCHEMA_CHECKS, id)) {`,
        replace: `  if (!(id in SCHEMA_CHECKS)) {`,
      },
    ],
    tests,
  },
]
