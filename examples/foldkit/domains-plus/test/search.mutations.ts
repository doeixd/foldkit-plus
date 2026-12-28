/**
 * The search text, its address and the debounce (phase 1), broken in turn:
 * `pnpm mutate examples/foldkit/domains-plus/test/search.mutations.ts`.
 */
const tests = ['examples/foldkit/domains-plus/test/search.test.ts']

export default [
  {
    name: 'a page opened with an empty q keeps the filters it names',
    edits: [
      {
        file: '../src/client/app.ts',
        find: 'String.isEmpty(search.query) ? unfiltered(search) : search',
        replace: 'search',
      },
    ],
    tests,
  },
  {
    name: 'clearing the search keeps its filters',
    edits: [
      {
        file: '../src/client/app.ts',
        find: "modifyFields(unfiltered(model), { query: () => '', settledLabel: () => Option.none() }),",
        replace: "modifyFields(model, { query: () => '', settledLabel: () => Option.none() }),",
      },
    ],
    tests,
  },
  {
    name: 'deleting the text keeps its filters',
    edits: [
      {
        file: '../src/client/app.ts',
        find: 'modifyFields(String.isEmpty(value) ? unfiltered(model) : model, {',
        replace: 'modifyFields(model, {',
      },
    ],
    tests,
  },
  {
    name: 'editing the text drops its filters',
    edits: [
      {
        file: '../src/client/app.ts',
        find: 'modifyFields(String.isEmpty(value) ? unfiltered(model) : model, {',
        replace: 'modifyFields(unfiltered(model), {',
      },
    ],
    tests,
  },
  {
    name: "the mirror's echo goes through the debounce again",
    edits: [
      {
        file: '../src/client/app.ts',
        find: 'if (model.search.latest === model.query) return { model: routed }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Escape leaves the label read until the debounce settles',
    edits: [
      {
        file: '../src/client/app.ts',
        find: "modifyFields(unfiltered(model), { query: () => '', settledLabel: () => Option.none() }),",
        replace: "modifyFields(unfiltered(model), { query: () => '' }),",
      },
    ],
    tests,
  },
  {
    name: 'Enter waits for the debounce',
    edits: [
      {
        file: '../src/client/machine.ts',
        find: 'apply: ({ state }) => [Transition.set(state.settledLabel, parseDomainLabelOp(state.query))]',
        replace: 'apply: () => []',
      },
    ],
    tests,
  },
  {
    name: 'a page opened at ?q= waits for a keystroke to read',
    edits: [
      {
        file: '../src/client/app.ts',
        find: 'settledLabel: queryToMaybeDomainLabel(search.query),',
        replace: 'settledLabel: Option.none(),',
      },
    ],
    tests,
  },
]
