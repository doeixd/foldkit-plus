/**
 * The drawn order, broken one piece at a time:
 * `pnpm mutate examples/cloudflare/test/order.mutations.ts`
 *
 * The D1 order is asserted in `cloudflare.test.ts`; these run only the
 * drawn order's tests.
 */
const tests = ['examples/cloudflare/test/order.test.ts']

export default [
  {
    name: 'text is compared as UTF-16 units',
    edits: [
      {
        file: '../../../packages/entity/src/rowOrder.ts',
        find: 'return fold\n      ? Str.byCodePoint(Collation.foldAscii(left), Collation.foldAscii(right))\n      : Str.byCodePoint(left, right)',
        replace: 'return left < right ? -1 : left > right ? 1 : 0',
      },
    ],
    tests,
  },
  {
    name: 'a title said to fold case, which D1 does not',
    edits: [
      {
        file: '../src/domain.ts',
        find: 'Entity.annotateMembers({ title: Collation.of(Collation.binary) }),',
        replace: 'Entity.annotateMembers({ title: Collation.of(Collation.asciiFold) }),',
      },
    ],
    tests,
  },
  {
    name: 'title is not the order',
    edits: [
      {
        file: '../src/operations.ts',
        find: 'Query.orderBy(Order.asc(Todo.fields.title))',
        replace: 'Query.orderBy(Order.asc(Todo.fields.id))',
      },
    ],
    tests,
  },
  {
    name: 'id does not break a tie',
    edits: [
      {
        file: '../../../packages/entity/src/expr/query.ts',
        find: 'return endsOnId ? terms : [...terms, idTermOf(self.entity)]',
        replace: 'return terms',
      },
    ],
    tests,
  },
]
