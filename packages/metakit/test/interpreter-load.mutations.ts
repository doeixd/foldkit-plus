/**
 * W12 item 41 (f), loading a definition with only the operators it calls,
 * broken in turn: `pnpm mutate packages/metakit/test/interpreter-load.mutations.ts`.
 */
const tests = ['packages/metakit/test/interpreter-load.test.ts']
const load = '../src/interpreterLoad.ts'
const loadable = '../src/bundleLoadable.ts'

export default [
  {
    name: 'an operator the load was not given is taken from those it was',
    edits: [
      {
        file: load,
        find: 'onNone: () => Result.fail(new MissingOperator({ op: name })),',
        replace: 'onNone: () => Result.succeed(operators[0]!),',
      },
    ],
    tests,
  },
  {
    name: 'a call is bound to an operator of another name',
    edits: [
      {
        file: load,
        find: 'Result.map(operator(refName(op)), found =>',
        replace: "Result.map(operator('num.add'), found =>",
      },
    ],
    tests,
  },
  {
    name: "the definition's input check is not the step's",
    edits: [
      {
        file: load,
        find: '      accepts: definition.accepts,',
        replace: "      accepts: { input: { _tag: 'Anything' }, supplied: { _tag: 'Anything' } },",
      },
    ],
    tests,
  },
  {
    name: 'a tag written alone may change the variant',
    edits: [
      {
        file: load,
        find: 'tagWrite: Option.map(Option.fromUndefinedOr(kept), each => place(each.slot)),',
        replace: 'tagWrite: Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'an operator the table calls twice is listed twice',
    edits: [
      {
        file: loadable,
        find: 'export const requiredOperators = (bundle: PortableBundle): ReadonlyArray<string> => [\n  ...new Set(',
        replace:
          'export const requiredOperators = (bundle: PortableBundle): ReadonlyArray<string> => [\n  ...Array.from(',
      },
    ],
    tests,
  },
  {
    name: 'a received definition takes no input check from its env',
    edits: [
      {
        file: loadable,
        find: 'accepts: { input: checkOf(options.env.input), supplied: checkOf(options.env.supplied) },',
        replace: "accepts: { input: { _tag: 'Anything' }, supplied: { _tag: 'Anything' } },",
      },
    ],
    tests,
  },
]
