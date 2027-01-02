const edit = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/record-copy-obligations.test.ts'],
})

export default [
  edit(
    'named paths exhaust an indexed record',
    'fieldNames',
    'member.indexSignatures.length === 0 &&',
  ),
  edit(
    'named paths exhaust a record with symbol fields',
    'fieldNames',
    "every(member.propertySignatures, property => typeof property.name === 'string')",
    'true',
  ),
  edit(
    'a whole copy checks only named descendants',
    'abstract/stepCheck',
    "whole.kind !== 'struct' ||",
  ),
  edit(
    'matching a constructed record ignores its index signature',
    'abstract/recordFits',
    'if (!fieldsComplete(member)) return false',
  ),
  edit(
    'only identical objects can have equal schema obligations',
    'abstract/fitsTypes',
    'areSame(member, target)',
    'member === target',
  ),
  edit(
    'a solver copy skips the root member',
    'prove/transition',
    'if (!membersWithin(origin.ast, root.ast)) throw unlike()',
  ),
  edit(
    'a solver copy skips nested members',
    'prove/transition',
    'if (!membersWithin(source.ast, info.ast)) throw unlike()',
  ),
]
