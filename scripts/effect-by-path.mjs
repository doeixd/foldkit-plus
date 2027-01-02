/**
 * Rewrites `import { Option, pipe } from 'effect'` in a package's built files
 * to `import * as Option from 'effect/Option'` and `import { pipe } from
 * 'effect/Function'`. The source keeps the root import. Behind the root,
 * esbuild keeps code of Effect's modules that the page never runs; Rolldown
 * does not. Every package's `tsdown.config.ts` has it, so that no one of them
 * brings the root back to a page (`scripts/test/effectByPath.test.ts`).
 */

/** The import statement for one name of Effect's root, or a refusal of a name no module of Effect gives. */
const statementOf = async (name, local) => {
  const root = await import('effect')
  const functions = await import('effect/Function')
  if (Object.hasOwn(functions, name) && functions[name] === root[name])
    return `import { ${name === local ? name : `${name} as ${local}`} } from "effect/Function";`
  const module = await import(`effect/${name}`).catch(() => undefined)
  if (module === undefined || module !== root[name])
    throw new Error(`effect-by-path: "${name}" of 'effect' is no module of Effect's`)
  return `import * as ${local} from "effect/${name}";`
}

/** @returns {import('tsdown').Rolldown.Plugin} */
export const effectByPath = () => ({
  name: 'effect-by-path',
  async renderChunk(code, chunk) {
    // The declarations are chunks too; no bundler reads them.
    if (!/\.m?js$/.test(chunk.fileName)) return null
    let written = code
    // Last first, so that the places of the earlier ones hold.
    for (const node of this.parse(code).body.toReversed()) {
      if (node.source?.value !== 'effect') continue
      if (
        node.type !== 'ImportDeclaration' ||
        node.specifiers.some(each => each.type !== 'ImportSpecifier')
      )
        throw new Error(
          `effect-by-path: ${chunk.fileName} takes the whole of 'effect'; import its modules by name`,
        )
      const statements = await Promise.all(
        node.specifiers.map(({ imported, local }) =>
          statementOf(imported.name ?? imported.value, local.name),
        ),
      )
      written = written.slice(0, node.start) + statements.join('\n') + written.slice(node.end)
    }
    return written === code ? null : written
  },
})
