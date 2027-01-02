import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'

// Keep package resolution for printed imports without racing scans of the test tree.
const root = join(import.meta.dirname, '..', '..', '.tsbuild')

export const testFolder = (prefix: string): string => {
  mkdirSync(root, { recursive: true })
  return mkdtempSync(join(root, prefix))
}
