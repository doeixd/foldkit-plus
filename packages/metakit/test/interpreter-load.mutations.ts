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
  // Row 290 (#880): the loaded step's hold and its State and Written checks.
  {
    name: "the loaded hold ignores the write's absence and stores the null as given",
    edits: [
      {
        file: load,
        find: 'value === null ? heldAbsence(forms, write, previous, absent !== true) : value,',
        replace: 'value,',
      },
    ],
    tests,
  },
  {
    name: 'the loaded hold takes the place as holding a value where its key is left out',
    edits: [
      {
        file: load,
        find: 'heldAbsence(forms, write, previous, absent !== true)',
        replace: 'heldAbsence(forms, write, previous, true)',
      },
    ],
    tests,
  },
  {
    name: 'a loaded step keeps no check of its state',
    edits: [
      {
        file: load,
        find: '  written: Option.some(keptStage(kept.map(({ at, check }) => [check, at] as const))),\n',
        replace: '  written: Option.none(),\n',
      },
    ],
    tests,
  },
  {
    name: "a loaded step's State stage takes the start as given",
    edits: [
      {
        file: load,
        find: 'return copied.ok ? Result.succeed(copied.state) : Result.fail(refusedOf(copied.why))',
        replace: 'return Result.succeed(given)',
      },
    ],
    tests,
  },
  {
    name: "a loaded step's Written stage takes the next state as given",
    edits: [
      {
        file: load,
        find: 'return checked.ok ? Result.succeed(checked.state) : Result.fail(refusedOf(checked.why))',
        replace: 'return Result.succeed(candidate)',
      },
    ],
    tests,
  },
  {
    name: "a loaded step's State refusal names no place",
    edits: [
      {
        file: load,
        find: 'Why.State({ at: placeOf(why.at) })',
        replace: 'Why.State({ at: [] })',
      },
    ],
    tests,
  },
  {
    name: 'a definition the build writes carries no state check',
    edits: [{ file: loadable, find: '      keeps,\n', replace: '      keeps: [],\n' }],
    tests,
  },
  {
    name: 'a received definition takes no state check from its env',
    edits: [
      {
        file: loadable,
        find: "      keeps: [\n        { at: [], check: yield* portable(options.profile, checkOf(options.env.state), 'state') },\n      ],\n",
        replace: '      keeps: [],\n',
      },
    ],
    tests,
  },
  {
    name: 'a state check with no plain form is written down anyway',
    edits: [
      {
        file: loadable,
        find: 'onNone: () =>\n      Effect.fail(',
        replace:
          "onNone: () =>\n      Effect.succeed({ _tag: 'Anything' } as never) ?? Effect.fail(",
      },
    ],
    tests,
  },
]
