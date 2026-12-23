const tests = ['packages/metakit/test/abstract-policy-review-fixes.test.ts']

export default [
  {
    name: 'Policy H1: textTest skips isText check on plain Schema.String',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `    const members = membersDroppingChecks(ast)
    if (members.length === 0 || !members.every(isText)) {
      return CheckMeaning.Refused({
        id,
        reason: \`\${id}: requires NUL-free text (Text.schema); plain Schema.String admits NUL characters that str.* refuses\`,
      })
    }`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Policy H1: codePointCheck skips isText check on plain Schema.String',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `    const members = membersDroppingChecks(ast)
    if (members.length === 0 || !members.every(isText)) {
      return CheckMeaning.Refused({
        id,
        reason: \`\${id}: requires NUL-free text (Text.schema); plain Schema.String admits NUL characters that str.len refuses\`,
      })
    }`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H1: fitsAt struct copy takes a null source for a root that holds no absence',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: "  if (absenceOf(whole.ast).nullWrite === 'refused' && !state.hasValue(value)) {",
        replace: '  if (false && !state.hasValue(value)) {',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H2: fitsAt struct copy skips nested empty structs',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: "      (info.kind !== 'struct' || !hasChild(info)) &&",
        replace: "      info.kind !== 'struct' &&",
      },
    ],
    tests,
  },
  {
    name: 'Abstract H3: matchMember ignores missing required non-literal fields',
    edits: [
      {
        file: '../src/abstract/recordFits.ts',
        find: '          if (!givenNames.has(name)) return false',
        replace: '          if (!givenNames.has(name) && SchemaAST.isLiteral(type)) return false',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H4: recordFits ignores option field spec flag',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '        if (option && !targetAbsence.isOption) {',
        replace: '        if (false && option && !targetAbsence.isOption) {',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H4: recordFits ignores FieldHoldKey compatibility',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '        if (hold !== undefined && !holdCompatible(hold, info.ast)) {',
        replace: '        if (false && hold !== undefined && !holdCompatible(hold, info.ast)) {',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H4: recordFits ignores omitNull field spec flag',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '        if (omitNull && !targetAbsence.forms.omitted && !state.hasValue(field)) {',
        replace:
          '        if (false && omitNull && !targetAbsence.forms.omitted && !state.hasValue(field)) {',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H5: collectFields drops wrapper checks on directOption',
    edits: [
      {
        file: '../src/abstract/fields.ts',
        find: '    segments: prefix,\n    ast,\n',
        replace: '    segments: prefix,\n    ast: directOption ? absence.inner : ast,\n',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H6: isDistinctSetExpr skips Node.wellFormed on string elements',
    edits: [
      {
        file: '../src/abstract/afterWrites.ts',
        find: 'const order = compareCanonical(Node.textIdentity(value[i - 1]), Node.textIdentity(value[i]))',
        replace: 'const order = compareCanonical(value[i - 1] as string, value[i] as string)',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H7: fits(Lit) puts a literal that is an Option in another',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '      if (storesExactly(info.ast, literal)) return',
        replace:
          '      if (storesExactly(info.ast, absence.isOption ? Option.some(literal) : literal)) return',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H7: fits(Lit) asks for a literal as written, not as the writer stores it',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '    onSome: ({ writeHolds }) => writeHolds.hold(written, NothingStood),\n  })\n  return !Node.isRefusal(stored)',
        replace: '    onSome: () => written,\n  })\n  return !Node.isRefusal(stored)',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H8: fits(Lit) refutes null written to Schema.optional(S)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "        if (absence.absentWrite === 'omit') return proved('concrete')",
        replace: "        if (absence.absentWrite === 'omit') return refuted()",
      },
    ],
    tests: [...tests, 'packages/metakit/test/prove-optional-null-write.test.ts'],
  },
  {
    name: 'Abstract H9: fits(Match) ignores known-null scrutinee',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '      if (Option.exists(this.nullness(match.on), isNull => isNull)) {',
        replace: '      if (false && Option.exists(this.nullness(match.on), isNull => isNull)) {',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H9: fits(Match) ignores nullable scrutinee null outcome',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '        ...(Option.isNone(match.otherwise) && !this.hasValue(match.on)',
        replace: '        ...(false && Option.isNone(match.otherwise) && !this.hasValue(match.on)',
      },
    ],
    tests,
  },
  {
    name: 'Shared fits.ts: skips non-number typeGap when !acceptsNull && !hasValue',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '    return Option.getOrElse(typeGap(this, value, info), () => this.unvalued(value))',
        replace:
          "    return Option.getOrElse(info.kind === 'number' ? typeGap(this, value, info) : Option.none(), () => this.unvalued(value))",
      },
    ],
    tests,
  },
]
