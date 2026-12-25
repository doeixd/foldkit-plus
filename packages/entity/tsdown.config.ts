import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

/**
 * The namespaces exported beside a type of the same name, by the declaration
 * file that exports them, each with the module it is made of. Those declared
 * outside `index.d.ts` are re-exported by it.
 */
const namespaces = [
  { file: 'index.d.ts', members: 'EntityMembers', name: 'Entity', from: './entity.js' },
  { file: 'index.d.ts', members: 'ExprMembers', name: 'Expr', from: './expr/exprMembers.js' },
  { file: 'index.d.ts', members: 'QueryMembers', name: 'Query', from: './expr/queryMembers.js' },
  {
    file: 'collation.d.ts',
    members: 'CollationMembers',
    name: 'Collation',
    from: './collationMembers.js',
  },
  { file: 'held.d.ts', members: 'HeldMembers', name: 'Held', from: './heldMembers.js' },
  {
    file: 'footprint.d.ts',
    members: 'FootprintMembers',
    name: 'Footprint',
    from: './footprintMembers.js',
  },
  { file: 'write.d.ts', members: 'WriteMembers', name: 'Write', from: './writeMembers.js' },
] as const

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and the `Entity`
// namespace stays a namespace, so a page keeps only the members it calls (#378).
// Linked, `sideEffects: false` had nothing to drop, and a namespace became an
// object keeping every member. `scripts/test/publishedBuild.test.ts` and
// `scripts/test/readOnlyPage.test.ts` hold it.
export default defineConfig({
  entry: ['src/**/*.ts'],
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: { neverBundle: [/^\.\.?\//, /^@doeixd\/metakit(\/.*)?$/, 'effect', 'foldkit-metadata'] },
  hooks: {
    // The declaration bundler drops a namespace's export that shares its name
    // with a type, though `tsc` writes both, and the index then re-exports the
    // type alone: both written back here.
    'build:done': ({ options }) => {
      // A build without declarations (`dts: false`) has nothing to write back.
      if (!existsSync(join(options.outDir, 'index.d.ts'))) return
      const rewrite = (file: string, change: (body: string) => string) => {
        const path = join(options.outDir, file)
        const [body, map = ''] = readFileSync(path, 'utf8').split(/(?=\/\/# sourceMappingURL=)/)
        writeFileSync(path, `${change(body!)}${map}`)
      }
      for (const { file, members, name, from } of namespaces) {
        rewrite(file, body => {
          const exported = `export { ${members} as ${name} };`
          if (body.includes(exported)) return body
          if (!new RegExp(`export (type|interface) ${name}\\b`).test(body))
            throw new Error(`foldkit-entity: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        if (file !== 'index.d.ts')
          rewrite('index.d.ts', body =>
            body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name),
          )
      }
    },
  },
})
