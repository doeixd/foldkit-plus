/**
 * Mutation specification for the 2026-12-06 expression core review fixes
 * (`docs/design/metakit/probes/core-review-expr-2026-12-06.md`).
 * Run in one command:
 *   pnpm mutate packages/metakit/test/expr-core-review.mutations.ts
 */
const tests = ['packages/metakit/test/expr-core-review.test.ts']

const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  extraTests: ReadonlyArray<string> = [],
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [...tests, ...extraTests],
})

export default [
  // H1 & H9: Held-value boundary in nodeText.ts and setHeld.ts
  mutation(
    'H1: textIdentity skips HeldList (Keyed)',
    'nodeText.ts',
    `  const list = isReadableHeldList(value)
    ? value.toArray()
    : Array.isArray(value)
      ? value
      : undefined`,
    `  const list = Array.isArray(value) ? value : undefined`,
  ),
  mutation(
    'H1: refusedForEqualityInner skips HeldList (Keyed)',
    'nodeText.ts',
    '  const rows = isReadableHeldList(value) ? value.toArray() : value',
    '  const rows = value',
  ),
  mutation(
    'H9: canonicalSetFrom drops wellFormed/textIdentity normalization on set elements',
    'nodeText.ts',
    '    items.push(textIdentityInner(item, seen, memo))',
    '    items.push(item)',
  ),
  mutation(
    'H9: compareValues returns 0 for plain objects (leaking JS Set insertion order)',
    'nodeText.ts',
    `  if (isPlainObject(a) && isPlainObject(b)) {
    const comparison = { left: a, right: b, parent }
    const ka = Object.keys(a).sort(byCodePoint)`,
    `  if (false && isPlainObject(a) && isPlainObject(b)) {
    const comparison = { left: a, right: b, parent }
    const ka = Object.keys(a).sort(byCodePoint)`,
  ),
  mutation(
    'H9: hold plan ignores Array(StructWithSet)',
    'writeHoldsOf.ts',
    `    if (SchemaAST.isArrays(member)) {
      arrayMemberCount++
      const arrPlan = arrayPlanOf(member, nextAncestors)
      if (Option.isSome(arrPlan)) listLikeMembers.push(arrPlan.value)
      continue
    }`,
    `    if (false && SchemaAST.isArrays(member)) {
      arrayMemberCount++
      const arrPlan = arrayPlanOf(member, nextAncestors)
      if (Option.isSome(arrPlan)) listLikeMembers.push(arrPlan.value)
      continue
    }`,
  ),
  // H2: Node.prefix preserves PathNode.set and unwraps Option for Opaque
  mutation(
    'H2: Node.prefix drops PathNode.set',
    'nodePaths.ts',
    `            ...(path.set === undefined ? {} : { set: path.set }),`,
    ``,
  ),
  mutation(
    'H2: Node.prefix Opaque fails to unwrap Option via readHeldPath',
    'nodePaths.ts',
    '              const sub = readHeldPath(env, segments)',
    '              const sub = segments.reduce<unknown>((cur, seg) => (cur && typeof cur === "object" ? (cur as Record<string, unknown>)[seg] : null), env)',
  ),
  // H3: Held-value hooks survive Rec.get, Arr.at, Arr.find, Option(Array), Arr.keep
  mutation(
    'H3: Rec.get skips readHeld on returned field',
    'ops/recGet.ts',
    '    return readHeld(raw)',
    '    return raw === undefined ? null : raw',
  ),
  mutation(
    'H3: Arr.at skips readHeld on returned element',
    'ops/arrAt.ts',
    '    return readHeld(element)',
    '    return element === undefined ? null : element',
  ),
  mutation(
    'H3/M5: evalNode find fold skips readHeld on returned element',
    'ops/eval.ts',
    `      return rows.fold.id === 'find' && Option.isNone(rows.value) && !Node.isRefusal(result)
        ? readHeld(result)
        : result`,
    `      return result`,
  ),
  mutation(
    'H3: elementAst drops Option unwrap on list Path',
    'ops/arr.ts',
    `    const inner = Path.optionInner(ast)
    if (Option.isSome(inner)) return arrays(inner.value)`,
    ``,
  ),
  mutation(
    'H3: keyDeclarationOfNode drops unwrapKeyedSource for Arr.keep',
    'ops/arrKeyed.ts',
    `  if (Node.$is('Rows')(node)) {
    return (node.fold.id === 'keep' || node.fold.id === 'patch') &&
      Node.RowsOver.$is('List')(node.over)
      ? unwrapKeyedSource(node.over.list)
      : node
  }`,
    ``,
  ),
  // H4: ops/reads.ts separates list bases from auxiliary condition reads
  mutation(
    'H4: visitListSource attaches element suffix to If.cond instead of emitting top-level',
    'ops/reads.ts',
    '        visit(cond, onAux)',
    '        visit(cond, onBase)',
  ),
  mutation(
    'H4: visitListSource drops Rows(keep) base propagation',
    'ops/reads.ts',
    `        if (inner.fold.id !== 'keep' && inner.fold.id !== 'patch') return`,
    `        return`,
  ),
  // H5: Refusal-before-null and unsafe-integer reason on time.*, set.*, arr.has/include/exclude/move
  mutation(
    'H5: time.addDays omits notFinite refusal screen',
    'ops/time.ts',
    `  refuses: notFinite('time.addDays'),`,
    ``,
  ),
  mutation(
    'H5: time.* reports ill-typed instead of unsafe-integer on unsafe integers',
    'ops/time.ts',
    `      reason: 'unsafe-integer',
      at: id,
      detail: \`the operand \${value} is past ±(2^53−1)\`,`,
    `      reason: 'ill-typed',
      at: id,
      detail: \`the operand \${value} is past ±(2^53−1)\`,`,
  ),
  mutation(
    'H5: set.union omits non-finite refusal screen before null',
    'ops/set.ts',
    '    refusedForSet(id, value)',
    '    Node.holdsNul([value]) ? Node.unportable(id) : undefined',
  ),
  mutation(
    'H5: arr.include/exclude skip refusedForSet before null check',
    'ops/arrOps.ts',
    `    const screened = refusedForSet(id, list) ?? refusedForSet(id, raw)
    if (screened !== undefined) return screened`,
    ``,
  ),
  // H6: Path.set rejects writing Option leaf under ancestor Option
  mutation(
    'H6: Path.set skips ancestor Option check when leaf is also Option',
    'path.ts',
    '  if (logical) {',
    '  if (logical && !option) {',
  ),
  // H7: Rec.with/pick/merge omit absent Schema.optionalKey fields
  mutation(
    'H7: rec.make materializes absent optionalKey as null',
    'ops/rec.ts',
    '      if (omitNull === true && value === null) continue',
    '',
  ),
  // H10: Key.decodeSegments preserves __proto__ own property
  mutation(
    'H10: keyCodec unflatten assigns tree[prop.name] instead of Object.defineProperty',
    'keyCodec.ts',
    `      Object.defineProperty(tree, prop.name, {
        value: part,
        enumerable: true,
        writable: true,
        configurable: true,
      })`,
    `      tree[prop.name] = part`,
  ),
  // H11: For.* over nullable tuple guards null source
  mutation(
    'H11: For.* drops null guard on nullable tuple Path',
    'ops/forSource.ts',
    `      nullableSource: absenceOf(node.ast.value).mayBeAbsent ? Option.some(node) : Option.none(),`,
    `      nullableSource: Option.none(),`,
  ),
  // H12: Num.toInt(0) and Num.abs symmetry
  mutation(
    'H12: Num.toInt(scale: 0) bypasses divOp refusal checks',
    'ops/divRem.ts',
    `  checkScale('Num.toInt', options.scale)
  return call(divOp, [value, 10 ** options.scale, options.rounding, 'refuse'])`,
    `  checkScale('Num.toInt', options.scale)
  return options.scale === 0 ? (value as never) : call(divOp, [value, 10 ** options.scale, options.rounding, 'refuse'])`,
  ),
  mutation(
    'H12: Num.abs skips mul(value, 1) on non-negative branch',
    'ops/num.ts',
    '      otherwise: mul(value, 1).node,',
    '      otherwise: toNode(value),',
  ),
  // H13: Build.call accepts rec.make and arr.append record forms
  mutation(
    'H13: Build.call ignores recordFormExpected for rec.make/arr.append',
    'ops/arity.ts',
    '    const recordExpected = recordFormExpected(op, args)',
    '    const recordExpected = undefined',
  ),
  // M1: Bool.and/or type-check before absorbing
  mutation(
    'M1: kleene checks decided before non-boolean ill-typed check',
    'ops/bool.ts',
    `    const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')
    if (other >= 0) return Node.illTyped(id, 'a boolean', args[other])
    if (args.includes(decided)) return decided`,
    `    if (args.includes(decided)) return decided
    const other = args.findIndex(arg => arg !== null && typeof arg !== 'boolean')
    if (other >= 0) return Node.illTyped(id, 'a boolean', args[other])`,
  ),
  // M2: Key.admit nested unions + Key.by duplicate field + refusal reasons
  mutation(
    'M2: Key.admit scalarKind does not flatten nested unions',
    'keyAdmission.ts',
    `  if (SchemaAST.isUnion(ast)) {
    if (ast.types.length === 0) return undefined
    const kinds = new Set(ast.types.map(member => scalarKind(member, seen)))
    if (kinds.size !== 1 || kinds.has(undefined)) return undefined
    return [...kinds][0]
  }`,
    ``,
  ),
  mutation(
    'M2: Key.by allows duplicate fields',
    'key.ts',
    `        if (seen.has(field)) throw new Error(\`[metakit] Key.by: duplicate field "\${field}"\`)`,
    ``,
  ),
  mutation(
    'M2: Key.by rowKey omits refusedForEquality before illTyped',
    'key.ts',
    `          Node.refusedForEquality('keyed', key) ??\n`,
    ``,
  ),
  // M3: Expr.matchOrElse rejects colliding lone-surrogate case labels
  mutation(
    'M3: caseProblem deduplicates raw labels instead of wellFormed labels',
    'exprMatch.ts',
    '  const normalized = keys.map(Node.wellFormed)',
    '  const normalized = keys',
  ),
  // M4: Expr.lit rejects sparse arrays
  mutation(
    'M4: outsideDomain accepts sparse arrays with holes',
    'ops/core.ts',
    `    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) return true
    }`,
    ``,
  ),
  // M5: -0 and lone-surrogate normalization in Lit, Sets.include, applyForeign
  mutation(
    'M5: evalNode Lit leaks -0',
    'ops/eval.ts',
    '    Lit: ({ value }) => valueOf(value),',
    '    Lit: ({ value }) => (value === undefined ? null : value),',
  ),
  mutation(
    'M5: arr.include fast path slices raw list instead of normalized seen',
    'ops/arrOps.ts',
    '        return found ? (normalized ? list : seen) : [...seen.slice(0, at), value, ...seen.slice(at)]',
    '        return found ? list : [...list.slice(0, at), value, ...list.slice(at)]',
  ),
  mutation(
    'M5: applyForeign leaks -0 result',
    'ops/foreignCall.ts',
    '    return Node.holdsNul([result]) ? Node.unportable(op.id) : Object.is(result, -0) ? 0 : result',
    '    return Node.holdsNul([result]) ? Node.unportable(op.id) : result',
  ),
  // M6: arr.at index screening + arr.move unsafe-integer toIndex
  mutation(
    'M6: arr.at screens all args with badIndex instead of index === 1',
    'ops/arrAt.ts',
    `  refuses: (value, index) => (index === 1 ? badIndex('arr.at', value) : undefined),`,
    `  refuses: value => badIndex('arr.at', value),`,
  ),
  mutation(
    'M6: arr.move accepts unsafe integer toIndex',
    'ops/arrOps.ts',
    `      if (Number.isInteger(toIndex) && !Number.isSafeInteger(toIndex)) {
        return new Node.Refusal({
          reason: 'unsafe-integer',
          at: 'arr.move',
          detail: \`index \${toIndex} is outside ±(2^53−1)\`,
        })
      }`,
    ``,
  ),
  // M7: applyForeign propagates argument refusal before unsupported
  mutation(
    'M7: applyForeign checks unsupported before argument refusal',
    'ops/foreignCall.ts',
    `  // Refusals always propagate before implementation lookup and argument Schema checks, even for \`nulls: 'own'\`.
  const refused = args.find(Node.isRefusal)
  if (refused !== undefined) return refused
  const name = Node.foreignName(op)
  const implementation =
    implementations != null &&
    typeof implementations === 'object' &&
    Object.hasOwn(implementations, name)
      ? implementations[name]
      : undefined
  if (implementation === undefined) return Node.unsupported(op)`,
    `  const name = Node.foreignName(op)
  const implementation =
    implementations != null &&
    typeof implementations === 'object' &&
    Object.hasOwn(implementations, name)
      ? implementations[name]
      : undefined
  if (implementation === undefined) return Node.unsupported(op)
  const refused = args.find(Node.isRefusal)
  if (refused !== undefined) return refused`,
  ),
  // M8: Path.get null vs Option.none() + Rec.with on Arr.at/Expr.when
  mutation(
    'M8: readAt returns Option.none() instead of Option.some(null) through null on logical path',
    'path.ts',
    '    if (current === null || current === undefined) return Option.some(null)',
    '',
  ),
  mutation(
    'M8: Rec.with refuses derived record expressions (Arr.at / Expr.when)',
    'ops/rec.ts',
    `    const resolved = schemaOf(record)
    if (Option.isNone(resolved)) {
      throw new Error(\`[metakit] \${caller}: expected a struct path or record expression\`)
    }`,
    `    throw new Error(\`[metakit] \${caller}: expected a struct path or record expression\`)
    const resolved = schemaOf(record)
    if (Option.isNone(resolved)) {
      throw new Error(\`[metakit] \${caller}: expected a struct path or record expression\`)
    }`,
  ),
  // M9: Facts.isIntegerTerm unwraps Schema.Option
  mutation(
    'M9: isIntAst omits optionInner unwrap',
    'schemaAdmits.ts',
    `  const inner = optionInner(ast)
  if (Option.isSome(inner)) return present(inner.value)`,
    ``,
  ),
  // M10: str.endsWithOp declares total: { over: 'text' }
  mutation(
    'M10: str.endsWithOp omits total: { over: "text" }',
    'ops/str.ts',
    `  evaluate: textual('str.endsWith', ([text, part]) => text!.endsWith(part!)),
  properties: {},
  total: { over: 'text' },`,
    `  evaluate: textual('str.endsWith', ([text, part]) => text!.endsWith(part!)),
  properties: {},`,
  ),
  // L2: Address.make normalizes -0
  mutation(
    'L2: Address.make skips normalized(keys)',
    'address.ts',
    '  return build(shape, normalized(keys) as KeysOf<Steps>, jsonKeys)',
    '  return build(shape, keys, jsonKeys)',
  ),
]
