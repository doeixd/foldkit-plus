/** `pnpm mutate packages/metakit/test/suspended-agrees.mutations.ts`. */
const agrees = ['packages/metakit/test/suspended-agrees.test.ts']

const each = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = agrees,
) => ({ name, edits: [{ file: `../src/${file}.ts`, find, replace }], tests })

export default [
  each(
    'a guard says an Option of anything takes null itself',
    'fnGuardPlan',
    '!isOption && present.some(isAnyValue)',
    'present.some(isAnyValue)',
  ),
  each(
    'a decoded term is said to fit an Option of anything whatever it gives',
    'artifactResultChecks',
    '!absenceOf(ast).forms.none &&',
    'true &&',
  ),
  each('the members under a Suspend are not read', 'absenceShape', '[ast.thunk()]', 'undefined'),
  each(
    'the checks around a member are lost',
    'absenceShape',
    'append(checks, own[at]!)',
    'void own[at]',
  ),
  each(
    'a Suspend with a check of its own is opened as if it had none',
    'absenceShape',
    'if (at.node.checks !== undefined) return ast\n  return under.ast',
    'if (at.node.checks === null) return ast\n  return under.ast',
  ),
  each(
    'the checks under a Suspend are neither rules nor unread',
    'exprRules',
    'out.push(...under.rules)',
    '',
  ),
  each(
    'a check in a Schema that holds itself is not said',
    'exprRules',
    'if (holds.value.checked) unread.push',
    'if (!holds.value.checked) unread.push',
  ),
  each(
    'the checks of a Suspend itself are not read',
    'exprRules',
    'if (ast.checks !== undefined) {',
    'if (ast.checks !== undefined && !SchemaAST.isSuspend(ast)) {',
  ),
  each(
    'a field variants share under a Suspend is not known to be one',
    'pathSchema',
    'const type = optional ? declared : opened(declared)',
    'const type = declared',
  ),
  each(
    'a list held as something else is not read under a Suspend',
    'pathSchema',
    'return read === under ? ast : read',
    'return ast',
  ),
  each(
    'an operation is said to take what the check around its parameter refuses',
    'passes/shapeKind',
    'return checks.length === 0 ? members : []',
    'return checks.length >= 0 ? members : []',
    ['packages/metakit/test/checked-parameter.test.ts'],
  ),
  each(
    'a law is held to the members of a parameter alone',
    'ops/lawsSchema',
    'checks.length === 0 && targets.some',
    'checks.length >= 0 && targets.some',
  ),
  {
    name: 'a module that asks for the members alone is not on the list',
    edits: [
      {
        file: './members-dropping-checks.test.ts',
        find: "  'sqlElementAt.ts': READ,\n",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/members-dropping-checks.test.ts'],
  },
]
