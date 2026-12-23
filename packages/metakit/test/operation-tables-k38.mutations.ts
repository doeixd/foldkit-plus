const foreignCall = '../src/ops/foreignCall.ts'
const implementations = '../src/operationImplementations.ts'
const derived = '../src/operationDerived.ts'
const sql = '../src/operationSql.ts'
const language = '../src/language.ts'
const languageReadiness = '../src/languageReadiness.ts'
const languageSql = '../src/language/sql.ts'
const checks = '../src/operationChecks.ts'
const tests = ['packages/metakit/test/operation-tables-k38.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'evaluation runs an implementation bound to another operation of the name',
    foreignCall,
    '? apply(resolved.mismatch, resolved.identity, [op])',
    '? Option.none<string>()',
  ),
  edit(
    'evaluation lets a plain-record entry serve a second operation of the same name',
    foreignCall,
    ': plainMismatch(resolved.identity, op)',
    ': Option.none<string>()',
  ),
  edit(
    'a plain-record entry does not record its first operation',
    foreignCall,
    'plainBindings.set(implementation, op)',
    'void op',
  ),
  {
    ...edit(
      'a bare ForeignOp matches any other descriptor in a plain record',
      foreignCall,
      "      ? Option.none()\n      : Option.some('its signature differs')",
      '      ? Option.none()\n      : Option.none()',
    ),
    survives: 'no call holds a descriptor without Schemas: only Operation.define makes one',
  },
  {
    ...edit(
      'a bare ForeignOp is accepted after a typed operation',
      foreignCall,
      "return Option.some('it declares no Schemas')",
      'return Option.none()',
    ),
    survives: 'no call holds a descriptor without Schemas: only Operation.define makes one',
  },
  edit(
    'an implementation does not record what it was bound to',
    implementations,
    'mismatch: call => differenceFrom(op, call),',
    '',
  ),
  edit(
    "a derived operation's implementation does not record what it was bound to",
    derived,
    'mismatch: call => differenceFrom(op, call),',
    '',
  ),
  edit('any Schema stands for any other', implementations, 'a === b || a.ast === b.ast', 'true'),
  edit(
    'argument Schemas are not compared',
    implementations,
    'if (arg !== -1) return',
    'if (false) return',
  ),
  edit(
    'result Schemas are not compared',
    implementations,
    "if (!sameSchema(op.result, descriptor.result)) return Option.some('its result is another Schema')",
    '',
  ),
  edit(
    'null rules are not compared',
    implementations,
    "if (op.nulls !== descriptor.nulls) return Option.some('its null rule differs')",
    '',
  ),
  edit(
    'definitions are not compared',
    implementations,
    "if (op.definition !== descriptor.definition) return Option.some('its definition differs')",
    '',
  ),
  edit(
    'arities are not compared',
    implementations,
    'if (op.args.length !== descriptor.args.length) {',
    'if (false) {',
  ),
  edit(
    "a generic's binding serves any operation of its id",
    implementations,
    'if (of === generic) return Option.none()',
    'return Option.none()',
  ),
  edit(
    'two bindings of one name are refused without saying how they differ',
    implementations,
    'Option.match(bindingDifference(a, b), {',
    'Option.match(Option.none<string>(), {',
  ),
  edit(
    'a lowering declared for another operation of the name is emitted',
    sql,
    'return Option.match(differenceFrom(entry.op, op), {',
    'return Option.match(Option.none<string>(), {',
  ),
  edit(
    'Language.complete passes a table bound to another operation of the name',
    language,
    'const how = entry.mismatch(op.descriptor)',
    'const how = Option.none<string>()',
  ),
  edit(
    'Language.complete passes an unbound plain-record entry',
    language,
    `    if (entry.mismatch === undefined) {
      misbound.push(
        \`"\${key}" as \${signatureText(op)} (not bound to an operation; use Operation.implement)\`,
      )
      continue
    }
    const how = entry.mismatch(op.descriptor)`,
    '    const how = entry.mismatch?.(op.descriptor) ?? Option.none<string>()',
  ),
  edit(
    'Language.make takes a default lowering declared for another operation of the name',
    language,
    'const how = lowered === undefined ? Option.none() : differenceFrom(lowered.op, op.descriptor)',
    'const how = Option.none<string>()',
  ),
  edit(
    "Language.make's refusal does not name both signatures",
    language,
    "a === b ? '' : `, as",
    "true ? '' : `, as",
  ),
  edit(
    "the language's SQL check takes a lowering declared for another operation of the name",
    languageSql,
    'if (Option.isSome(how)) {',
    'if (false) {',
  ),
  edit(
    'Language.readiness accepts a SQL lowering declared for another operation of the name',
    languageReadiness,
    'const how = differenceFrom(entry.op, op)',
    'const how = Option.none<string>()',
  ),
  edit(
    'Language.readiness accepts a JS implementation bound to another operation of the name',
    languageReadiness,
    'const how = entry.mismatch(op)',
    'const how = Option.none<string>()',
  ),
  edit(
    'Language.readiness accepts an unbound plain-record JS implementation',
    languageReadiness,
    `          if (entry.mismatch === undefined) {
            unsupported.push({
              path: at,
              kind: 'missing-foreign',
              detail: \`JS implementation for "\${key}" is not bound to an operation; use Operation.implement\`,
            })
            return
          }
          const how = entry.mismatch(op)`,
    '          const how = entry.mismatch?.(op) ?? Option.none<string>()',
  ),
  edit(
    'checkOperation does not say its implementation is bound to another operation',
    checks,
    'if (misbound !== undefined && Option.isSome(misbound)) {',
    'if (false) {',
  ),
]
