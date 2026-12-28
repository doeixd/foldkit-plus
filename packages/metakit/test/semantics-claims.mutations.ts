const tests = ['packages/metakit/test/semantics-claims.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests,
})

export default [
  edit(
    'coalesce skips the fallback when the first operand decides the result',
    'ops/eval.ts',
    'const values = args.map((arg, i) => {',
    `if (op.id === 'null.coalesce') {
        const first = openedWhole(evalRead(args[0]!, env, foreign, reads, opaque))
        if (first !== null) return first
      }
      const values = args.map((arg, i) => {`,
  ),
  edit(
    'the judge invents refusal evidence for a false or absent predicate',
    'ops/judge.ts',
    'return Verdict.False<Node.Refusal>(Option.none())',
    "return Verdict.False(Option.some(Node.illTyped('transition guard', 'a boolean', value)))",
  ),
  edit(
    'any and every visit the rest of the list after the decisive element',
    'ops/folds.ts',
    'else if (passed === decisive) return decisive',
    `else if (passed === decisive) {
        for (const next of indicesOf(elements)) if (next > index) passes(next)
        return decisive
      }`,
  ),
  edit(
    'coalesce refuses when its unused fallback refuses',
    'ops/optOps.ts',
    'evaluate: ([value, fallback]) => (value === null ? fallback : value),',
    'evaluate: ([value, fallback]) => (value === null || Node.isRefusal(fallback) ? fallback : value),',
  ),
  edit(
    'bool.and absorbs a refused operand beside false',
    'ops/bool.ts',
    "if (refused !== undefined) return refused\n    const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')\n    if (other >= 0) return Node.illTyped(id, 'a boolean', args[other])\n    if (args.includes(decided)) return decided",
    "if (id === 'bool.and' && args.includes(false)) return false\n    if (refused !== undefined) return refused\n    const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')\n    if (other >= 0) return Node.illTyped(id, 'a boolean', args[other])\n    if (args.includes(decided)) return decided",
  ),
  edit(
    'eq.is compares NaN as an ordinary value',
    'ops/eq.ts',
    "    Node.refusedForEquality('eq.is', args) ??",
    "    Node.refusedForEquality('eq.is', args.filter(value => !Number.isNaN(value))) ??",
  ),
  edit(
    'Match takes its fallback for a subject containing a NUL',
    'ops/matchArm.ts',
    "if (matchHoldsNul(target)) return { value: Node.unportable('match') }",
    '',
  ),
  edit(
    'ord.gte compares NaN as an ordinary number',
    'ops/ord.ts',
    'refuses: nan(id),',
    "refuses: id === 'ord.gte' ? () => undefined : nan(id),",
  ),
  edit(
    'If takes the else branch on a null condition',
    'ifArm.ts',
    'if (cond === false) return { arm: node.otherwise }',
    'if (cond === false || cond === null) return { arm: node.otherwise }',
  ),
  edit(
    'strict operators let null decide before operand refusals',
    'nodeOps.ts',
    "if (op.nulls === 'strict') {\n    for (let index = 0; index < values.length; index++)\n      if (isRefusal",
    "if (op.nulls === 'strict') {\n    for (let index = 0; index < values.length; index++) if (values[index] === null) return null\n    for (let index = 0; index < values.length; index++)\n      if (isRefusal",
  ),
  edit(
    'a path leaves negative zero unchanged',
    'logicalWalk.ts',
    'return same(value, -0) ? 0 : value',
    'return value',
  ),
  edit(
    'a Match permits a case label containing a NUL',
    'exprMatch.ts',
    '  if (nul !== undefined) return nul\n',
    '',
  ),
  edit(
    'a rule holds when evaluation gives null',
    'exprRead.ts',
    '): boolean => read(expr, env, options) === true',
    '): boolean => {\n  const value = read(expr, env, options)\n  return value === true || value === null\n}',
  ),
  edit(
    'any and every stop at the first refused element',
    'ops/folds.ts',
    'if (Node.isRefusal(passed)) refused ??= passed',
    'if (Node.isRefusal(passed)) return passed',
  ),
  edit(
    'a literal outside the value domain is built',
    'literalValue.ts',
    'copy(value, { outside })',
    'copy(value, held)',
  ),
  // §4: strictness.
  edit(
    'a call stops evaluating its arguments at the first null, false or refused one',
    'ops/eval.ts',
    '      const values = args.map((arg, i) => {\n        const value = evalRead(arg, env, foreign, reads, opaque, byRows && i === 0)',
    '      let stopped = false\n      const values = args.map((arg, i) => {\n        if (stopped) return null\n        const value = evalRead(arg, env, foreign, reads, opaque, byRows && i === 0)\n        stopped = value === null || value === false || Node.isRefusal(value)',
  ),
  edit(
    'a call evaluates its arguments right to left',
    'ops/eval.ts',
    '      const values = args.map((arg, i) => {\n        const value = evalRead(arg, env, foreign, reads, opaque, byRows && i === 0)',
    '      const read = [...args].reverse().map(arg => evalRead(arg, env, foreign, reads, opaque)).reverse()\n      const values = args.map((_, i) => {\n        const value = read[i]',
  ),
  edit(
    'the last refused argument decides',
    'nodeOps.ts',
    'for (let index = 0; index < values.length; index++)\n      if (isRefusal(values[index])) return values[index]',
    'for (let index = values.length - 1; index >= 0; index--)\n      if (isRefusal(values[index])) return values[index]',
  ),
  edit(
    'If evaluates both branches',
    'ops/eval.ts',
    'const taken = ifArm(node, openedWhole(evalRead(node.cond, env, foreign, reads, opaque)))',
    'evalRead(node.then, env, foreign, reads, opaque)\n      evalRead(node.otherwise, env, foreign, reads, opaque)\n      const taken = ifArm(node, openedWhole(evalRead(node.cond, env, foreign, reads, opaque)))',
  ),
  edit(
    'If takes the else branch on a condition that is not a boolean',
    'ifArm.ts',
    "return { value: Node.illTyped('if', 'a boolean', cond) }",
    'return { arm: node.otherwise }',
  ),
  edit(
    'Match evaluates its subject twice',
    'ops/eval.ts',
    'const taken = matchArm(node, openedWhole(evalRead(node.on, env, foreign, reads, opaque)))',
    'evalRead(node.on, env, foreign, reads, opaque)\n      const taken = matchArm(node, openedWhole(evalRead(node.on, env, foreign, reads, opaque)))',
  ),
  edit(
    'Match takes its fallback for a refused subject',
    'ops/matchArm.ts',
    '  if (Node.isRefusal(target)) return { value: target }\n  if (matchHoldsNul(target))',
    '  if (Node.isRefusal(target) && Option.isNone(match.otherwise)) return { value: target }\n  if (Node.isRefusal(target)) return { arm: match.otherwise.value }\n  if (matchHoldsNul(target))',
  ),
  edit(
    'a custom operation that handles null itself runs on a refused argument',
    'implementationTable.ts',
    '  const refused = args.find(isRefusal)\n  if (refused !== undefined) return refused\n',
    '',
  ),
  edit(
    'a fold over a null list gives false',
    'ops/rows.ts',
    'if (unwrapped === null || unwrapped === undefined) return Elements.Value({ value: null })',
    'if (unwrapped === null || unwrapped === undefined) return Elements.Value({ value: false })',
  ),
  edit(
    'a fold reads its elements in reverse order',
    'ops/rows.ts',
    'elements.map((_, index) => index)',
    'elements.map((_, index) => index).reverse()',
  ),
  edit(
    'an element passes where its test is null',
    'ops/rows.ts',
    'return test === true',
    'return test !== false',
  ),
  // §4: scope.
  edit(
    'a bound path reads the environment, not its element',
    'ops/eval.ts',
    'const base = path.bound === undefined ? safeRootOf(env) : Node.element(env, path.bound)',
    'const base = safeRootOf(env)',
  ),
  edit(
    'an outer fold keeps the element an inner fold with the same binder binds',
    'foldScope.ts',
    "  ...(env !== null && typeof env === 'object' && !Array.isArray(env) ? env : {}),\n  [ROOT]: rootOf(env),\n  [ownBinder(binder).slot]: element,",
    "  [ROOT]: rootOf(env),\n  [ownBinder(binder).slot]: element,\n  ...(env !== null && typeof env === 'object' && !Array.isArray(env) ? env : {}),",
  ),
  edit(
    "a body's path to the element is used after the body is built",
    'path.ts',
    '      if (element !== undefined && !element.open()) {',
    '      if (false) {',
  ),
  edit(
    'Fn.make keeps a body reading an element outside its fold',
    'fnBuild.ts',
    '    if (Option.isSome(Node.unbound(part.node))) {',
    '    if (false) {',
  ),
  edit(
    'Transition.make keeps a guard reading an element outside its fold',
    'transitionMake.ts',
    '  if (Option.isSome(Node.unbound(node))) {',
    '  if (false) {',
  ),
  edit(
    'Node.key writes a bound read by its binder, not its distance',
    'nodeKey.ts',
    'return index === -1',
    'return true',
  ),
  edit(
    'a body may hold an opaque term',
    'ops/arr.ts',
    '      Opaque: ({ name: opaque }) => {\n        throw new Error(',
    '      Opaque: ({ name: opaque }) => {\n        if (opaque !== undefined) return\n        throw new Error(',
  ),
]
