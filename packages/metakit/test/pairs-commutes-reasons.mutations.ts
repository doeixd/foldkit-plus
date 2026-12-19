/**
 * The reasons `Pairs.commutes` gives where it owes a walk, each broken in turn:
 *   `pnpm mutate packages/metakit/test/pairs-commutes-reasons.mutations.ts`
 */
const commutes = '../src/transitionCommutes.ts'
const file = '../src/transitionCommutesReasons.ts'
const tests = ['packages/metakit/test/pairs-commutes-reasons.test.ts']

const mutation = (name: string, find: string, replace: string, target = file) => ({
  name,
  edits: [{ file: target, find, replace }],
  tests,
})

export default [
  mutation(
    'the reason drops the detail after "do not decide"',
    '`a ${tagA} and a ${tagB} of "${Path.format(wa.target)}" do not decide: ${whyNotDecided(condition, wa, wb, options)}`',
    '`a ${tagA} and a ${tagB} of "${Path.format(wa.target)}" do not decide`',
    commutes,
  ),
  mutation(
    'a pair of ways no rule lists gets the condition text',
    "if (condition === undefined) return 'no rule lists these two ways as commuting'",
    "if (condition === undefined) return 'it does not hold'",
  ),
  mutation(
    'places of different depth are not named',
    'if (wa.target.length !== wb.target.length) {',
    'if (false) {',
  ),
  mutation(
    'different operations are not named',
    'if (Node.foreignName(opA) !== Node.foreignName(opB)) {',
    'if (false) {',
  ),
  mutation(
    'an undeclared claim is reported as declared',
    'op.claims[claim] === true\n    ? Option.none()',
    'op.claims[claim] !== undefined\n    ? Option.none()',
  ),
  mutation(
    'an associative claim only unless refused is reported as undeclared',
    'claim === "associative" && op.claims.associative !== undefined'.replace(/"/g, "'"),
    'false',
  ),
  mutation(
    'a missing policy is reported as missing evidence',
    'if (options?.rewritePolicy === undefined) {',
    'if (false) {',
  ),
  mutation(
    'a missing binding is reported as missing evidence',
    'if (options.foreign === undefined || !Object.hasOwn(options.foreign, name)) {',
    'if (false) {',
  ),
  mutation(
    'evidence of another definition is not said to belong to another',
    '(evidence made for another version, signature or implementation does not apply)',
    '',
  ),
  mutation(
    'the second operation of a pair is not checked',
    'const ops = opA === opB ? [opA] : [opA, opB]',
    'const ops = [opA]',
  ),
  mutation(
    'the policy is consulted before the declaration',
    'undeclared.length > 0 ? undeclared :',
    'false ? undeclared :',
  ),
]
