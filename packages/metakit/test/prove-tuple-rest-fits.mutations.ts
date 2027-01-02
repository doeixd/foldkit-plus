/**
 * Mutations for the fits of a write into a tuple with a rest: a value of a kind
 * a position holds none of, an element appended past the fixed positions, a
 * rest position named only below the list's count, and the witness list built
 * to that count:
 * `pnpm mutate packages/metakit/test/prove-tuple-rest-fits.mutations.ts`.
 */
const tests = ['packages/metakit/test/prove-tuple-rest-fits.test.ts']

export default [
  {
    name: 'a counted position cannot hold an explicit undefined',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: 'writtenForm({ ...absent, omitted: false })',
        replace: 'undefined',
      },
    ],
    tests,
  },
  {
    name: 'the count forces presence of optional keys inside each row',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: 'segments.length === shape.paths.get(element.list)!.segments.length + 1',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'a measured tuple position can be omitted independently of the count',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: "absentWrite === 'omit'",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a value of a kind the position holds none of is asked what the position would ask',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '  if (Option.exists(kind, kind => refusesKind(elementAst, kind))) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a value of a kind the position holds none of fits it',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '    return guardNull(elementInfo, element, shape, [lit(false)])',
        replace: '    return []',
      },
    ],
    tests,
  },
  {
    name: 'a text position holds no text',
    edits: [
      {
        file: '../src/prove/fitsKinds.ts',
        find: "    if (SchemaAST.isString(member)) return kind !== 'text'",
        replace: '    if (SchemaAST.isString(member)) return true',
      },
    ],
    tests,
  },
  {
    name: 'a number position holds no number',
    edits: [
      {
        file: '../src/prove/fitsKinds.ts',
        find: "    if (SchemaAST.isNumber(member)) return kind !== 'number'",
        replace: '    if (SchemaAST.isNumber(member)) return true',
      },
    ],
    tests,
  },
  {
    name: 'a literal position holds no value of its kind',
    edits: [
      {
        file: '../src/prove/fitsKinds.ts',
        find: '    if (SchemaAST.isLiteral(member)) return !Option.contains(literalKind(member.literal), kind)',
        replace: '    if (SchemaAST.isLiteral(member)) return true',
      },
    ],
    tests,
  },
  {
    name: 'an element appended to a tuple with fixed positions is undecided',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "        op.id === 'arr.append'\n          ? !list.elements.some(element => absenceOf(element).forms.omitted)\n",
        replace: "        op.id === 'arr.append'\n          ? list.elements.length === 0\n",
      },
    ],
    tests,
  },
  {
    name: 'an element appended past an optional position lands in the rest',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "        op.id === 'arr.append'\n          ? !list.elements.some(element => absenceOf(element).forms.omitted)\n",
        replace: "        op.id === 'arr.append'\n          ? true\n",
      },
    ],
    tests,
  },
  {
    name: 'a rest position is named past the list',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '                    call(ltOp, index, call(countOp, base)),',
        replace: '                    lit(true),',
      },
    ],
    tests,
  },
  {
    name: 'a witness list ignores its count',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '        return heldAs(info, placeholder(info.ast, measured))',
        replace: '        return heldAs(info, placeholder(info.ast))',
      },
    ],
    tests,
  },
  {
    name: 'a witness list leaves out its required positions',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '    const length = Math.max(count ?? 0, min)',
        replace: '    const length = count ?? 0',
      },
    ],
    tests,
  },
  {
    name: 'a tuple witness repeats the rest through its trailing fields',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'positionOf(ast, length, index)',
        replace: 'positionOf(ast, Infinity, index)',
      },
    ],
    tests,
  },
  {
    name: 'a union member grows a measured empty list to its own minimum',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'count < listPositions(member).min',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a union member forgets the measured count',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'const value = placeholder(member, count)',
        replace: 'const value = placeholder(member)',
      },
    ],
    tests,
  },
  {
    name: 'a witness list of any count is built',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '    if (length > MAX_WITNESS_LIST_LENGTH) return Option.none()',
        replace: '',
      },
    ],
    tests,
  },
]
