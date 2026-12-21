/**
 * The lean judge (`src/ops/judge.ts`) broken rule by rule: each must part
 * from what partial evaluation leaves, and the differential must say so:
 *   `pnpm mutate packages/metakit/test/lean-judge.mutations.ts`
 *
 * The laws themselves (`src/ops/laws.ts`) are not broken here: both readers
 * apply them, so breaking one moves both, and the property and partial
 * evaluation tests hold them.
 */
const judge = '../src/ops/judge.ts'

// The open-term summary the judge reads (`view`, `openCall`) lives in `ops/leftover.ts`.
const leftover = '../src/ops/leftover.ts'

const tests = [
  'packages/metakit/test/lean-judge.differential.test.ts',
  'packages/entity/test/leanJudge.differential.test.ts',
]

const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: judge, find, replace }],
  tests,
})

const inLeftover = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: leftover, find, replace }],
  tests,
})

export default [
  inLeftover(
    'two reads of one path are taken as two terms',
    'Node.key(left.path) === Node.key(right.path)',
    'false',
  ),
  inLeftover(
    'two calls of one operation on one argument are taken as two terms',
    'left.unary.id === right.unary.id &&',
    'false &&',
  ),
  inLeftover(
    'what is left is taken to be refusable whatever its Schema says',
    'cannotRefuse: judged => (isLeftover(judged) ? judged.cannotRefuse : admitted(judged)),',
    'cannotRefuse: judged => (isLeftover(judged) ? false : admitted(judged)),',
  ),
  inLeftover(
    'a read left over is not shown as a read',
    'isRead: judged => isLeftover(judged) && judged.path !== undefined,',
    'isRead: () => false,',
  ),
  inLeftover(
    'a read left over is taken to hold no NUL text whatever its Schema',
    '? judged.path !== undefined && isPortableRead(judged.path)',
    '? judged.path !== undefined',
  ),
  inLeftover(
    'a call of one argument left over is not shown as one',
    'unary: judged => (isLeftover(judged) ? judged.unary : undefined),',
    'unary: () => undefined,',
  ),
  inLeftover(
    'a call left over has no kind',
    'callKind(op, args.map(kindOfJudged)),',
    'Option.none(),',
  ),
  inLeftover(
    'a call left over is never shown unrefused',
    'callKind(op, args.map(kindOfJudged)),\n    unrefused,',
    'callKind(op, args.map(kindOfJudged)),\n    false,',
  ),
  inLeftover(
    'a foreign call left over with no implementation is not named',
    'Node.isForeign(op) && foreignEntry(foreign, Node.foreignName(op)) === undefined\n      ? op\n      : unsupportedIn(args),',
    'unsupportedIn(args),',
  ),
  mutation(
    'a read left over is refusable whatever its Schema',
    `                kindOf(path),
                cannotRefuse(path),`,
    `                kindOf(path),
                false,`,
  ),
  mutation(
    'an opaque term left over is not marked',
    `          Option.map(opaque.reads, list => list.map(segments => ({ segments }))),
          true,`,
    `          Option.map(opaque.reads, list => list.map(segments => ({ segments }))),
          false,`,
  ),
  mutation(
    'a strict call beside a known null is not folded',
    'if (nullBesideUnrefused(view, op, judged)) return null',
    '',
  ),
  mutation(
    'a call a fold rewrites to is taken as the operand',
    '        return openCall(made.call, callArgs, snapForeign, snapPolicy)',
    '        return made.operand',
  ),
  mutation(
    'a body left over reads its element unexpanded',
    'readsOfRows(kept, from, read),',
    'read,',
  ),
  mutation(
    'an unsupported call is named before an opaque term',
    'const verdict = judged.opaque',
    'const verdict = judged.opaque && unsupported === undefined',
  ),
  mutation(
    'a path read twice is named twice',
    'return [...new Map(paths.map(segments => [JSON.stringify(segments), segments])).values()]',
    'return paths',
  ),
  mutation(
    'a list operand written through its Schema is taken by its value, as residualize does not (5b3de98f6)',
    '          ? [leftoverOfNode(args[0]!, snapForeign), ...parts.slice(1)]',
    '          ? parts',
  ),
  mutation('a kept operand reads nothing', '    readsOfTerm(node),\n', '    Option.some([]),\n'),
]
