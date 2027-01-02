/**
 * Mutations of step 1 of the kernel convergence: the property table and its
 * generated checks, each in the direction of a wrong answer:
 *   `pnpm mutate packages/metakit/test/kernel-step1.mutations.ts`
 */
const arith = '../src/ops/arith.ts'
const propertyChecks = '../src/propertyChecks.ts'
const interval = '../src/abstract/interval.ts'
const laws = '../src/ops/laws.ts'

const propertyTests = ['packages/metakit/test/properties.test.ts']

const mutation = (
  tests: ReadonlyArray<string>,
  name: string,
  file: string,
  find: string,
  replace: string,
) => ({ name, edits: [{ file, find, replace }], tests })

const table = [
  mutation(
    propertyTests,
    'subtraction is declared commutative',
    arith,
    "properties: { identity: { value: 0, side: 'right' }, monotone: ['up', 'down'] },",
    "properties: { identity: { value: 0, side: 'right' }, monotone: ['up', 'down'], commutative: true },",
  ),
  mutation(
    propertyTests,
    'subtraction is declared monotone up in what it takes away',
    arith,
    "properties: { identity: { value: 0, side: 'right' }, monotone: ['up', 'down'] },",
    "properties: { identity: { value: 0, side: 'right' }, monotone: ['up', 'up'] },",
  ),
  mutation(
    propertyTests,
    'addition declares no direction, so the checker bounds it by nothing',
    arith,
    "monotone: ['up', 'up'],",
    '',
  ),
  mutation(
    propertyTests,
    'or declares false absorbing',
    '../src/ops/bool.ts',
    "absorbing: { value: true, result: true, side: 'both', unlessRefused: true },",
    "absorbing: { value: false, result: false, side: 'both', unlessRefused: true },",
  ),
]

const checks = [
  mutation(
    propertyTests,
    'the identity check compares nothing',
    propertyChecks,
    "expect('identity', args, sameLawAnswer(run(args), x), `gives ${label(x)}`, side)",
    "expect('identity', args, true, `gives ${label(x)}`, side)",
  ),
  mutation(
    propertyTests,
    'the commutative check runs one order twice',
    propertyChecks,
    'sameLawAnswer(run([x, y]), run([y, x]))',
    'sameLawAnswer(run([x, y]), run([x, y]))',
  ),
  mutation(
    propertyTests,
    'the monotone check accepts either direction',
    propertyChecks,
    "direction === 'up' ? Number(a) <= Number(b) : Number(a) >= Number(b),",
    'true,',
  ),
  mutation(
    propertyTests,
    'the associative check skips every grouping',
    propertyChecks,
    'associative.unlessRefused &&',
    'true ||',
  ),
  mutation(
    propertyTests,
    'the involution check compares once with the operand',
    propertyChecks,
    "expect('involution', [x], sameLawAnswer(run([run([x])]), x), 'undoes itself')",
    "expect('involution', [x], sameLawAnswer(run([run([x])]), run([run([x])])), 'undoes itself')",
  ),
]

const readers = [
  mutation(
    propertyTests,
    'a monotone bound takes the high end of an argument going up',
    interval,
    "(directions[index] === 'up') === (toward === -1) ? iv.lo : iv.hi",
    "(directions[index] === 'up') === (toward === 1) ? iv.lo : iv.hi",
  ),
  mutation(
    propertyTests,
    'the checker ignores the declared directions',
    '../src/abstract/opsRows.ts',
    'return directions === undefined ? () => Interval.top : Interval.monotone(directions, at)',
    'return () => Interval.top',
  ),
  mutation(
    propertyTests,
    'partial evaluation reads no identity',
    laws,
    'if (laws.identity !== undefined) {',
    'if (laws.identity === undefined) {',
  ),
]

const unportableTests = ['packages/metakit/test/unportable.test.ts']

const text = [
  mutation(
    unportableTests,
    'equality takes text holding a NUL',
    '../src/ops/eq.ts',
    "Node.refusedForEquality('eq.is', args) ??\n    sameValue(args[0], args[1]),",
    'sameValue(args[0], args[1]),',
  ),
  mutation(
    unportableTests,
    'membership takes a candidate holding a NUL',
    '../src/ops/eq.ts',
    "Node.refusedForEquality('eq.in', haystack)",
    'undefined',
  ),
  mutation(
    unportableTests,
    'text is compared by UTF-16 unit',
    '../src/ops/str.ts',
    'return decide((args as ReadonlyArray<string>).map(wellFormed))',
    'return decide(args as ReadonlyArray<string>)',
  ),
  mutation(
    unportableTests,
    'a text operation takes text holding a NUL',
    '../src/ops/str.ts',
    'Node.holdsNul([value]) ? Node.unportable(id) : undefined',
    'undefined',
  ),
  mutation(
    unportableTests,
    'a path to text is a read no operation refuses',
    '../src/ops/kind.ts',
    'isFiniteNumber(member) ||\n        SchemaAST.isBoolean(member) ||',
    'SchemaAST.isString(member) ||\n        isFiniteNumber(member) ||\n        SchemaAST.isBoolean(member) ||',
  ),
  mutation(
    unportableTests,
    'the checker takes a text field as holding no NUL',
    '../src/abstract/values.ts',
    "info.kind === 'number' ||\n          info.kind === 'boolean' ||",
    "info.kind === 'text' ||\n          info.kind === 'number' ||\n          info.kind === 'boolean' ||",
  ),
  mutation(
    unportableTests,
    'the checker decides an operation over text that may hold a NUL',
    '../src/abstract/entail.ts',
    'if (refusesNul(call.op) && !call.args.every(arg => this.portable(arg))) {',
    'if (false) {',
  ),
  mutation(
    unportableTests,
    'the checker learns nothing from a rule that took text',
    '../src/abstract/facts.ts',
    'for (const arg of call.args) this.portableKeys.add(this.factKey(arg))',
    '',
  ),
  mutation(
    unportableTests,
    'the solver reads no NUL into text',
    '../src/prove/lowerNode.ts',
    'if (!op.screens.nul) return term',
    'return term',
  ),
  mutation(
    ['packages/metakit/test/phase1-gate.test.ts'],
    'the solver reports a witness holding a NUL it cannot replay',
    '../src/prove/solve.ts',
    "if (status === 'sat' && nul.length > 0) {",
    'if (false) {',
  ),
]

const opsTests = ['packages/metakit/test/kernel-ops.test.ts']
const parityTests = ['packages/metakit-drizzle/test/sql-parity.test.ts']
const conformanceTests = ['packages/metakit/test/conformance.test.ts']

const operations = [
  mutation(
    opsTests,
    'equals answers false of a null',
    '../src/ops/eq.ts',
    "id: 'eq.equals',\n  returns: 'boolean',\n  nulls: 'strict',",
    "id: 'eq.equals',\n  returns: 'boolean',\n  nulls: 'own',",
  ),
  mutation(
    opsTests,
    'among answers false where no match sits beside a null candidate',
    '../src/loweredTable.ts',
    'if (match === null) answer = match',
    '',
  ),
  mutation(
    opsTests,
    'lowerAscii lowers every letter',
    '../src/ops/str.ts',
    'text!.replace(/[A-Z]/g, letter => letter.toLowerCase())',
    'text!.toLowerCase()',
  ),
  mutation(
    opsTests,
    'trim takes every white space',
    '../src/ops/str.ts',
    'const EDGE_SPACE = /^[ \\t\\n\\r]+|[ \\t\\n\\r]+$/g',
    'const EDGE_SPACE = /^\\s+|\\s+$/g',
  ),
  mutation(
    opsTests,
    'text is ordered by UTF-16 unit',
    '../src/ops/str.ts',
    'evaluate: textual(id, ([a, b]) => holds(byCodePoint(a!, b!))),',
    'evaluate: textual(id, ([a, b]) => holds(a! < b! ? -1 : a! > b! ? 1 : 0)),',
  ),
  mutation(
    opsTests,
    'coalesce passes on a refused fallback it does not need',
    '../src/ops/optOps.ts',
    'evaluate: ([value, fallback]) => (value === null ? fallback : value),',
    'evaluate: ([value, fallback]) =>\n    Node.isRefusal(fallback) ? fallback : value === null ? fallback : value,',
  ),
  mutation(
    opsTests,
    'partial evaluation asks coalesce for an operand of one kind',
    laws,
    "op.returns === 'operand' ||",
    '',
  ),
  mutation(
    parityTests,
    'SQL trims no carriage return',
    '../src/sqlOperators.ts',
    'q`trim(${s}, char(32, 9, 10, 13))`',
    'q`trim(${s}, char(32, 9, 10))`',
  ),
  mutation(
    parityTests,
    'SQL answers null of a null value among nothing',
    '../src/sqlOperators.ts',
    'Result.map(inner.lower(args[0]!), () => sqlBool(ctx.dialect, false)),',
    'Result.map(inner.lower(args[0]!), needle => q`((${needle} IS NULL) AND NULL)`),',
  ),
  mutation(
    conformanceTests,
    'the checker takes among to have a value beside a null candidate',
    '../src/abstract/ops.ts',
    '      candidates.value.every(item => item !== null && item !== undefined),',
    '      true,',
  ),
  mutation(
    opsTests,
    'the solver takes coalesce to be null where its value is',
    '../src/prove/lowerOpsCore.ts',
    'isNull: z3.And(z3.Not(a!.refused), a!.isNull, b!.isNull),',
    'isNull: a!.isNull,',
  ),
  mutation(
    opsTests,
    'the solver takes among beside a null candidate to be false',
    '../src/prove/lowerOpsCore.ts',
    'return present.length < candidates.length\n        ?',
    'return false\n        ?',
  ),
]

const foreignTests = ['packages/metakit-drizzle/test/foreign.test.ts']

const foreign = [
  mutation(
    foreignTests,
    'a foreign id may take a core prefix',
    '../src/operationDefine.ts',
    'if (reserved !== undefined) {',
    'if (false) {',
  ),
  mutation(
    foreignTests,
    'evaluation finds an implementation by id alone',
    '../src/implementationTable.ts',
    'const entry = foreignEntry(table, foreignName(op))',
    'const entry = foreignEntry(table, op.id)',
  ),
  mutation(
    foreignTests,
    'evaluation takes an answer of another kind',
    '../src/ops/foreignCall.ts',
    'return unfit(result, Node.illTyped(op.id, `a ${op.returns}`, result))',
    'return result',
  ),
  mutation(
    foreignTests,
    'a foreign call runs over a null argument it declares strict',
    '../src/ops/foreignCall.ts',
    'return Node.applying(op, args, values => {',
    'return ((values: ReadonlyArray<unknown>) => {',
  ),
  mutation(
    foreignTests,
    'judge answers of a foreign call it holds no implementation of as missing environment',
    '../src/ops/leftover.ts',
    'Node.isForeign(op) && foreignEntry(foreign, Node.foreignName(op)) === undefined\n      ? op\n      : unsupportedIn(args),',
    'unsupportedIn(args),',
  ),
  mutation(
    foreignTests,
    'SQL finds an entry by id alone',
    '../src/operationSql.ts',
    '  const entry = entries.get(Node.foreignName(op))',
    '  const entry = entries.get(op.id)',
  ),
  mutation(
    foreignTests,
    'the checker takes a foreign predicate over values to have a value',
    '../src/abstract/rowOf.ts',
    '  valued: () => false,\n  decide',
    '  decide',
  ),
  mutation(
    foreignTests,
    'a foreign call is one term whatever its version',
    '../src/nodeKey.ts',
    'isForeign(op) ? foreignName(op) : op.id',
    'op.id',
  ),
]

const suppliedTests = ['packages/metakit/test/supplied.test.ts']

const transitions = [
  mutation(
    suppliedTests,
    'a supplied value its Schema refuses is taken',
    '../src/transitionStep.ts',
    'admission(transition, stage, env[part], frame)\n        if (Result.isFailure(admitted))',
    'admission(transition, stage, env[part], frame)\n        if (Result.isFailure(admitted) && stage !== "Supplied")',
  ),
  mutation(
    suppliedTests,
    'a machine runs a message without its supplied values',
    '../src/machineRun.ts',
    'step(transition, state, read.input, read.supplied, options)',
    'step(transition, state, read.input, {}, options)',
  ),
  mutation(
    suppliedTests,
    'Transition.add sets the amount',
    '../src/transitionMake.ts',
    'value: wrap(Node.Call({ op: addOp, args: [nodeOf(target), toNode(amount)] })),',
    'value: wrap(toNode(amount)),',
  ),
  mutation(
    suppliedTests,
    'an opaque step may write a path it does not declare',
    '../src/transitionOpaque.ts',
    'if (!isPlainObject(before) || !isPlainObject(after)) return Option.some(at)',
    'if (!isPlainObject(before) || !isPlainObject(after)) return Option.none()',
  ),
  mutation(
    suppliedTests,
    'a goal reads the state before as the state after',
    '../src/abstract/check.ts',
    'nextAfterRead(goal, stateSchema.ast, writes)',
    'nextAfterRead(goal, stateSchema.ast, [])',
  ),
  mutation(
    suppliedTests,
    'the checker takes no rule of the supplied values',
    '../src/abstract/stepCheck.ts',
    "    ['supplied', transition.suppliedSchema],\n",
    '',
  ),
  mutation(
    suppliedTests,
    'a proof replays a step without the supplied values it found',
    '../src/prove/transition.ts',
    "const supplied = (at(env, ['supplied']) ?? {}) as Supplied",
    'const supplied = {} as Supplied',
  ),
]

const optionTests = [
  'packages/metakit/test/option-paths.test.ts',
  'packages/metakit/test/hold-plan.test.ts',
  'packages/metakit/test/history.test.ts',
]

const options = [
  mutation(
    optionTests,
    'evaluation reads an Option as the Option',
    '../src/nodeOps.ts',
    'Option.isNone(option) ? value : Option.getOrNull(option.value)',
    'value',
  ),
  mutation(
    optionTests,
    'partial evaluation takes a read through a none as unknown',
    '../src/ops/partial.ts',
    'if (current === null) return Option.some(null)',
    'if (current === null) return Option.none()',
  ),
  mutation(
    optionTests,
    'a write to an Option field stores the bare value',
    '../src/writeHoldRun.ts',
    'return isEffectOption(planned) && same(raw, kept) ? planned : Option.fromNullOr(kept)',
    'return kept',
  ),
  {
    ...mutation(
      optionTests,
      'a write of what an Option already holds makes the Option again',
      '../src/writeHoldRun.ts',
      'if (same(inner, kept)) return held',
      'if (same(inner, kept)) return Option.fromNullOr(kept)',
    ),
    survives:
      'the step compares what it would store with what stands there and keeps the state it was given, so only the making of a second Option is saved',
  },
  mutation(
    optionTests,
    'a write inside an Option is taken',
    '../src/writeStepChecks.ts',
    '  return inside === -1\n',
    '  return true\n',
  ),
  mutation(
    optionTests,
    'a path to an Option of a nullable value is made',
    '../src/pathReadOf.ts',
    'collapsed: collapsed(absence),',
    'collapsed: collapsed({ ...absence, isNullableOption: false }),',
  ),
  mutation(
    optionTests,
    'the checker reads an Option field as the Option',
    '../src/abstract/fields.ts',
    'if (absence.isOption && !directOption) {',
    'if (absence.isOption) {',
  ),
]

const kernelOps = ['packages/metakit/test/kernel-ops.test.ts']

const coalesce = [
  mutation(
    kernelOps,
    'a known non-null first argument no longer decides coalesce',
    '../src/ops/optOps.ts',
    'Option.filter(view.known(args[0]!), first => first !== null)',
    'Option.none()',
  ),
  mutation(
    kernelOps,
    'a known null first argument decides coalesce',
    '../src/ops/optOps.ts',
    'Option.filter(view.known(args[0]!), first => first !== null)',
    'view.known(args[0]!)',
  ),
]

export default [
  ...table,
  ...checks,
  ...readers,
  ...text,
  ...operations,
  ...foreign,
  ...transitions,
  ...options,
  ...coalesce,
]
