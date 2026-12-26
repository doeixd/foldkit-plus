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
    'const other = entry.mismatch(op)',
    'const other = Option.none<string>()',
  ),
  edit(
    'an implementation does not record what it was bound to',
    implementations,
    'call => differenceFrom(op, call),',
    '() => Option.none<string>(),',
  ),
  edit(
    "a derived operation's implementation does not record what it was bound to",
    derived,
    'call => differenceFrom(op, call),',
    '() => Option.none<string>(),',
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
    'checkOperation does not say its implementation is bound to another operation',
    checks,
    'if (misbound !== undefined && Option.isSome(misbound)) {',
    'if (false) {',
  ),
  edit(
    'override keeps the implementation the first table holds',
    '../src/implementationTableMake.ts',
    '[...entries, ...metaOf(changes, caller).entries]',
    '[...metaOf(changes, caller).entries, ...entries]',
  ),
  edit(
    'restrict keeps an implementation of another operation of the name',
    implementations,
    ' && Option.isNone(bindingDifference(op, wanted))',
    '',
  ),
  {
    // The two doors `Expr.evalResult` passes: the options it reads, and the node reader below them.
    name: 'a copied table answers',
    edits: [
      {
        file: '../src/optionReads.ts',
        find: '|| isAuthentic(kind, value)',
        replace: '|| isAuthentic(kind, value) || kind !== undefined',
      },
      {
        file: '../src/optionReads.ts',
        find: "isAuthentic('table', foreign) ?",
        replace: "isAuthentic('table', foreign) || foreign !== undefined ?",
      },
    ],
    tests,
  },
  edit(
    'Operation.implementations takes a record written by hand',
    implementations,
    "if (madeAs(item) !== 'binding') throw Node.unmadePart(caller, 'an implementation')",
    '',
  ),
]
