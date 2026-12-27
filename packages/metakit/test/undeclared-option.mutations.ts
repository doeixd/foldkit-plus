/** Each reader of an `Option` no Schema declares, put back to opening it. `undeclared-option.test.ts` holds them. */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/undeclared-option.test.ts'],
})

export default [
  mutation(
    'a read under Unknown opens an Option inside it',
    'logicalWalk',
    'if (undeclared) {\n        const next = member(option.held)',
    'if (false) {\n        const next = member(option.held)',
  ),
  mutation(
    'evaluation compares an Option no Schema declares',
    'nodeText',
    `undeclared !== undefined && undeclared.read !== 'accessor'`,
    'false',
  ),
  mutation(
    'a page compares an Option no Schema declares',
    'loweredScreen',
    `: new Refusal('unsupported', at, UNDECLARED_OPTION)`,
    `: option.read === 'some'
        ? refusedWithin(at, option.held, within)
        : undefined`,
  ),
  mutation(
    'an element under Unknown is opened by what it is',
    'pathRead',
    "elementRefusesOption(list.ast.value)) return 'value'",
    "elementRefusesOption(list.ast.value)) return 'storage'",
  ),
  mutation(
    'a page opens an element a find gives',
    'compileGiven',
    `(form === 'exact' ? 'storage' : form)`,
    `(form === 'option' ? form : 'storage')`,
  ),
  mutation(
    'a literal partial evaluation makes opens an Option inside it',
    'literalValue',
    "inside && option !== undefined && option.read !== 'accessor'",
    'false',
  ),
]
