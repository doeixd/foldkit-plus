import { writeFileSync, mkdirSync } from 'node:fs'
const out = process.argv[2]
const hdr = `import { Schema } from 'effect'\nimport * as Machine from '@doeixd/metakit/machine'\n`
const depth = n => {
  let s = hdr
  for (let i = 0; i < n; i++) {
    const inner = i === 0 ? '' : `inner: L${i - 1}, `
    s += `${i === n - 1 ? 'export ' : ''}const L${i} = Machine.make({
  states: Machine.states({ Off: {}, On: { ${inner}n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open${i}: from(state.Off).to(state.On, () => ({ n: ${i} })),
    Close${i}: from(state.On).to(state.Off),
  }),
})\n`
  }
  return s
}
for (const n of [1, 2, 3, 4, 5, 8, 9, 10]) {
  mkdirSync(`${out}/depth${n}`, { recursive: true })
  writeFileSync(`${out}/depth${n}/fixture.ts`, depth(n))
}
const twenty = () => {
  let s = hdr
  for (let i = 0; i < 20; i++)
    s += `export const M${i} = Machine.make({
  states: Machine.states({ Idle: {}, Busy: { id: Schema.String, n: Schema.Int }, Done: { r: Schema.String } }),
  start: ({ state }) => state.Idle(),
  transitions: ({ state, on, from }) => ({
    Go${i}: on(Schema.Struct({ id: Schema.String })).from(state.Idle).to(state.Busy, ({ input }) => ({ id: input.id, n: 0 })),
    Fin${i}: on(Schema.Struct({ r: Schema.String })).from(state.Busy).to(state.Done, ({ input }) => ({ r: input.r })),
    Back${i}: from(state.Done, state.Busy).to(state.Idle),
  }),
})
export const r${i} = Machine.update(M${i}, M${i}.states.Idle(), { _tag: 'Go${i}', input: { id: 'x' } })\n`
  return s
}
mkdirSync(`${out}/twenty`, { recursive: true })
writeFileSync(`${out}/twenty/fixture.ts`, twenty())
const twentyGiven = () => {
  let s = `import { Schema } from 'effect'\nimport * as Machine from '@doeixd/metakit/machine'\nimport { Num, Transition } from '@doeixd/metakit'\nconst S = Schema.Struct({ n: Schema.Int, id: Schema.String })\n`
  for (let i = 0; i < 20; i++)
    s += `export const M${i} = Machine.make({
  state: S,
  transitions: {
    Inc${i}: Transition.make({ state: S, input: Schema.Struct({ by: Schema.Int }), apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))] }),
    Name${i}: Transition.make({ state: S, input: Schema.Struct({ id: Schema.String }), apply: ({ state, input }) => [Transition.set(state.id, input.id)] }),
  },
})
export const r${i} = Machine.update(M${i}, { n: 0, id: '' }, { _tag: 'Inc${i}', input: { by: 1 } })\n`
  return s
}
mkdirSync(`${out}/twentyGiven`, { recursive: true })
writeFileSync(`${out}/twentyGiven/fixture.ts`, twentyGiven())
// base: one trivial import
mkdirSync(`${out}/base`, { recursive: true })
writeFileSync(`${out}/base/fixture.ts`, hdr + `export const x = Machine.states({ A: {} })\n`)
// long pipe: 40 nested Num.add in a guard
const pipe = n => {
  let e = 'state.n'
  for (let i = 0; i < n; i++) e = `Num.add(${e}, ${i})`
  return `import { Schema } from 'effect'\nimport { Num, Ord, Transition } from '@doeixd/metakit'\nconst S = Schema.Struct({ n: Schema.Int })\nexport const T = Transition.make({ state: S, input: Schema.Struct({}), when: ({ state }) => Ord.lt(${e}, 1000), apply: ({ state }) => [Transition.set(state.n, ${e})] })\n`
}
for (const n of [10, 40]) {
  mkdirSync(`${out}/pipe${n}`, { recursive: true })
  writeFileSync(`${out}/pipe${n}/fixture.ts`, pipe(n))
}
