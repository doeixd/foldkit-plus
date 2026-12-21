/**
 * Mutations of the evaluator, the laws, the abstract checker, transitions and
 * conformance, each in the direction of a wrong answer:
 *   `pnpm mutate packages/metakit/test/core-review.mutations.ts`
 */
const expr = '../src/exprRead.ts'
const exprRules = '../src/exprRules.ts'
const exprMatch = '../src/exprMatch.ts'
const transition = '../src/transitionMake.ts'
const evaluate = '../src/ops/eval.ts'
const laws = '../src/ops/laws.ts'
const partial = '../src/ops/partial.ts'
const judge = '../src/ops/judge.ts'
const bool = '../src/ops/bool.ts'
const num = '../src/ops/arith.ts'
const ord = '../src/ops/ord.ts'

const step = '../src/abstract/stepCheck.ts'
const afterWrites = '../src/abstract/afterWrites.ts'
const entail = '../src/abstract/entail.ts'
const fields = '../src/abstract/fields.ts'
const fits = '../src/abstract/fits.ts'
const fitsTypes = '../src/abstract/fitsTypes.ts'
const abstractOps = '../src/abstract/ops.ts'
const abstractState = '../src/abstract/state.ts'
const interval = '../src/abstract/interval.ts'
const zone = '../src/abstract/zone.ts'

const nullStrict = ['packages/metakit/test/null-strict.test.ts']
const soundness = ['packages/metakit/test/abstract-soundness.test.ts']
const conformance = ['packages/metakit/test/conformance.test.ts']

const mutation = (
  tests: ReadonlyArray<string>,
  name: string,
  file: string,
  find: string,
  replace: string,
) => ({ name, edits: [{ file, find, replace }], tests })

const checker = [
  mutation(
    soundness,
    'a strict rule over reals tightens by one',
    entail,
    'const delta = strict ? (bothInt ? -1 : 0) : 0',
    'const delta = strict ? -1 : 0',
  ),
  mutation(
    soundness,
    'a strict goal is proved from a bound that is not strict',
    entail,
    'const slack = strict && bothInt ? 1 : 0',
    'const slack = 0',
  ),
  mutation(
    soundness,
    'an exclusive minimum on a real is tightened as if it were an integer',
    fields,
    'open ? (integer ? Math.floor(value) + 1 : Interval.nextUp(value)) : value,',
    'open ? Math.floor(value) + 1 : value,',
  ),
  mutation(
    soundness,
    'membership bounds a number by its smallest candidate',
    abstractOps,
    'numbers.length === values.length) {\n        state.zone.constrainLower(id.value, Math.min(...numbers))\n        state.zone.constrainUpper(id.value, Math.max(...numbers))',
    'numbers.length === values.length) {\n        state.zone.constrainLower(id.value, Math.min(...numbers))\n        state.zone.constrainUpper(id.value, Math.min(...numbers))',
  ),
  mutation(
    soundness,
    'a sum is bounded by the lower end of what is added',
    entail,
    'if (Number.isFinite(riv.hi)) tighten(id, lv.value, riv.hi)',
    'if (Number.isFinite(riv.lo)) tighten(id, lv.value, riv.lo)',
  ),
  mutation(
    nullStrict,
    'subtraction declares zero a left identity',
    '../src/ops/arith.ts',
    "properties: { identity: { value: 0, side: 'right' }, monotone: ['up', 'down'] },",
    "properties: { identity: { value: 0, side: 'both' }, monotone: ['up', 'down'] },",
  ),
  mutation(
    soundness,
    'a conditional is decided from the branch taken',
    entail,
    '...(skipped.propagate() ? [skipped.entails(branch.otherwise, 0)] : []),',
    '',
  ),
  mutation(
    soundness,
    'a conditional over a condition that may be null is decided',
    entail,
    'if (!this.hasValue(branch.cond)) return this.unvalued(branch.cond)',
    '',
  ),
  mutation(
    soundness,
    'a rule is read off the struct a write replaced',
    afterWrites,
    'if (Path.isPrefix(target, read)) {',
    'if (target.length === read.length && Path.isPrefix(target, read)) {',
  ),
  mutation(
    soundness,
    'a struct write is not held to its fields',
    step,
    'verdict = kleeneAnd(verdict, state.fits(part, info))',
    "verdict = kleeneAnd(verdict, proved('zone'))",
  ),
  mutation(
    soundness,
    'a write to an integer field need not be an integer',
    fitsTypes,
    'if (!numeric || (info.isInt && !state.isIntNode(value))) {',
    'if (!numeric) {',
  ),
  mutation(
    soundness,
    'a write to a field that takes no null may be null',
    fits,
    'if (!acceptsNull && !this.hasValue(value)) {',
    'if (false) {',
  ),
  mutation(
    soundness,
    'an optional key is taken to be present',
    fields,
    'const nullable = under || absence.mayBeAbsent || optional',
    'const nullable = under || absence.forms.null || absence.forms.undefined || absence.forms.none',
  ),
  mutation(
    soundness,
    'a field under a nullable struct is taken to be present',
    fields,
    'collectFields(property.type, [...prefix, property.name], fields, nullable, optional)',
    'collectFields(property.type, [...prefix, property.name], fields, false, optional)',
  ),
  mutation(
    soundness,
    'a rule on an absent field is a fact about it',
    exprRules,
    'const isOptionalKey = SchemaAST.isOptional(prop.type)',
    'const isOptionalKey = false',
  ),
  mutation(
    soundness,
    'arithmetic is never refused',
    abstractState,
    '[node, ...node.args].every(term => Interval.within(this.evalInterval(term), SAFE))',
    'true',
  ),
  mutation(
    soundness,
    'a sum of doubles relates exactly to its operands',
    abstractState,
    'this.relations.push({ id, relation, exact: isInt, left: args[0]!, right: args[1]! })',
    'this.relations.push({ id, relation, exact: true, left: args[0]!, right: args[1]! })',
  ),
  mutation(
    soundness,
    'a comparison over an operand that may be null is decided',
    entail,
    'if (open !== undefined) return this.unvalued(open)',
    '',
  ),
  mutation(
    soundness,
    'two numbers that may be null are equal by their intervals',
    '../src/abstract/opsDecide.ts',
    "  if (!state.hasValue(a) || !state.hasValue(b)) {\n    return undecided('refused', 'an operand may be null', 'eq.is')\n  }\n",
    '',
  ),
  mutation(
    soundness,
    'a disjunction is proved by cases on a disjunct that may be null',
    abstractOps,
    'if (!Verdict.isUnknown(direct) || !state.hasValue(a) || !state.notRefused(b)) return direct',
    'if (!Verdict.isUnknown(direct) || !state.notRefused(b)) return direct',
  ),
  mutation(
    soundness,
    'a search for the empty string holds of a text that may be null',
    entail,
    'const open = call.args.find(arg => !this.hasValue(arg))',
    'const open = call.args.find(arg => !this.hasValue(arg) && !Node.$is("Path")(arg))',
  ),
  mutation(
    soundness,
    'an interval bound of a sum rounds to nearest',
    interval,
    'return norm(error * toward > 0 ? sum + toward * ulp(sum) : sum)',
    'return norm(sum)',
  ),
  mutation(
    conformance,
    'a zone bound of a sum rounds to nearest',
    zone,
    'return error > 0 ? sum + Math.abs(sum) * Number.EPSILON : sum',
    'return sum',
  ),
  mutation(
    conformance,
    'a path that is not null is taken to hold no NaN',
    '../src/abstract/opsDecide.ts',
    "  if (literal === null) {\n    if (!Node.$is('Path')(term) && !Node.$is('Lit')(term)) state.drop('unsupported', 'eq.is')\n    state.markNotNull(term)",
    "  if (literal === null) {\n    if (!Node.$is('Path')(term) && !Node.$is('Lit')(term)) state.drop('unsupported', 'eq.is')\n    state.markValued(term)",
  ),
]

const path = '../src/path.ts'
const edges = ['packages/metakit/test/transition-path.test.ts']

const transitions = [
  mutation(
    edges,
    'a write under the target of another is taken',
    '../src/transitionAssemble.ts',
    'if (inner !== undefined) {',
    'if (false) {',
  ),
  mutation(
    edges,
    'an input outside its Schema is run',
    '../src/transitionStep.ts',
    '          Why.Input(),\n        )\n        if (Result.isFailure(admitted))',
    '          Why.Input(),\n        )\n        if (Result.isFailure(admitted) && false)',
  ),
  mutation(
    edges,
    'a lifted transition writes into a child that is not there',
    '../src/transitionLift.ts',
    `args: [
                Node.Path({
                  segments: ['state', ...path.segments],
                  ast: path.ast,
                  // \`state\` carries no Schema; the place's positions keep their forms.
                  ...(path.node.forms === undefined
                    ? {}
                    : { forms: Node.formsInserted(path.node, 0, 1) }),
                }),
              ],`,
    'args: [Node.Lit({ value: 1 })],',
  ),
  mutation(
    edges,
    'a lifted opaque term runs over a child that is not there',
    '../src/transitionLift.ts',
    '              if (projectState && (state === null || state === undefined)) return null\n',
    '',
  ),
  mutation(
    edges,
    'the reads of the state keep their root',
    '../src/footprint.ts',
    "return place[0] === 'state' ? [place.slice(1)] : []",
    "return place[0] === 'state' ? [place] : []",
  ),
  mutation(
    edges,
    'a write into an array makes it an object',
    '../src/pathStore.ts',
    'if (isArray(current) && isIndex(key) && +key <= current.length) {',
    'if (false) {',
  ),
  mutation(
    edges,
    'a match takes a key that is not a case',
    exprMatch,
    'if (extra.length > 0) return',
    'if (false) return',
  ),
  mutation(
    edges,
    'a match leaves a value without a case',
    exprMatch,
    'if (missing.length > 0) return',
    'if (false) return',
  ),
]

export default [
  ...checker,
  ...transitions,
  mutation(
    nullStrict,
    'a strict operator computes over a null operand',
    '../src/nodeOps.ts',
    'for (let index = 0; index < values.length; index++) if (values[index] === null) return null',
    'for (let index = 0; index < values.length; index++) if (values[index] === null && false) return null',
  ),
  mutation(
    nullStrict,
    'null hides the false of a conjunction',
    bool,
    'if (args.includes(decided)) return decided',
    'if (args.includes(decided) && !args.includes(null)) return decided',
  ),
  mutation(
    nullStrict,
    'an integer past the safe range is returned',
    num,
    'if (Number.isInteger(result) && !Number.isSafeInteger(result)) {',
    'if (false) {',
  ),
  mutation(
    nullStrict,
    'NaN is ordered',
    ord,
    'Number.isNaN(value) ? Node.unordered(id) : undefined',
    'undefined',
  ),
  mutation(
    nullStrict,
    'a rule that is null passes a refinement',
    '../src/exprRefine.ts',
    'return evalNode(exprNode, input) === true',
    'return evalNode(exprNode, input) !== false',
  ),
  mutation(
    nullStrict,
    'a rule that is null holds',
    expr,
    'evalNode(expr.node, env, safeForeign(options), reading(), stableView) === true',
    'evalNode(expr.node, env, safeForeign(options), reading(), stableView) !== false',
  ),
  mutation(
    nullStrict,
    'a guard that is null fires',
    '../src/transitionStep.ts',
    '  if (answer === true) return undefined',
    '  if (answer === true || answer === null || answer === undefined) return undefined',
  ),
  mutation(
    nullStrict,
    'a refused write is written',
    '../src/transitionStep.ts',
    'if (refusal !== undefined) {',
    'if (false) {',
  ),
  mutation(
    nullStrict,
    'a null condition takes a branch',
    evaluate,
    'if (cond === null || Node.isRefusal(cond)) return { value: cond }',
    'if (cond === null) return { arm: node.otherwise }\n  if (Node.isRefusal(cond)) return { value: cond }',
  ),
  mutation(
    nullStrict,
    'a match with no fallback refuses null',
    evaluate,
    'if (target === null) return { value: null }',
    'if (false) return { value: null }',
  ),
  mutation(
    nullStrict,
    'an identity law returns an operand of any kind',
    laws,
    '        if (!ofKind(operand)) return false\n',
    '',
  ),
  mutation(
    nullStrict,
    'equality of a term with itself is true though the term may be refused',
    laws,
    'if (laws.reflexive !== undefined && same && view.isPortableRead(left)) {',
    'if (laws.reflexive !== undefined && same) {',
  ),
  mutation(
    nullStrict,
    'a part of a struct is read as the whole',
    partial,
    `  return raw || isWhole(current, ast, new Set(), reads)
    ? Option.some(raw ? normalizeRead(current) : readValue(current))
    : Option.none()`,
    '  return Option.some(raw ? normalizeRead(current) : readValue(current))',
  ),
  mutation(
    nullStrict,
    'non-finite literals share a key',
    '../src/nodeKey.ts',
    "if (typeof value === 'number') return `number:${value === 0 ? '0' : String(value)}`",
    "if (typeof value === 'number') return `number:${JSON.stringify(value)}`",
  ),
  mutation(
    nullStrict,
    'a known null is judged unknown',
    judge,
    "if (typeof value === 'boolean' || value === null || value === undefined)",
    "if (value === null) return Verdict.Unknown('null')\n  if (typeof value === 'boolean' || value === null || value === undefined)",
  ),
]
