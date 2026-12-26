/**
 * Whether the conversion a read may end in changes no value of a Schema, as
 * `resultOf` (`logicalSchema.ts`) worked it out. Apart from that walk, so the
 * maker of a path can ask for its answer on a page that holds no Schema.
 */
import type { SchemaAST } from 'effect'
import { facts } from './platform.js'

/** One answer per Schema a read has ended in; each dies with its Schema. */
export const keptSchemas = /* @__PURE__ */ facts<SchemaAST.AST, boolean>()
