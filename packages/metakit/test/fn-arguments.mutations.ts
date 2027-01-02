const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/fn-arguments.test.ts'],
})

export default [
  change(
    'each parameter takes a fresh copy of a shared literal',
    'fnSubstitute',
    'value: take(value, name)',
    'value: dataValues(() => "invalid")(value, name)',
  ),
  change(
    'a mapped argument invokes a getter',
    'fnSubstitute',
    'const field = descriptorOf(args, name)',
    'const field = { value: Reflect.get(args, name) }',
  ),
  change(
    'compose asks again for the argument of the body',
    'fnBuild',
    'substituteArgNodes(nodeOf(g.body), gArgNodes)',
    'substituteArgNodes(nodeOf(g.body), argumentNodes(gParamKeys, gArgs))',
  ),
  change(
    'contramap asks again for the argument of the body',
    'fnCombinators',
    'substituteArgNodes(nodeOf(f.body), argNodes)',
    'substituteArgNodes(nodeOf(f.body), argumentNodes(fKeys, mapped))',
  ),
  change(
    'each precondition reads the arguments anew',
    'fnBuild',
    'substituteArgNodes(nodeOf(w), nodes)',
    'substituteArgNodes(nodeOf(w), argumentNodes(paramNames, args, optionalNames))',
  ),
]
