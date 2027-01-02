/**
 * What each format admits where its caller states no limits (`takeWire`). An
 * artifact, a bundle and a batch take theirs from `ArtifactLimits`, and a key
 * from its own Schema (`keyCodec.ts`); the rest are here, each with its reason.
 * Depth is bounded in all of them, because every reader after the copy goes
 * down a value by calling itself. A count is bounded where the value may be
 * live: an object held twice at each level doubles at every level, so a small
 * one can stand for more values than any reader finishes.
 */
import type { WireLimits } from './wireTake.js'

/**
 * A manifest nests five levels (its definitions, one, its canonical texts,
 * their nodes), so ten admits every one and refuses the rest by its Schema's
 * own message where it is a near miss. A million values is about 60,000
 * definitions; its texts are one canonical text each, held to the 16 MiB the
 * command line reads of a file.
 */
export const MANIFEST_LIMITS: WireLimits = {
  maxDepth: 10,
  maxValues: 1_000_000,
  maxString: 16 * 1024 * 1024,
}

/**
 * A runner's answer holds a whole next state and every emit, which the
 * application's Schemas bound, not the package: 256 levels is far past a state
 * a person writes and well inside what a call stack holds, and a million
 * values is a state of 100,000 rows of ten. Text is the state's own.
 */
export const HOST_ANSWER_LIMITS: WireLimits = {
  maxDepth: 256,
  maxValues: 1_000_000,
  maxString: Infinity,
}

/**
 * A kept entry is JSON text the store already holds in memory, which cannot
 * hold one object twice, so its length bounds its count; only depth is left.
 */
export const KEPT_ENTRY_LIMITS: WireLimits = {
  maxDepth: 256,
  maxValues: Infinity,
  maxString: Infinity,
}
