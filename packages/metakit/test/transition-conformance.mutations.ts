const tests = ['packages/metakit/test/transition-conformance.test.ts']

// The three holes of #692, each put back; the generated sweep must find each, not only its hand-written case.
export default [
  {
    name: 'the parts of a sweep leave out its last transitions',
    edits: [
      {
        file: './transition-conformance.test.ts',
        // Keep the registered cases and their titles stable so the coverage assertion sees the omission.
        find: 'to: at * size + part.length - 1, part }',
        replace:
          'to: at * size + part.length - 1, part: (at + 1) * size >= sweep.length ? part.slice(0, -1) : part }',
      },
    ],
    tests,
  },
  {
    name: 'an unread check on the written field is ignored (#692)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '  const unread = unreadOf(info)\n',
        replace: '  const unread = Option.none<Expr.UnreadCheck>()\n',
      },
    ],
    tests,
  },
  {
    name: 'a union is matched by its first member (#692)',
    edits: [
      {
        file: '../src/abstract/fitsTypes.ts',
        find: '  return membersDroppingChecks(source).every(member => targets.includes(member))',
        replace: '  return targets.includes(membersDroppingChecks(source)[0]!)',
      },
    ],
    tests,
  },
  {
    name: 'any number fits a finite field (#692)',
    edits: [
      {
        file: '../src/abstract/fitsTypes.ts',
        find: '  if (info.finite && !finite) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a value that may be NaN into a number field is no gap, so the solver proves past its type',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '    return Option.getOrElse(typeGap(this, value, info), () => this.unvalued(value))',
        replace: '    return this.unvalued(value)',
      },
    ],
    tests,
  },
  {
    name: 'a witness leaves out a field the solver does not model',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: "    if (info.sort !== 'struct' || info.isOption) named.push([name, info])",
        replace:
          "    if ((info.sort !== 'struct' || info.isOption) && info.sort !== 'other') named.push([name, info])",
      },
    ],
    tests,
  },
  {
    name: 'a witness gives an absent key as null',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: "        if (own.as !== 'omit') named.push([name, info])",
        replace: '        named.push([name, info])',
      },
      {
        file: '../src/prove/witness.ts',
        find: 'put(flat, name, read(info.segments))',
        replace: 'put(flat, name, read(info.segments) ?? null)',
      },
    ],
    tests,
  },
  // The two holes of the constant sweeps, each put back: only the generated sweeps are run on them.
  {
    name: 'Prove.fn drops the False Tier 3 decided of a result and asks the solver, which proves it (#692)',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '      Refuted: ({ verdict, refused }) => {\n        refutations.push(verdict)\n        ask(refused)\n      },',
        replace: '      Refuted: () => {},',
      },
    ],
    tests,
  },
  {
    name: 'Prove.transition proves past a case Tier 3 refutes (#692)',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      ...refused.map(neverTaken),\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove.fn proves past a case Tier 3 refutes (#692)',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '      Solve: ({ refused }) => ask(refused),',
        replace: '      Solve: () => {},',
      },
    ],
    tests,
  },
  {
    name: 'no case of a conditional is refused (#692)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '    Verdict.isFalse(this.fits(value, info)) ? Option.some(TAKEN) : Option.none()',
        replace: '    Option.none()',
      },
    ],
    tests,
  },
  {
    name: "the refused cases of an If are asked of each other's condition (#692)",
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: 'Node.If({ cond: branch.cond, then: or(then), otherwise: or(otherwise) })',
        replace: 'Node.If({ cond: branch.cond, then: or(otherwise), otherwise: or(then) })',
      },
    ],
    tests,
  },
  {
    name: 'the checker leaves a refused string literal Unknown (day sweep ceiling)',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '      return refuted()\n    },\n    Opaque:',
        replace:
          "      return typeof literal === 'string' ? Verdict.Unknown('string literal unchecked') : refuted()\n    },\n    Opaque:",
      },
    ],
    tests,
  },
  {
    name: 'boundary: the sweep skips the absent ancestors, which the zero count names',
    edits: [
      {
        file: 'support/proverBoundaryCases.ts',
        find: '    extraKeys,\n    absentAncestor,\n',
        replace: '    extraKeys,\n',
      },
    ],
    tests,
  },
]
