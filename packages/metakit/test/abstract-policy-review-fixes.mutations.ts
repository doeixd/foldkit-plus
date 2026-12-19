const tests = ['packages/metakit/test/abstract-policy-review-fixes.test.ts']

export default [
  {
    name: 'Policy H1: textTest skips isText check on plain Schema.String',
    edits: [
      {
        file: '../src/schemaChecks.ts',
        find: `    const members = presentMembers(ast)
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
        find: `    const members = presentMembers(ast)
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
    name: 'Abstract H1: fitsAt struct copy uses whole.nullable instead of rootAcceptsNull',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '  if (!rootAcceptsNull && !state.hasValue(value)) {',
        replace: '  if (!whole.nullable && !state.hasValue(value)) {',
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
    name: 'Abstract H7: fits(Lit) skips Option wrapping for optional(Option) fields',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: `      const held =
        absence.isOption && !absence.isNestedOption
          ? Option.fromNullOr(literal ?? null)
          : (literal ?? null)`,
        replace: '      const held = literal ?? null',
      },
    ],
    tests,
  },
  {
    name: 'Abstract H8: fits(Lit) refutes null written to absent Schema.optional(S)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '      if ((literal ?? null) !== null || !absence.forms.omitted) return refuted()',
        replace:
          "      if ((literal ?? null) !== null || absence.nullWrite !== 'whereAbsent') return refuted()",
      },
    ],
    tests,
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
