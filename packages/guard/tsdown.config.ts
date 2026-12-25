import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

/** The namespaces exported beside a type of the same name, each with the module it is made of. */
const namespaces = [
  {
    file: 'condition.d.ts',
    members: 'ConditionMembers',
    name: 'Condition',
    from: './conditionMembers.js',
  },
  {
    file: 'attach.d.ts',
    members: 'InteractionMembers',
    name: 'Interaction',
    from: './interactionMembers.js',
  },
] as const

// One output file per source file, relative imports left as written: a
// namespace (`Guards`, `Condition`, `GuardServer`) stays an ESM namespace, so
// a page keeps only the members it reads (rule 29). Linked, rolldown turns
// `export * as` into an object of getters that keeps every member.
export default defineConfig({
  entry: ['src/**/*.ts'],
  unbundle: true,
  // `.js`, as the source's own specifiers name the files they import.
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: {
    neverBundle: [
      /^\.\.?\//,
      'effect',
      /^@doeixd\/metakit(\/.*)?$/,
      'foldkit-entity',
      /^foldkit-entity\//,
      'foldkit-metadata',
      'foldkit-remote',
      'foldkit-remote-server',
      'foldkit-remote-drizzle',
      'foldkit-sync',
      'foldkit-media',
      'drizzle-orm',
    ],
  },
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
            throw new Error(`foldkit-guard: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        rewrite('index.d.ts', body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
      }
    },
  },
})
