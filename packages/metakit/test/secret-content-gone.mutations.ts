/** `pnpm mutate packages/metakit/test/secret-content-gone.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/secret-content-gone.test.ts'],
})

export default [
  each(
    'a write is applied with what stands for its secret',
    'historyApplied',
    'const absent = holdsStandIn(writes)',
    'const absent = holdsStandIn(writes) && writes.length < 0',
  ),
  each(
    'a secret that is a whole write is put at its key',
    'historyValueCodec',
    "if (!('value' in write) || !isEffectRedacted(write.value)) return write",
    "if (!('value' in write) || !isEffectRedacted(write.value) || true) return write",
  ),
  each(
    'a step is held to a state without the secret it wrote',
    'historyVerify',
    'if (!holdsStandIn(writes)) {',
    'if (!holdsStandIn(writes) || true) {',
  ),
  each(
    'a step whose secret was not compared is said to agree',
    'historyVerify',
    "if (withheld) passOver(i, 'withheld')\n      else compared++",
    'compared++',
  ),
  each(
    'a secret whose content is gone is as one that has it',
    'journalSame',
    'if (isStandIn(a)) {',
    'if (isStandIn(a) && isStandIn(b) && false) {',
  ),
  each(
    'writes that do not fit leave the state before them',
    'historyVerify',
    'return Option.some(misfit())\n        }\n      }',
    'return Option.none()\n        }\n      }',
  ),
  each(
    'writes that do not fit an unknown state are a difference',
    'historyVerify',
    "_tag: behind ? 'Incomparable' : 'Differs'",
    "_tag: behind && false ? 'Incomparable' : 'Differs'",
  ),
  each(
    'a secret whose key the start leaves out is known to be none',
    'historyFlow',
    'if (held === null || held === undefined) out.push(prefix)',
    'if (held === null) out.push(prefix)',
  ),
]
