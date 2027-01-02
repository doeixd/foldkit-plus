const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/step.ts', find, replace }],
  tests: ['packages/metakit/test/spec-emit-order.test.ts'],
})

export default [
  edit(
    'drop a single failed placement with no available absence',
    "refusals.push(Refused.named('ill-typed', 'write'))",
    'return []',
  ),
  edit(
    'give a failed placement the name of a completed record check',
    "Refused.named('ill-typed', 'write')",
    "Refused.named('ill-typed', 'emit')",
  ),
  edit(
    'let an ambiguous emit displace a refused write',
    "refusals.push(Refused.named('ill-typed', 'write of null'))",
    "refusals.unshift(Refused.named('ill-typed', 'write of null'))",
  ),
  edit(
    'let a later field overflow displace a failed placement',
    'const [first] = refusals',
    'const first = refusals.at(-1)',
  ),
  edit(
    'place the fields of a skipped emit',
    'if (fires !== true) return []',
    'if (fires === undefined) return []',
  ),
]
