const tests = ['packages/metakit/test/k31-lift-absent-child.test.ts']

const choice = `        : Node.If({
            cond: Node.Call({
              op: isNullOp,
              args: [
                Node.Path({
                  segments: ['state', ...path.segments],
                  ast: path.ast,
                  // \`state\` carries no Schema; the place's positions keep their forms.
                  ...(path.node.forms === undefined
                    ? {}
                    : { forms: Node.formsInserted(path.node, 0, 1) }),
                }),
              ],
            }),
            then: Node.Lit({ value: false }),
            otherwise: move(transition.when.node),
          }),`

export default [
  {
    name: "Transition.lift states the guard as 'and', which evaluates the child's guard over an absent child (#704)",
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: choice,
        replace: `        : Node.Call({
            op: andOp,
            args: [
              Node.Call({
                op: notOp,
                args: [
                  Node.Call({
                    op: isNullOp,
                    args: [Node.Path({ segments: ['state', ...path.segments], ast: path.ast })],
                  }),
                ],
              }),
              move(transition.when.node),
            ],
          }),`,
      },
      {
        file: '../src/transitionLift.ts',
        find: "import { wrap } from './ops/core.js'",
        replace:
          "import { andOp, notOp } from './ops/bool.js'\nimport { wrap } from './ops/core.js'",
      },
    ],
    tests,
  },
  {
    name: 'Transition.lift answers an absent child with true instead of false',
    edits: [
      {
        file: '../src/transitionLift.ts',
        find: '            then: Node.Lit({ value: false }),\n            otherwise: move(transition.when.node),',
        replace:
          '            then: Node.Lit({ value: true }),\n            otherwise: move(transition.when.node),',
      },
    ],
    tests,
  },
]
