/**
 * Mutations for H3 & H5 wire and authorization security:
 * - Machine.messages / Machine.answers filtering & answer propagation
 * - supplied refused on the wire & in dispatch/dispatchClient/update; dispatchClient refusing answer arms
 * - Transition.refusal preventing state oracles on mixed conjuncts & preserving labels
 * - Transition.explain / Expr.explain scrubbing Redacted values and Schema.Redacted paths
 *
 * `pnpm mutate packages/metakit/test/wire-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/wire-security.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'Machine.messages includes answer arms again',
    '../src/machineMessages.ts',
    'const entries = Object.entries(arms).filter(([, arm]) => isClientArm(arm))',
    'const entries = Object.entries(arms)',
  ),
  edit(
    'Machine.answers includes client arms too',
    '../src/machineMessages.ts',
    'const entries = Object.entries(arms).filter(([, arm]) => isAnswerArm(arm))',
    'const entries = Object.entries(arms)',
  ),
  edit(
    'Machine.messages and Machine.answers accept supplied on the wire',
    '../src/machineMessages.ts',
    'supplied: Schema.optionalKey(forbidSupplied),',
    '',
  ),
  edit(
    'Machine.answers rebuilds its Schema on every call',
    '../src/machineMessages.ts',
    'if (known !== undefined) return known as Messages<AnswerTransitions<Transitions>>',
    '',
  ),
  edit(
    'preserveAnswer drops answer status when lifting child machines',
    '../src/machineTypes.ts',
    'onSome: states => asAnswer(to, states),',
    'onSome: () => to,',
  ),
  edit(
    'Machine.make accepts an answer transition that does not leave the declared state',
    '../src/machineMakeStates.ts',
    'if (!edges.some(edge => edge.from.includes(entry.state))) {',
    'if (false && !edges.some(edge => edge.from.includes(entry.state))) {',
  ),
  edit(
    'Machine.dispatch accepts message.supplied instead of refusing it',
    '../src/loweredStep.ts',
    "if ('supplied' in message) return no({ _tag: 'Supplied' })",
    "if (false && 'supplied' in message) return no({ _tag: 'Supplied' })",
  ),
  edit(
    'Machine.dispatchClient accepts answer arms instead of refusing them',
    '../src/machineRun.ts',
    'arm => !clientOnly || isClientArm(arm)',
    'arm => true || !clientOnly || isClientArm(arm)',
  ),
  edit(
    'Transition.refusal leaks unlabeled mixed input+state conjuncts as a state oracle',
    '../src/guardExplain.ts',
    'if (!inputOnly && Option.isNone(label)) continue',
    'if (false && !inputOnly && Option.isNone(label)) continue',
  ),
  edit(
    'Transition.refusal leaks state-dependent If branches into unlabeled input issues',
    '../src/guardExplain.ts',
    'each([taken], dependsOnNonInput || hasNonInputRead(chooser, scope))',
    'each([taken], dependsOnNonInput)',
  ),
  edit(
    'Transition.refusal hides independent input failures when a private sibling refuses',
    '../src/guardExplain.ts',
    'Option.isNone(roots) && decisive === failure && Option.exists(value, Node.isRefusal)',
    'false',
  ),
  edit(
    'Transition.refusal trusts opaque read declarations as an access boundary',
    '../src/guardExplain.ts',
    'Opaque: () => true,',
    "Opaque: opaque => Option.exists(opaque.reads, reads => reads.some(place => place[0] !== 'input')),",
  ),
  edit(
    'Transition.explain skips isEffectRedacted scrubbing',
    '../src/guardExplainRedact.ts',
    'if (isEffectRedacted(value)) return hidden',
    'if (false && isEffectRedacted(value)) return hidden',
  ),
  edit(
    'Transition.explain skips Schema.Redacted AST scrubbing for raw values',
    '../src/guardExplainRedact.ts',
    'if (Option.isSome(ast) && isValueRedactedByAst(value, ast.value)) return hidden',
    'if (false && Option.isSome(ast) && isValueRedactedByAst(value, ast.value)) return hidden',
  ),
  edit(
    'Transition.explain skips Schema lookup for Opaque reads',
    '../src/guardExplainReadings.ts',
    'const ast = astAtPlace(schemas, segments)',
    'const ast = Option.none()',
  ),
  edit(
    'Transition.explain leaves Redacted Map entries visible',
    '../src/guardExplainRedact.ts',
    'if (value instanceof Map) {',
    'if (false && value instanceof Map) {',
  ),
  edit(
    'Transition.explain skips collection Schemas inside unions',
    '../src/guardExplainRedact.ts',
    'return union(current.types.flatMap(member => Option.toArray(memberAst(member, select, seen))))',
    'return Option.none()',
  ),
  edit(
    'Transition.explain picks the first arm of a union with repeated tags',
    '../src/guardExplainRedact.ts',
    'if (Option.isSome(matched)) return Option.none()',
    'if (Option.isSome(matched)) return matched',
  ),
  edit(
    'Transition.explain exposes a secret key in a pinned row place',
    '../src/guardExplainReadings.ts',
    'return scrubValue(scrubValue(key, rowKeyAst), selectorAst)',
    'return key',
  ),
  edit(
    'Transition.refusal leaks non-input (state/supplied) places into fields',
    '../src/guardExplain.ts',
    "if (reading.place[0] !== 'input') continue",
    "if (false && reading.place[0] !== 'input') continue",
  ),
  edit(
    'Transition.refusal skips input admission check',
    '../src/guardExplain.ts',
    'admittedBy(accepts, view) ? Option.none() : Option.some(failedFields(accepts, view)),',
    'Option.none(),',
  ),
  edit(
    'Transition.refusal skips supplied admission check',
    '../src/guardExplain.ts',
    'if (throughView(suppliedRead.value, walk, view => admittedBy(accepts, view)) !== true) {',
    'if (throughView(suppliedRead.value, walk, view => admittedBy(accepts, view)) === undefined) {',
  ),
  edit(
    'Transition.refusal drops author-declared public labels',
    '../src/guardExplain.ts',
    'const label = node.label !== undefined ? Option.some(node.label) : enclosing',
    'const label: Option.Option<string> = Option.none()',
  ),
  edit(
    'Transition.label accepts empty or whitespace-only text',
    '../src/transitionMake.ts',
    'if (text.trim().length === 0) {',
    'if (false && text.trim().length === 0) {',
  ),
  {
    name: 'nodePaths rewriteReads drops labels when lifting',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: 'labelled(rewritten, current.label)',
        replace: 'rewritten',
      },
    ],
    tests: ['packages/metakit/test/node-fixed.test.ts'],
  },
  edit(
    'machineEach stateToEach drops labels when lifting over rows',
    '../src/machineEachRewrite.ts',
    'labelled(rewrite(node), node.label)',
    'rewrite(node)',
  ),
  edit(
    'a place of a secret a term is refused is shown as the refusal',
    '../src/guardExplainReadings.ts',
    '!Option.exists(ast, holdsRedacted)',
    'true',
  ),
]
