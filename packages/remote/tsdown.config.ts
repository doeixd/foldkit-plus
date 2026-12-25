import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'
import { effectByPath } from '../../scripts/effect-by-path.mjs'

// `foldkit-remote/maintained` accepts definitions from `@doeixd/metakit/aggregates`.
const metakit = /^@doeixd\/metakit(\/.*)?$/

/**
 * The namespaces exported beside a type of the same name, by the declaration
 * file that exports them, each with the module it is made of and the
 * declaration files that re-export it.
 */
const namespaces = [
  { file: 'can.d.ts', members: 'CanMembers', name: 'Can', from: './canMembers.js' },
  {
    file: 'optimistic.d.ts',
    members: 'ConnectionChangeMembers',
    name: 'ConnectionChange',
    from: './connectionChangeMembers.js',
  },
  {
    file: 'policy.d.ts',
    members: 'RemotePolicyMembers',
    name: 'RemotePolicy',
    from: './remotePolicyMembers.js',
  },
  {
    file: 'remoteData.d.ts',
    members: 'RemoteDataMembers',
    name: 'RemoteData',
    from: './remoteDataMembers.js',
  },
  {
    file: 'requirement.d.ts',
    members: 'RequirementMembers',
    name: 'Requirement',
    from: './requirementMembers.js',
  },
  {
    file: 'selection.d.ts',
    members: 'SelectionMembers',
    name: 'Selection',
    from: './selectionMembers.js',
  },
  {
    file: 'testingCore.d.ts',
    members: 'RespondMembers',
    name: 'Respond',
    from: './respondMembers.js',
  },
  { file: 'testingCore.d.ts', members: 'TraceMembers', name: 'Trace', from: './traceMembers.js' },
] as const

/** The declaration files that name a namespace of `namespaces` through another file's export. */
const reexporters = ['index.d.ts', 'testing.d.ts']

// One file per source module, relative imports left as written: a page then
// keeps only the modules it reads, as from source (#215), and the `Remote`
// namespace and every namespace under it stay namespaces, so a page keeps only
// the members it calls (#396, rule 29). Linked, `sideEffects: false` had
// nothing to drop, and a namespace became an object keeping every member.
// `scripts/test/publishedBuild.test.ts` and `scripts/test/readOnlyPage.test.ts`
// hold it.
export default defineConfig({
  entry: ['src/**/*.ts'],
  unbundle: true,
  fixedExtension: false,
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  plugins: [effectByPath()],
  deps: {
    neverBundle: [/^\.\.?\//, 'effect', 'foldkit', 'foldkit-entity', 'foldkit-surface', metakit],
  },
  hooks: {
    // The declaration bundler drops a namespace's export that shares its name
    // with a type, though `tsc` writes both, and the entries then re-export
    // the type alone: both written back here.
    'build:done': ({ options }) => {
      // A build without declarations (`dts: false`) has nothing to write back.
      if (!existsSync(join(options.outDir, 'index.d.ts'))) return
      const rewrite = (file: string, change: (body: string) => string) => {
        const path = join(options.outDir, file)
        if (!existsSync(path)) return
        const [body, map = ''] = readFileSync(path, 'utf8').split(/(?=\/\/# sourceMappingURL=)/)
        writeFileSync(path, `${change(body!)}${map}`)
      }
      for (const { file, members, name, from } of namespaces) {
        rewrite(file, body => {
          const exported = `export { ${members} as ${name} };`
          if (body.includes(exported)) return body
          if (!new RegExp(`export (type|interface) ${name}\\b`).test(body))
            throw new Error(`foldkit-remote: ${file} no longer declares the ${name} type`)
          return `import * as ${members} from "${from}";\n${body}${exported}\n`
        })
        for (const entry of reexporters)
          rewrite(entry, body => body.replace(new RegExp(`\\btype ${name}\\b(?=[,} ])`), name))
      }
    },
  },
})
