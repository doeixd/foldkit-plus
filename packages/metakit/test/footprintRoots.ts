/** Test helpers: paths a test wrote or an oracle returned, as the rooted values `Graph` compares. */
import type { Option } from 'effect'
import * as Graph from '@doeixd/metakit/graph'

type Paths = ReadonlyArray<ReadonlyArray<string>>

/** `Expr.reads` (the term walker's own paths) or any list of read paths, as reads relative to `root`. */
export const readsAt = <R extends Graph.Root>(
  root: R,
  may: Option.Option<Paths>,
): Graph.Reads<R> => ({ root, must: [], may })

/** Written paths, as writes relative to `root`. */
export const writesAt = <R extends Graph.Root>(root: R, ...paths: Paths): Graph.Writes<R> => ({
  root,
  must: paths,
  may: [],
})
