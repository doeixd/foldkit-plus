/**
 * A descriptor without the guards of a guarded Entity, refused by each seam
 * that enforces them (#539), broken in turn:
 * `pnpm mutate packages/guard/test/bare.mutations.ts`.
 */
const tests = ['packages/guard/test/bare.test.ts']

export default [
  {
    name: 'enforced answers as attached does',
    edits: [
      {
        file: '../src/attach.ts',
        find: 'if (Option.isNone(attachment) && guarded.has(entity.identity)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'attaching records no guarded Entity',
    edits: [
      {
        file: '../src/attach.ts',
        find: 'guarded.set(entity.identity, {',
        replace: 'new WeakMap().set(entity.identity, {',
      },
    ],
    tests,
  },
  {
    name: 'filter checks nothing',
    edits: [
      {
        file: '../src/serverMembers.ts',
        find: '  enforced(entity)\n  return memberRules',
        replace: '  return memberRules',
      },
    ],
    tests,
  },
  {
    name: 'mutation checks nothing',
    edits: [
      {
        file: '../src/serverMembers.ts',
        find: 'enforced(entity), {\n    onNone: () => [],\n    onSome: attachment => reachingRules(attachment, interaction),',
        replace:
          'Option.none(), {\n    onNone: () => [],\n    onSome: attachment => reachingRules(attachment, interaction),',
      },
    ],
    tests,
  },
  {
    name: 'the SQL Read rule reads attached',
    edits: [
      {
        file: '../src/drizzleMembers.ts',
        find: '  Option.match(enforced(entity), {',
        replace: '  Option.match(Option.none<never>(), {',
      },
    ],
    tests,
  },
  {
    name: 'a Sync document reads attached',
    edits: [
      {
        file: '../src/syncMembers.ts',
        find: '  Option.map(enforced(entity), attachment => {',
        replace: '  Option.map(Option.none<never>(), attachment => {',
      },
    ],
    tests,
  },
]
