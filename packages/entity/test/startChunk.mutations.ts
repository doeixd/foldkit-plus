/**
 * A lazy route's code put back in a module a page runs at start:
 * `pnpm mutate packages/entity/test/startChunk.mutations.ts`.
 */
const tests = ['packages/entity/test/startChunk.test.ts']

export default [
  {
    // As it was: `Expr.operator` beside `makeOperator`, which the kernel's operators run at start.
    name: 'a primitive operator is registered from the module that makes the kernel operators',
    edits: [
      {
        file: '../src/expr/exprMembers.ts',
        find: "export { operator } from './defineOperator.js'",
        replace: "export { operator } from './operator.js'",
      },
      {
        file: '../src/expr/operator.ts',
        find: "import { show } from './show.js'",
        replace:
          "import { show } from './show.js'\nimport * as Operation from '@doeixd/metakit/operation'\nexport const operator = (id: string, options: OperatorOptions) => {\n  void Operation.define\n  return makeOperator(id, options)\n}",
      },
    ],
    tests,
  },
  {
    // As it was: `Entity.sets` defined in `Entity.define`'s module.
    name: "Entity.sets is defined in Entity.define's module",
    edits: [
      {
        file: '../src/entity.ts',
        find: "export { sets } from './sets.js'",
        replace:
          "import { checkedSet } from './sets.js'\nexport const sets = (values: object, options: { readonly on: 'create' | 'write' }) => (entity: AnyEntity) => {\n  for (const [key, value] of Object.entries(values)) checkedSet(entity, key, value, options.on)\n  return entity\n}",
      },
    ],
    tests,
  },
]
