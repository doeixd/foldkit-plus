import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const modules = [
  'sqlLowering',
  'sqlPieces',
  'sqlShapes',
  'sqlBuilders',
  'sqlRefusal',
  'sqlOperandKinds',
  'sqlRelatedRows',
  'sqlOperators',
  'sqlHas',
  'sqlNull',
  'sqlIntegerDivision',
  'passes/shape',
  'passes/shapeKind',
] as const

/** The module of the SQL lowering that holds `find`, so a mutation names its anchor and not the file it sits in. */
export const loweringHolding = (find: string): string => {
  const holders = modules.filter(name =>
    readFileSync(fileURLToPath(new URL(`../src/${name}.ts`, import.meta.url)), 'utf8').includes(
      find,
    ),
  )
  if (holders.length !== 1) {
    throw new Error(`the anchor sits in ${holders.length} SQL lowering modules: ${find}`)
  }
  return `../src/${holders[0]}.ts`
}
