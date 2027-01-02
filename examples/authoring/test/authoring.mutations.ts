/**
 * The example's `update`s and save fixture, broken in turn:
 * `pnpm mutate examples/authoring/test/authoring.mutations.ts`.
 */
const unit = 'examples/authoring/test/updates.test.ts'
const save = 'examples/authoring/test/save.test.ts'
const views = 'examples/authoring/test/views.test.ts'
const listPage = 'examples/authoring/test/list.browser.test.ts'
const sortablePage = 'examples/authoring/test/sortable.browser.test.ts'
const popupPage = 'examples/authoring/test/popup.browser.test.ts'

export default [
  {
    name: 'a disabled option is chosen',
    edits: [
      {
        file: '../src/popup/app.ts',
        find: 'choice => choice.disabled !== true',
        replace: '() => true',
      },
    ],
    tests: [unit, popupPage],
  },
  {
    name: 'an option of another popup is chosen',
    edits: [
      {
        file: '../src/popup/app.ts',
        find: 'choice => choiceId(instance, choice) === id',
        replace: 'choice => id.endsWith(`:${choice.id}`)',
      },
    ],
    tests: [unit],
  },
  {
    name: 'the trigger names no chosen option',
    edits: [
      {
        file: '../src/popup/app.ts',
        find: 'onSome: choice => choice.label',
        replace: "onSome: () => 'Choose'",
      },
    ],
    tests: [unit],
  },
  {
    name: 'a leaving row takes presses',
    edits: [
      {
        file: '../../../packages/primitives/src/interaction/presence.ts',
        find: "h.Inert(phase !== 'shown')",
        replace: 'h.Inert(false)',
      },
    ],
    tests: [listPage],
  },
  {
    name: 'Space selects a held row instead of dropping it',
    edits: [
      {
        file: '../src/sortable/view.ts',
        find: 'Behaviors.Keys.first(Sorting.keys, Behaviors.Keys.first(selects, navigates))',
        replace: 'Behaviors.Keys.first(selects, Behaviors.Keys.first(Sorting.keys, navigates))',
      },
    ],
    tests: [sortablePage],
  },
  {
    name: 'a late Hidden removes a row that was shown again',
    edits: [
      {
        file: '../src/list/app.ts',
        find: "Object.hasOwn(model.presence, id) && model.presence[id]?.phase === 'hidden'",
        replace: 'Object.hasOwn(model.presence, id)',
      },
    ],
    tests: [unit],
  },
  {
    name: 'a closing popup does not hand focus back to its trigger',
    edits: [
      {
        file: '../src/popup/view.ts',
        find: '  policy: Overlay.nonModal,',
        replace: '  policy: { ...Overlay.nonModal, focus: { contain: false, restore: false } },',
      },
    ],
    tests: [popupPage],
  },
  {
    name: 'a dismissed child falls to its next sibling, not the row that holds it',
    edits: [
      {
        file: '../src/list/view.ts',
        find: "dismiss: ['parent', 'next', 'previous', { part: 'add' }],",
        replace: "dismiss: ['next', 'previous', { part: 'add' }],",
      },
    ],
    tests: [listPage],
  },
  {
    name: 'an id is escaped for its colons only',
    edits: [
      {
        file: '../src/list/app.ts',
        find: 'Dom.focus(`[id="${CSS.escape(id)}"]`)',
        replace: "Dom.focus(`#${id.replaceAll(':', '\\\\:')}`)",
      },
    ],
    tests: [listPage],
  },
  {
    name: 'a list ignores prefers-reduced-motion',
    edits: [
      {
        file: '../src/list/mount.ts',
        find: '        resources: Motion.live,',
        replace: '',
      },
    ],
    tests: [listPage],
  },
  {
    name: 'two lists name their rows with the same ids',
    edits: [
      {
        file: '../src/list/app.ts',
        find: '`${list}:${id}:edit`',
        replace: '`list:${id}:edit`',
      },
    ],
    tests: [listPage],
  },
  {
    name: 'a Hidden removes every row that is leaving',
    edits: [
      {
        file: '../src/list/app.ts',
        find: 'items: items => items.filter(item => item.id !== id),',
        replace:
          "items: items => items.filter(item => model.presence[item.id]?.phase === 'shown'),",
      },
    ],
    tests: [unit],
  },
  {
    name: 'a dismiss starts no exit',
    edits: [
      {
        file: '../src/list/app.ts',
        find: 'Dismissed: ({ id }) => Presences.helpers.hide(id)(model),',
        replace: 'Dismissed: () => ({ model }),',
      },
    ],
    tests: [unit],
  },
  {
    name: 'a row drawn without its id reads as the row with the empty id',
    edits: [
      {
        file: '../src/list/view.ts',
        find: 'if (item?.id === undefined)',
        replace: "if (item?.id === undefined) return phaseOf(model, '')\n    if (false)",
      },
    ],
    tests: [views],
  },
  {
    name: 'Space on a row selects nothing',
    edits: [
      {
        file: '../src/sortable/app.ts',
        find: 'Selected: ({ id }) => Picked.helpers.activate(id)(model),',
        replace: 'Selected: () => ({ model }),',
      },
    ],
    tests: [unit],
  },
  {
    name: 'the results are built again for every option',
    edits: [
      {
        file: '../src/search/slots.ts',
        find: '  resultsByModel.set(model, items)',
        replace: '',
      },
    ],
    tests: [views],
  },
  {
    name: 'the rows are built again for every row',
    edits: [
      {
        file: '../src/sortable/view.ts',
        find: '  rowsByModel.set(model, items)',
        replace: '',
      },
    ],
    tests: [views],
  },
  {
    name: 'a result of another instance is picked',
    edits: [
      {
        file: '../src/search/app.ts',
        find: 'fruit => resultId(model.id, fruit) === id',
        replace: 'fruit => id.endsWith(`:${fruit}`)',
      },
    ],
    tests: [unit],
  },
  {
    name: 'a result the query no longer shows is picked',
    edits: [
      {
        file: '../src/search/app.ts',
        find: 'Array.findFirst(resultsOf(model),',
        replace: 'Array.findFirst(FRUITS,',
      },
    ],
    tests: [unit],
  },
  {
    name: 'a pick keeps the results open',
    edits: [
      {
        file: '../src/search/app.ts',
        find: "needle === '' || Option.isSome(model.picked)",
        replace: "needle === ''",
      },
    ],
    tests: [unit],
  },
  {
    name: 'a save resolves for the agent on the dispatch, not the answer',
    edits: [
      {
        file: '../src/save/agent.ts',
        find: 'correlate: (_request, result, { invocation }) => result.requestId === invocation.id,',
        replace: 'correlate: () => true,',
      },
    ],
    tests: [save],
  },
  {
    name: 'the writer refuses with no reason',
    edits: [
      {
        file: '../src/save/server.ts',
        find: "TitleRefused.make({ key: 'title', reason: 'A title is required.' })",
        replace: "TitleRefused.make({ key: 'title', reason: '' })",
      },
    ],
    tests: [save],
  },
  {
    name: 'a refused save forgets the writer reason',
    edits: [
      {
        file: '../src/save/app.ts',
        find: 'refusal => refusal.reason',
        replace: "() => ''",
      },
    ],
    tests: [save],
  },
]
