export default [
  {
    name: 'a module that reads a value by its Schema names a term',
    edits: [
      {
        file: '../src/placeSeen.ts',
        find: "import { sameItems } from './listItems.js'\n",
        replace:
          "import { sameItems } from './listItems.js'\nimport type { Node } from './nodeTree.js'\n",
      },
    ],
    tests: ['packages/metakit/test/import-graph.test.ts'],
  },
]
