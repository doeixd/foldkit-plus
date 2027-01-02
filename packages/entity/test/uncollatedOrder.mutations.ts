/**
 * An order over text with no declared collation is refused where the answer
 * depends on the order, and not where only membership is judged (#569):
 * `pnpm mutate packages/entity/test/uncollatedOrder.mutations.ts`.
 */
const tests = ['packages/entity/test/uncollatedOrder.test.ts']
const evaluate = '../src/evaluate.ts'
const rowOrder = '../src/rowOrder.ts'
const uncollated = '../src/uncollated.ts'

export default [
  {
    name: 'evaluate sorts text with no collation',
    edits: [
      {
        file: rowOrder,
        find: 'if (terms.length === 0) return [...rows]\n  checkCollated(terms, query)',
        replace: 'if (terms.length === 0) return [...rows]',
      },
    ],
    tests,
  },
  {
    name: 'compareRows compares text with no collation',
    edits: [
      {
        file: rowOrder,
        find: '  checkCollated(terms, query)\n  checkTerms(terms, query)\n  checkTermsGiven',
        replace: '  checkTerms(terms, query)\n  checkTermsGiven',
      },
    ],
    tests,
  },
  {
    // The remote tests judge a pending row's membership under a body ordered by such text.
    name: 'evaluateEach refuses an order that no membership depends on',
    edits: [
      {
        file: evaluate,
        find: '  checkTerms(terms, body.entity.name)\n  checkQuery(',
        replace:
          "  checkTerms(terms, body.entity.name)\n  if (terms.some(term => Option.isSome(uncollatedText(term)))) throw new QueryEvaluateError('uncollated')\n  checkQuery(",
      },
      {
        file: evaluate,
        find: "import { byTerms, checkKeys, checkTerms, keysOf, ordered } from './rowOrder.js'",
        replace:
          "import { byTerms, checkKeys, checkTerms, keysOf, ordered } from './rowOrder.js'\nimport { uncollatedText } from './uncollated.js'",
      },
    ],
    tests: [
      ...tests,
      'packages/remote/test/pendingPlacement.test.ts',
      'packages/remote/test/reachImpact.test.ts',
    ],
  },
  {
    name: 'a declared collation does not answer for the term',
    edits: [
      {
        file: uncollated,
        find: 'Option.isNone(orderTerm.collation) &&',
        replace: 'true &&',
      },
    ],
    tests,
  },
  {
    name: 'a Date is called text',
    edits: [
      {
        file: uncollated,
        find: 'if (present.some(SchemaShape.isText)) return Option.none()',
        replace: 'if (present.length > 0) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a number needs a collation',
    edits: [
      {
        file: uncollated,
        find: '!ordersIntrinsically(Schema.toEncoded(field.schema).ast)',
        replace: 'true',
      },
    ],
    tests,
  },
]
