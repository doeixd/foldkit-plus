/**
 * Mutations of the fixes for the Phase 1 review gate, each in the direction of
 * the finding it fixes:
 *   `pnpm mutate packages/metakit/test/phase1-gate.mutations.ts`
 */
const arr = '../src/ops/arr.ts'
const arrOps = '../src/ops/arrOps.ts'

const gateTests = ['packages/metakit/test/phase1-gate.test.ts']
const sweep = ['packages/metakit/test/phase1-pairs.test.ts']
const includes = ['packages/metakit/test/phase1-includes.test.ts']
const literals = ['packages/metakit/test/phase1-commuting.test.ts']

const mutation = (
  tests: ReadonlyArray<string>,
  name: string,
  file: string,
  find: string,
  replace: string,
) => ({ name, edits: [{ file, find, replace }], tests })

const commuting = [
  mutation(
    literals,
    'different literals are compared as raw values',
    '../src/transitionWrites.ts',
    'return Option.exists(literals(wa, wb), ([x, y]) => differ(x, y))',
    'return Option.exists(literals(wa, wb), ([x, y]) => !Object.is(x, y))',
  ),
  {
    name: 'different texts are compared by UTF-16 unit',
    // A lone surrogate reaches the comparison only if construction also skips normalization.
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "if (typeof value === 'string') return wellFormed(value)",
        replace: "if (typeof value === 'string') return value",
      },
      {
        file: '../src/transitionWrites.ts',
        find: 'Node.textIdentity(x) !== Node.textIdentity(y)',
        replace: 'x !== y',
      },
    ],
    tests: literals,
  },
  mutation(
    literals,
    'literals of different kinds differ',
    '../src/transitionWrites.ts',
    'typeof x === typeof y &&\n',
    '\n',
  ),
  mutation(
    literals,
    'two includes or two excludes commute whatever their kinds',
    '../src/transitionWrites.ts',
    'return Option.isSome(kx) && Option.isSome(ky) && kx.value === ky.value',
    'return true',
  ),
  mutation(
    gateTests,
    'a removal by key is steady whatever its key may hold',
    '../src/transitionWrites.ts',
    'removeWhere: ({ test }) => Facts.cannotRefuse(test),',
    'removeWhere: () => true,',
  ),
  mutation(
    sweep,
    'a patch beside a removal need not be steady',
    '../src/transitionWrites.ts',
    'return steady(changed) && !touches(',
    'return !touches(',
  ),
  mutation(
    includes,
    'an include stores the text as it was given',
    arrOps,
    '[...seen.slice(0, at), value, ...seen.slice(at)]',
    '[...seen.slice(0, at), raw, ...seen.slice(at)]',
  ),
  mutation(includes, 'a set holds -0 as given', arrOps, '    ? value + 0\n', '    ? value\n'),
]

const nullStrict = 'packages/metakit/test/null-strict.test.ts'
const propertyTests = ['packages/metakit/test/properties.test.ts']

const unsafeOperands = [
  mutation(
    [...gateTests, 'packages/entity/test/phase1Gate.test.ts'],
    'arithmetic takes an operand past the safe range',
    '../src/ops/arith.ts',
    'if (unsafe !== undefined) {',
    'if (false) {',
  ),
  mutation(
    [...gateTests, nullStrict],
    'an identity returns a number that may be past the safe range',
    '../src/ops/laws.ts',
    "(op.returns !== 'number' || view.safe(operand))",
    'true',
  ),
  mutation(
    [...gateTests, nullStrict],
    'partial evaluation takes every read as a safe number',
    '../src/ops/nodeView.ts',
    'safe: isSafeRead,',
    'safe: () => true,',
  ),
  mutation(
    gateTests,
    'the judge takes every read as a safe number',
    '../src/ops/leftover.ts',
    '? judged.path !== undefined && isSafeRead(judged.path)',
    '? true',
  ),
  mutation(
    [...gateTests, nullStrict],
    'a finite number read is a safe number',
    '../src/ops/kind.ts',
    'membersDroppingChecks(ast).every(isInteger)',
    'membersDroppingChecks(ast).every(SchemaAST.isNumber)',
  ),
  mutation(
    ['packages/metakit/test/rows.test.ts'],
    'a count may be past the safe range',
    '../src/abstract/opsRows.ts',
    '  range: Interval.between(0, Number.MAX_SAFE_INTEGER),\n  forward: () => Interval.between(0, Number.MAX_SAFE_INTEGER),',
    '  range: Interval.between(0, Infinity),\n  forward: () => Interval.between(0, Infinity),',
  ),
  mutation(
    gateTests,
    'the checker reads only the result’s range',
    '../src/abstract/state.ts',
    '[node, ...node.args].every(',
    '[node].every(',
  ),
  mutation(
    ['packages/metakit/test/phase1-range.test.ts'],
    'the prover reads only the result’s range',
    '../src/prove/lowerTerms.ts',
    'z3.Or(unsafe(x), unsafe(y), unsafe(result))',
    'unsafe(result)',
  ),
  mutation(
    propertyTests,
    'an identity is checked over numbers past the safe range',
    '../src/propertyChecks.ts',
    "x => op.returns !== 'number' || typeof x !== 'number' || isSafeNumber(x),",
    'x => x !== undefined,',
  ),
]

const refusalTests = ['packages/metakit-drizzle/test/sql-number-past-range.test.ts']

const principals = [
  mutation(
    refusalTests,
    'SQL binds a number past the safe range',
    '../src/sqlPieces.ts',
    'if (Math.abs(value) > Number.MAX_SAFE_INTEGER) {',
    'if (false) {',
  ),
]

const entityTests = [
  'packages/entity/test/phase1Gate.test.ts',
  'packages/entity/test/writeTransition.differential.test.ts',
]

const writes = [
  mutation(
    entityTests,
    'the transition writes an optional key as it is stored, not as Write.bind decides',
    '../../entity/src/writeTransition.ts',
    '? decodeKey(input[key]) : undefined',
    '? input[key] : undefined',
  ),
  mutation(
    entityTests,
    'Write.bind writes an Option holding nothing',
    '../../entity/src/write.ts',
    'Nothing: () => Option.none<unknown>(),',
    'Nothing: () => Option.some<unknown>(null),',
  ),
]

const inParts = 'support/inParts.ts'

const parts = [
  mutation(
    sweep,
    'what a part found is not kept',
    inParts,
    'done.set(part, { swept, found })',
    'if (part > 1) done.set(part, { swept, found })',
  ),
  mutation(sweep, 'a part leaves out its last case', inParts, 'endOf(part))', 'endOf(part) - 1)'),
  mutation(
    sweep,
    'a part counts the cases it did not sweep',
    inParts,
    'await sweep(swept)',
    'await sweep([])',
  ),
]

export default [...commuting, ...parts, ...unsafeOperands, ...principals, ...writes]
