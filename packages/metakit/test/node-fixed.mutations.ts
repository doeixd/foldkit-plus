/**
 * What a term's nodes hold, changed after the term is made:
 * `pnpm mutate packages/metakit/test/node-fixed.mutations.ts`.
 */
const fixed = ['packages/metakit/test/node-fixed.test.ts']
const cost = ['packages/metakit/test/node-fixed-cost.test.ts']
const tree = '../src/nodeTree.ts'
const literal = '../src/literalValue.ts'

const mutation = (name: string, file: string, find: string, replace: string, tests = fixed) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const copies = ['packages/metakit/test/prove-copies.test.ts']

export default [
  mutation(
    'an artifact is written of a node of another copy',
    '../src/artifactTable.ts',
    '    roots.forEach(ownNode)\n',
    '',
    ['packages/metakit/test/cross-copy.test.ts'],
  ),
  mutation(
    'the checker reads a node of another copy',
    '../src/abstract/state.ts',
    'this.collectTerms(ownNode(node))',
    'this.collectTerms(node)',
    copies,
  ),
  mutation(
    'the solver is asked about a node of another copy',
    '../src/prove/refute.ts',
    'goals: goals.map(ownNode)',
    'goals',
    copies,
  ),
  mutation(
    'a node can change once it is made',
    tree,
    "made('node', node)",
    "made('node', node, {})",
  ),
  mutation(
    'a list a node holds is the caller’s',
    '../src/nodeParts.ts',
    '? freeze(filled(part.length, each => item(own(part, each, at), at)))',
    '? (part.forEach(each => item(each, at)), part)',
  ),
  mutation(
    'a list in a list a node holds is the caller’s',
    tree,
    'reads: /* @__PURE__ */ option(/* @__PURE__ */ list(segments))',
    'reads: /* @__PURE__ */ option(/* @__PURE__ */ list(part => part))',
  ),
  mutation(
    'an option a node holds is the caller’s',
    '../src/nodeParts.ts',
    '? freeze(Option.some(item(given.held as A, at)))',
    '? (item(given.held as A, at), part)',
  ),
  mutation(
    'a list or an option a node holds can change',
    '../src/nodeParts.ts',
    '? freeze(filled(',
    '? (<L,>(held: L) => held)(filled(',
  ),
  mutation(
    'a path reads its parts twice',
    tree,
    'constructors.Path({ ...held, forms })',
    'constructors.Path({ ...parts, forms })',
  ),
  mutation(
    'a call reads its arguments twice',
    tree,
    'constructors.Call(taken(callParts, parts))',
    'constructors.Call((taken(callParts, parts), parts))',
  ),
  mutation(
    'an opaque body holds the caller’s places',
    tree,
    'constructors.Opaque(taken(opaqueParts, parts))',
    'constructors.Opaque((taken(opaqueParts, parts), parts))',
  ),
  mutation(
    'a fold reads its body twice',
    tree,
    'constructors.Rows(taken(rowsParts, parts))',
    'constructors.Rows((taken(rowsParts, parts), parts))',
  ),
  mutation(
    'a fold reads its source twice',
    tree,
    '  over,\n',
    "  over: part => (over(part, 'over'), part),\n",
  ),
  mutation(
    'the root a path descends from can change',
    tree,
    'freeze(taken({ at: segments, ast }, part, at))',
    'taken({ at: segments, ast }, part, at)',
  ),
  mutation(
    'what a rewrite gives can change',
    '../src/nodeWalks.ts',
    "cases: list(pair(text, given))(cases, 'cases')",
    'cases: cases.map(([value, then]) => [value, given(then)] as const)',
  ),
  mutation(
    'a rewrite that changes nothing gives a node of its own',
    '../src/nodeWalks.ts',
    'return moved ? finished',
    'return node !== undefined ? finished',
  ),
  mutation(
    'a choice reads its cases twice',
    tree,
    'constructors.Match(taken(matchParts, parts))',
    'constructors.Match((taken(matchParts, parts), parts))',
  ),
  mutation(
    'the source a rewrite gives a fold can change',
    '../src/nodeWalks.ts',
    'over: freeze<RowsOver>(',
    'over: ((given: RowsOver) => given)(',
  ),
  mutation(
    'a node held by another is recorded again',
    tree,
    'args: /* @__PURE__ */ list(ownNode)',
    "args: /* @__PURE__ */ list(held => made('node', ownNode(held)))",
    cost,
  ),
  mutation(
    'a literal holds the list it was given',
    literal,
    'copies.set(value, out)\n  depths.set(out, depth)\n  return out',
    'copies.set(value, out)\n  depths.set(out, depth)\n  return value',
  ),
  mutation('a copy a literal holds can change', literal, '  freeze(out)\n', ''),
  mutation(
    'a part a literal holds at several places is copied at each',
    literal,
    '  copies.set(value, out)\n',
    '  copies.set(value, undefined)\n',
  ),
  mutation('a literal fixed already is copied again', literal, '    made.add(out) //', '    //'),
  mutation(
    'what a literal holds is read again for the copy',
    literal,
    'put(out, key, part)',
    'put(out, key, typeof part === "object" ? part : descriptorOf(value, key)?.value)',
  ),
  mutation(
    'a literal a caller writes holds a date',
    literal,
    'copy(value, { outside })',
    'copy(value, held)',
  ),
  mutation(
    'a literal a caller writes holds a field no text names',
    literal,
    " ||\n      (outside !== undefined && typeof key !== 'string')",
    '',
  ),
  mutation(
    'a list of a class of its own is held as it is',
    literal,
    "|| list || typeof value === 'function'",
    "|| typeof value === 'function'",
  ),
  mutation(
    'a function is held as it is',
    literal,
    "|| list || typeof value === 'function'",
    '|| list',
  ),
  mutation(
    'an accessor or a hidden property is read',
    literal,
    "      read?.enumerable !== true ||\n      !hasOwn(read, 'value') ||\n",
    '',
  ),
  mutation(
    'a list with a hole is held',
    literal,
    '(list && key !== `${at}`)',
    '(list && key === undefined)',
  ),
  mutation(
    'a value that holds itself is walked until the stack ends',
    literal,
    'if (known === walk) refuse(',
    'if (known === null) refuse(',
  ),
  mutation(
    'a literal nests as deep as the stack holds',
    literal,
    'depth > MOST_NESTED',
    'depth > Infinity',
  ),
  mutation(
    'a part met before counts as no depth',
    literal,
    '1 + (depths.get(part as object) ?? 0)',
    '1',
  ),
  mutation(
    'an operator over scalars takes a list',
    tree,
    "if (value !== null && !['string', 'number', 'boolean'].includes(typeof value))",
    'if (value === undefined)',
  ),
  mutation(
    'an operator over scalars takes data that carries a term’s mark',
    '../src/ops/core.ts',
    '  refuseClaim(input)\n  if (isExpr(input)) return input.node\n',
    '  if (isExpr(input)) return input.node\n',
  ),
  mutation(
    'a term keeps a node nobody asked about',
    '../src/ops/core.ts',
    'wrapped(general, ownNode(node), own)',
    'wrapped(general, node, own)',
    ['packages/metakit/test/made-parts.test.ts'],
  ),
]
