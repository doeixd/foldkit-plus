/**
 * Mutations proving the tests of metakit's consumers (`machine`, `inspect`,
 * `sql`, `drizzle`, `prove`, `graph`) catch what an independent review found
 * unguarded:
 *   `pnpm mutate packages/metakit/test/consumers-review.mutations.ts`
 */
// A machine reads its message through the reader the compiled machine shares.
const machine = '../src/loweredStep.ts'
const render = '../src/sqlRender.ts'
const statements = '../src/sqlStatements.ts'
const inspect = '../src/inspect.ts'
const sql = '../src/sqlText.ts'
const drizzle = '../../metakit-drizzle/src/index.ts'
const lowering = '../src/sqlLowering.ts'
const proveShape = '../src/prove/shape.ts'
const proveSolve = '../src/prove/solve.ts'
const proveTransition = '../src/prove/fits.ts'
const proveWitness = '../src/prove/witness.ts'
const policy = '../src/policyRun.ts'
const proveTests = ['packages/metakit/test/prove-review.test.ts']
const graph = '../src/graph.ts'
const readiness = '../src/graph/readiness.ts'
const graphTests = ['packages/metakit/test/graph.test.ts']
const parityTests = ['packages/metakit-drizzle/test/sql-parity.test.ts']
const integrationTests = ['packages/metakit-drizzle/test/integrations.test.ts']
const loweringTests = ['packages/metakit-drizzle/test/sql-lowering.test.ts']

const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
  survives?: string,
) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
  ...(survives === undefined ? {} : { survives }),
})

export default [
  mutation(
    'a tag naming a member of Object.prototype is taken for a transition',
    machine,
    '!hasOwn(table, tag)',
    '(table as Readonly<Record<string, unknown>>)[tag] === undefined',
    integrationTests,
  ),
  mutation(
    'a nullable enum lists no null',
    inspect,
    '      if (current.types.some(SchemaAST.isNull)) nullable = true',
    '      if (false) nullable = true',
    integrationTests,
  ),
  mutation(
    'the literals under NullOr are not read as an enum',
    inspect,
    '      if (present.length === 1) {',
    '      if (present.length === 1 && !SchemaAST.isUnion(present[0]!)) {',
    integrationTests,
  ),
  mutation(
    'the solver takes a nullable or optional path for one that is never null',
    proveShape,
    'const flags = mayBeAbsent ? [...above, flag] : above',
    'const flags = above',
    proveTests,
  ),
  mutation(
    'the solver reads a field under a nullable parent as always there',
    proveShape,
    "    info('struct', {\n      nan: astMayHoldNaN(inner),\n      text: { minLength: 0, maxLength: Infinity, nulFree: astNulFree(inner), modelled: true },\n    })\n    for (const property of inner.propertySignatures) {\n      if (typeof property.name === 'string') {\n        readShape(\n          property.type,\n          [...segments, property.name],\n          flags,",
    "    info('struct', {\n      nan: astMayHoldNaN(inner),\n      text: { minLength: 0, maxLength: Infinity, nulFree: astNulFree(inner), modelled: true },\n    })\n    for (const property of inner.propertySignatures) {\n      if (typeof property.name === 'string') {\n        readShape(\n          property.type,\n          [...segments, property.name],\n          above,",
    proveTests,
  ),
  mutation(
    'the solver takes the last case of a match for every value no case names',
    '../src/prove/lowerNode.ts',
    'refused: z3.Not(target.isNull),',
    'refused: never,',
    proveTests,
  ),
  mutation(
    'the solver compares text with a number',
    '../src/prove/lowerTerms.ts',
    "if (a.kind !== 'null' && b.kind !== 'null' && sorted(a.kind) !== sorted(b.kind)) {",
    'if (false) {',
    proveTests,
  ),
  mutation(
    'an assignment that does not replay is a counterexample',
    '../src/prove/refute.ts',
    'valid(slices, env) &&\n            given.every(rule => holdsOf(rule, env)) &&\n            reproduces(env) &&\n            assumedNodes.every(rule => holdsOf(rule, env))',
    'true',
    proveTests,
  ),
  mutation(
    'a write to a parent leaves the fields a rule reads beneath it as they were',
    '../src/abstract/afterWrites.ts',
    'if (Path.isPrefix(target, read)) {',
    'if (target.length === read.length && Path.isPrefix(target, read)) {',
    proveTests,
  ),
  mutation(
    'a written value is not held to a bound declared inside NullOr',
    proveTransition,
    'if (whereNull === true) return fits.map(fit => call(orOp, isNull, fit))',
    'if (whereNull === true) return []',
    proveTests,
  ),
  mutation(
    'an integer bound that is a fraction is handed to the solver as an integer',
    '../src/prove/lowerContext.ts',
    'guard(made.ge(val(Math.floor(info.exclusiveMin.value) + 1)))',
    'guard(made.gt(z3.Int.val(info.exclusiveMin.value)))',
    proveTests,
  ),
  mutation(
    'an integer result past the safe range is a value',
    '../src/prove/lowerTerms.ts',
    "return strict('num', [a!, b!], result, z3.Or(unsafe(x), unsafe(y), unsafe(result)))",
    "return strict('num', [a!, b!], result)",
    ['packages/metakit/test/prove.test.ts'],
  ),
  mutation(
    'the solver runs past its time',
    proveSolve,
    "solver.set('timeout', z3Timeout(remainingBudget(effectiveTimeout, startedAt, now())))",
    "solver.set('timeout', 600_000)",
    proveTests,
    'the proof also has a wall-clock bound that answers when Z3 does not, and the test accepts either reason on purpose (a loaded runner makes Z3 overrun); a test holding Z3 to answer first would fail without the mutation',
  ),
  mutation(
    'a timeout is reported as a nonlinear goal',
    proveSolve,
    'return /timeout|canceled/.test(why)',
    'return false',
    proveTests,
  ),
  mutation(
    'a failed load of the solver is kept',
    '../src/prove/z3Instance.ts',
    '    () => {\n      loadedZ3 = { ...loadedZ3, current: Option.none() }\n    },',
    '    () => undefined,',
    ['packages/metakit/test/prove-unavailable.test.ts'],
  ),
  mutation(
    'a refuted transition reports no rule it breaks',
    proveWitness,
    "violated: broken.length > 0 ? broken : ['a check of the state Schema that is no rule'],",
    'violated: [],',
    proveTests,
  ),
  mutation(
    'a rule allows where it is null',
    policy,
    "      value === true\n        ? { _tag: 'Allowed' }",
    "      value !== false\n        ? { _tag: 'Allowed' }",
    ['packages/metakit/test/policy.test.ts'],
  ),
  mutation(
    'a query is ready although SQL cannot lower it',
    readiness,
    'onFailure: error => ({',
    'onFailure: (error): QueryReadiness<Env, A> => ({ ready: true, residual }) ?? ({',
    graphTests,
  ),
  mutation(
    'an empty row prefix reads every path as a missing parameter',
    readiness,
    '!isLiteralPrefix(rowPrefix.segments, segs)',
    '(rowPrefix.segments.length === 0 || !isLiteralPrefix(rowPrefix.segments, segs))',
    graphTests,
  ),
  mutation(
    'SQL takes the second branch of a choice whose condition is null',
    lowering,
    'q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, then, t)} WHEN NOT ${c} THEN ${typedArm(ctx.dialect, otherwise, e)} END)`',
    'q`(CASE WHEN ${c} THEN ${typedArm(ctx.dialect, then, t)} ELSE ${typedArm(ctx.dialect, otherwise, e)} END)`',
    parityTests,
  ),
  mutation(
    'SQL leaves a null needle unknown among candidates that are not null',
    '../src/sqlOperators.ts',
    ': q`((${target} IS NOT NULL) AND ${among})`',
    ': among',
    parityTests,
  ),
  mutation(
    'SQL counts a null array as empty',
    '../src/sqlOperators.ts',
    'a => q`(${arrayLength(ctx.dialect, a)} = 0)`',
    'a => q`(COALESCE(${arrayLength(ctx.dialect, a)}, 0) = 0)`',
    parityTests,
  ),
  mutation(
    'SQL equality is unknown of a null',
    '../src/sqlOperators.ts',
    "textEqual(byDialect('IS NOT DISTINCT FROM', 'IS'))(checked, proof, inner),",
    "textEqual(() => '=')(checked, proof, inner),",
    parityTests,
  ),
  mutation(
    'SQLite takes a prefix by the length of the text, not of the prefix',
    '../src/sqlOperators.ts',
    ': q`(substr(${s}, 1, length(${prefix}))${sqliteCollation(ctx.dialect)} = ${prefix})`',
    ': q`(substr(${s}, 1, length(${s}))${sqliteCollation(ctx.dialect)} = ${prefix})`',
    parityTests,
  ),
  mutation(
    'a quote in an identifier is not doubled',
    sql,
    `name.replaceAll('"', '""')`,
    'name',
    loweringTests,
  ),
  mutation(
    'a quote in an inlined text literal is not doubled',
    render,
    `value.replaceAll("'", "''")`,
    'value',
    loweringTests,
  ),
  mutation(
    'a non-finite number is lowered',
    '../src/sqlPieces.ts',
    'if (!Number.isFinite(value))',
    'if (false)',
    loweringTests,
  ),
  mutation(
    'a NUL in text is lowered',
    '../src/sqlPieces.ts',
    'hasNul(value)',
    'false',
    loweringTests,
  ),
  mutation(
    'an empty candidate list is written IN ()',
    '../src/sqlOperators.ts',
    'if (candidates.length === 0) return',
    'if (false) return',
    loweringTests,
  ),
  mutation(
    'a list of only null is written IN ()',
    '../src/sqlOperators.ts',
    'if (items.length === 0) return guarded(q`(${target} IS NULL)`)',
    'if (false) return guarded(q`(${target} IS NULL)`)',
    loweringTests,
  ),
  mutation(
    'SQLite is handed a boolean to bind',
    render,
    "if (typeof value === 'boolean') return value ? 1 : 0",
    "if (typeof value === 'boolean') return value",
    loweringTests,
  ),
  mutation(
    'two paths share one column name',
    render,
    'if (prior !== undefined && prior !== path) {',
    'if (false) {',
    loweringTests,
  ),
  mutation(
    'a fraction meets an integer term',
    '../src/sqlPieces.ts',
    'return mixed(left, right) || mixed(right, left)',
    'return false',
    loweringTests,
  ),
  mutation(
    'a fraction is a candidate for an integer term',
    '../src/sqlOperators.ts',
    'if (isIntegerTerm(args[0]!) && present.some(isFraction)) return',
    'if (false) return',
    loweringTests,
  ),
  mutation(
    'an UPDATE is built from an input the input Schema refuses',
    statements,
    "      case 'Input': {\n        const admitted = admission(transition, stage, admittedInput)\n        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)\n        // cast: the copy the input's whole check made, of the input's type\n        admittedInput = admitted.success as Input\n        break\n      }",
    "      case 'Input': {\n        break\n      }",
    loweringTests,
  ),
  mutation(
    'a CHECK passes a rule that is unknown of a null',
    statements,
    'sqlIsTrue(dialect, all)',
    'q`(${all})`',
    loweringTests,
  ),
  mutation(
    'Drizzle reads a column the table lacks',
    drizzle,
    'Object.hasOwn(columns, key)',
    'true',
    loweringTests,
  ),
  mutation(
    'Drizzle binds a literal of a CHECK as a parameter',
    '../src/sqlWriter.ts',
    '{ dialect, table, inline: true }',
    '{ dialect, table, inline: false }',
    loweringTests,
  ),
]
