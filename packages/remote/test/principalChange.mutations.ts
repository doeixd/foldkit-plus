/**
 * One principal is never shown another's data: a call in flight is joined,
 * and a batch shared, only under the generation it began under (#762) and as
 * the principal it was asked as (#767), and an answer naming someone else
 * forgets what was read for the one before (#763). Each step broken in turn:
 * `pnpm mutate packages/remote/test/principalChange.mutations.ts`.
 */
const tests = [
  'packages/remote/test/askedAs.test.ts',
  'packages/remote/test/askedUnder.test.ts',
  'packages/remote/test/heardPrincipal.test.ts',
  'packages/remote/test/outbox.test.ts',
]
const coalesce = '../src/coalesce.ts'
const domain = '../src/domain.ts'
const model = '../src/model.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
const unhooked = (variant: string, before: string) =>
  edit(
    `a ${variant} naming someone else forgets nothing`,
    model,
    `${before}      if (changedHands(model, `,
    `${before}      if (false && changedHands(model, `,
  )

export default [
  edit(
    'a read joins a call asked under another generation or as someone else',
    coalesce,
    'stableStringify([requirementKey(requirement), token ?? null, asked])',
    'stableStringify([requirementKey(requirement), token ?? null])',
  ),
  edit(
    'a query joins a call asked under another generation or as someone else',
    coalesce,
    'request.select ?? null,\n        asked,',
    'request.select ?? null,',
  ),
  edit(
    'a request is stamped with no generation',
    coalesce,
    'stableStringify([Option.getOrNull(yield* AskedUnder), Option.getOrNull(yield* AskedAs)])',
    'stableStringify([Option.getOrNull(yield* AskedAs)])',
  ),
  edit(
    'a request is stamped as no one',
    coalesce,
    'stableStringify([Option.getOrNull(yield* AskedUnder), Option.getOrNull(yield* AskedAs)])',
    'stableStringify([Option.getOrNull(yield* AskedUnder)])',
  ),
  edit(
    "one batch holds two principals' requests",
    coalesce,
    'key: entry => entry.request.asked,',
    "key: () => '',",
  ),
  edit(
    'the read entry asks every read under the first generation',
    domain,
    '...(after.length === 0 ? {} : { after }),\n        }),\n      ).pipe(Effect.provideService(AskedUnder, Option.some(generation))),',
    '...(after.length === 0 ? {} : { after }),\n        }),\n      ).pipe(Effect.provideService(AskedUnder, Option.some(0))),',
  ),
  edit(
    'the read entry asks every query under the first generation',
    domain,
    'client.query(request))),\n      ).pipe(Effect.provideService(AskedUnder, Option.some(generation))),',
    'client.query(request))),\n      ).pipe(Effect.provideService(AskedUnder, Option.some(0))),',
  ),
  edit(
    'no answer names someone else',
    model,
    'Option.exists(model.outbox.principal, held => !samePrincipal(held, heard))',
    'false',
  ),
  edit(
    'every signed-in principal is the same',
    model,
    "Signed: ({ key }) => heard._tag === 'Signed' && heard.key === key,",
    "Signed: () => heard._tag === 'Signed',",
  ),
  edit(
    'a visitor is the same as anyone',
    model,
    "Visitor: () => heard._tag === 'Visitor',",
    'Visitor: () => true,',
  ),
  edit(
    'hearing another forgets nothing',
    model,
    '{ ...forgetRemote(model), outbox: { ...model.outbox, principal: Option.none() } }',
    '{ ...model, outbox: { ...model.outbox, principal: Option.none() } }',
  ),
  edit(
    'hearing another forgets the outbox too',
    model,
    '{ ...forgetRemote(model), outbox: { ...model.outbox, principal: Option.none() } }',
    'forgetRemote(model)',
  ),
  edit(
    "the outbox's writes leave the ledger",
    model,
    'return started === undefined\n        ? current',
    'return true\n        ? current',
  ),
  edit(
    'the answer that named another is dropped with the rest',
    model,
    '{ ...message, generation: forgotten.refresh.floor }',
    'message',
  ),
  unhooked(
    'read',
    'const heard =\n        message.result.principal === undefined ? undefined : madeAsOf(message.result.principal)\n',
  ),
  unhooked('write answer', "    case 'MutationSucceeded': {\n"),
  unhooked('page', 'if (askedBeforeForget(model, message.generation)) return model\n'),
]
