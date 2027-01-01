const edit = (name: string, find: string, replace: string, file = '../src/stateCopyClass.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-class-snapshot.test.ts'],
})

export default [
  edit(
    'accept an inherited optional class field',
    '!Object.hasOwn(rebuilt, name) && name in rebuilt',
    'false',
    './spec/held.ts',
  ),
  edit(
    'let an undeclared field preempt an earlier class accessor',
    'const fields = Object.fromEntries(keys.map(key => [key, child(value, key, owner)]))',
    'for (const name of keys) checkClassKey(owner, name)\n        const fields = Object.fromEntries(keys.map(key => [key, child(value, key, owner)]))',
    './spec/held.ts',
  ),
  edit(
    'check class membership before the descriptor at the same key',
    'const entry = observe(() => Object.getOwnPropertyDescriptor(value, key))',
    'if (owner) checkClassKey(owner, key)\n    const entry = observe(() => Object.getOwnPropertyDescriptor(value, key))',
    './spec/held.ts',
  ),
  edit(
    'treat absence as a competing class maker',
    '      ast => !SchemaAST.isNull(ast) && !SchemaAST.isUndefined(ast),',
    '      () => true,',
    './spec/held.ts',
  ),
  edit(
    'trust every own field a class constructor reproduces',
    'if (Option.isNone(fieldOf(owner, key)))',
    'if (false)',
    './spec/held.ts',
  ),
  edit(
    'a struct parameter suffices for independent class reconstruction',
    "if (typeof maker?.value !== 'function') return Option.none()",
    '',
    './spec/classes.ts',
  ),
  edit(
    'accept a matching identifier without checking the declared prototype',
    'if (Object.getPrototypeOf(result) !== prototype)',
    'if (false)',
    './spec/classes.ts',
  ),
  edit(
    'skip field predicates when making a class in the comparison',
    'schema.makeEffect(fields)',
    'schema.makeEffect(fields, { disableChecks: true })',
    './spec/classes.ts',
  ),
  edit(
    'ignore fields lost or changed during independent reconstruction',
    'if (Reflect.ownKeys(result).length !== keys.length || !keys.every(preserved))',
    'if (false)',
    './spec/classes.ts',
  ),
  edit(
    'reuse a cached class under a different declaration',
    'if (required !== undefined && required !== declarationAtPath())',
    'if (false)',
    './spec/held.ts',
  ),
  edit(
    'forget that a cached child made its container depend on a class',
    'if (required !== undefined) classUses++',
    '',
    './spec/held.ts',
  ),
  edit(
    'flatten the independent class edit to a record',
    '  return rebuildClass(declaration, proto, fields)\n}',
    '  return fields\n}',
    './spec/held.ts',
  ),
  edit(
    'hand the comparison fields to the class maker',
    'decodedBy(decode, { ...input })',
    'decodedBy(decode, input)',
  ),
  edit(
    'let the class maker rewrite a requested field',
    'preserves(next, fields, ownKeys(fields), error, declares)',
    'true',
  ),
  edit(
    'forget how a class field stores absence',
    "if (only.kind === 'record') return planIn(only.record)",
    "if (only.kind === 'record' && !only.instance) return planIn(only.record)",
    '../src/writeHoldsOf.ts',
  ),
  edit(
    'enumerate the caller’s class twice',
    'const own = shape.ownKeys(value)',
    'shape.ownKeys(value)\n  const own = shape.ownKeys(value)',
  ),
  edit(
    'trust a class its place does not declare',
    'if (form === undefined) return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)',
    'if (form === undefined) return value',
  ),
  edit(
    'refuse a declared subclass when its ancestor appears first',
    'if (each.proto === proto) form = each',
    'if (each.proto === proto && ancestor === undefined) form = each',
  ),
  edit(
    'rebuild the class from the live field instead of its copy',
    'put(input, key, part)',
    'put(input, key, descriptor.value)',
  ),
  edit(
    'flatten a class to a record on a field write',
    'return editRecord(base, key, nextChild)',
    'return { ...base, [key]: nextChild }',
    '../src/pathStore.ts',
  ),
]
