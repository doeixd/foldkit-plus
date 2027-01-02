/**
 * The node rule of `docs/semantics.md` ("A node's hash"), written again
 * without the module: each entry of a table hashed as its canonical JSON with
 * each child index replaced by the child's hash, under `metakit/expr@4`.
 */
import { createHash } from 'node:crypto'

/** SHA-256 of the UTF-8 text `["<tag>",<canonical payload>]`, written `sha256:<hex>`. */
export const recompute = (tag: string, canonicalPayload: string): string =>
  `sha256:${createHash('sha256')
    .update(`[${JSON.stringify(tag)},${canonicalPayload}]`, 'utf8')
    .digest('hex')}`

/** Canonical JSON for the plain data a table holds: keys sorted by code units, no whitespace. */
export const canonicalText = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalText).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Readonly<Record<string, unknown>>
    return `{${Object.keys(record)
      .filter(key => record[key] !== undefined)
      .sort()
      .map(key => `${JSON.stringify(key)}:${canonicalText(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

type Entry = Readonly<Record<string, unknown>> & { readonly _tag: string }

/** The fields of each kind that hold a child, or a list of children, or `[label, child]` pairs. */
const withChildren = (entry: Entry, child: (index: number) => string): Entry => {
  const one = (key: string) => (typeof entry[key] === 'number' ? { [key]: child(entry[key]) } : {})
  const pairs = (key: string) => ({
    [key]: (entry[key] as ReadonlyArray<readonly [string, number]>).map(
      ([label, index]) => [label, child(index)] as const,
    ),
  })
  // tag-check: open — a table read as plain JSON, as a reader outside MetaKit reads it.
  switch (entry._tag) {
    case 'Call':
      return { ...entry, args: (entry['args'] as ReadonlyArray<number>).map(child) }
    case 'If':
      return { ...entry, ...one('cond'), ...one('then'), ...one('otherwise') }
    case 'Match':
      return { ...entry, ...one('on'), ...pairs('cases'), ...one('otherwise') }
    case 'Rows': {
      const over = entry['over'] as Entry
      return {
        ...entry,
        over:
          over._tag === 'List'
            ? { ...over, list: child(over['list'] as number) }
            : { ...over, of: child(over['of'] as number) },
        ...one('where'),
        ...one('value'),
        ...pairs('set'),
      }
    }
    default:
      return entry
  }
}

/** Each entry's canonical payload text and hash, in table order. */
export const nodeTexts = (
  nodes: ReadonlyArray<unknown>,
): ReadonlyArray<{ readonly text: string; readonly hash: string }> => {
  const out: Array<{ readonly text: string; readonly hash: string }> = []
  for (const node of nodes) {
    const text = canonicalText(withChildren(node as Entry, index => out[index]!.hash))
    out.push({ text, hash: recompute('metakit/expr@4', text) })
  }
  return out
}

/** The hash of an artifact's root, its last entry, by the rule alone. */
export const rootHash = (artifact: { readonly nodes: ReadonlyArray<unknown> }): string =>
  nodeTexts(artifact.nodes).at(-1)!.hash
