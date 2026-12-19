# Are we using Effect's built-ins? An audit

*2026-12-14. Effect 4.2.0 as installed. Read-only audit; nothing in the packages was changed.*

## The problem

Every time we write our own version of something Effect already ships, two things go wrong.

- We pay for it twice: in code to maintain, and in bugs Effect has already fixed.
- Effect code and ours stop fitting together. A caller has to convert between our type and Effect's.

`AGENTS.md` sets the bar ("At home in Effect"). Our code should use Effect's Schema, traits, Layers, data types and conventions wherever they mean what we mean. Where our meaning differs from Effect's, the code should say how and why.

The maintainer asked whether we meet that bar. Mostly, yes. The heavy packages already build on Effect's Schema, `Match`, `Option`, `Result`, `Stream`, `Layer`, `Request`/`RequestResolver`, `KeyValueStore`, `Redacted` and the test clock. The gaps are of three kinds:

- **Bugs in small helpers we wrote ourselves.** Effect's version would not have them. One crashes `foldkit-sync` on pages served over plain HTTP.
- **Divergences that are right but say nowhere why.** The next agent would undo them in good faith.
- **One convention we skip almost everywhere.** Effect asks for `Effect.fn` or `Effect.fnUntraced` instead of a function that returns `Effect.gen`.

Each finding below falls into one of three groups:

- **(A) Should switch.** Effect has the same meaning, and switching is worth what it costs.
- **(B) Right, but undocumented.** We are right to differ from Effect. The finding says where to write down why.
- **(C) Right as is.** Nothing to do.

## How a switch was judged

A built-in replaces our code only when all of these hold:

- **Same meaning.** It does what ours does on every input we care about, not just the common ones.
- **Bytes on a page.** MetaKit's `./lowered` entry is the code a compiled step runs on a page. It imports no Effect by design (`packages/metakit/src/lowered.ts:1-13`), and other pages have byte budgets.
- **Stability.** Effect marks each export `@stability stable` or `unstable`. All of `effect/crypto`, `effect/encoding/Sse.ts`, `Arbitrary.ts` and `effect/reactivity` are unstable. `Equal`, `Hash`, `Schedule`, `Cache`, `Random`, `Result`, and the `Hex` and `Base64` encoders are stable.
- **Soundness.** MetaKit deliberately does not trust live objects: a getter or a Proxy could answer differently each time it is read. A content hash must also come out the same in every process and every version. Effect's `Hash` promises neither.

## (A) Should switch

### Ranked list

| # | Where | Ours | Effect's | Size |
|---|---|---|---|---|
| A1 | `sync/src/sync.ts:802`, `sync/src/indexedDb.ts:275` | bare `crypto.randomUUID()` | `SecureRandom.uuidV4` | about 3 sites |
| A2 | `sync/src/transport.ts:578-580`, `remote/src/outboxStore.ts:481-490`, `remote/src/liveReads.ts:27-33` | exponential backoff with jitter, written three times | `Schedule.exponential`, `jittered`, `modifyDelay`, `recurs` | about 20 lines |
| A3 | `guard/src/serverMembers.ts:72` (used at 596, 875-878); `entity/src/conformance/operator.ts:105` | `JSON.stringify(a) === JSON.stringify(b)` | `Equal.equals` | about 3 lines |
| A4 | `entity/src/pairCheck.ts:118-124` | recognises an error by its message prefix | a typed error class | small |
| A5 | `remote/src/sse.ts:40-110` | our own SSE frame parser; error frames read field by field with `Predicate` | a Schema for the error frame; `effect/encoding/Sse.ts` | small (Schema), medium (parser) |
| A6 | `media/src/describe.ts:33,36`, `media/src/server/fileStore.ts:61`, `ssr/src/pageCache.ts:100`, `agent-mcp/src/http.ts:165` | hex and base64 by hand | `effect/encoding` `Hex.encode`, `Base64.encode` | about 5 one-liners |
| A7 | `remote/src/outbox.ts:491` | `Schema.decodeUnknownSync(StoredWrite)(JSON.parse(text))` | `Schema.fromJsonString(StoredWrite)` | 1 line |
| A8 | `metakit/src/kept*.ts`, `conformance.ts:280` | `{ ok: true, … } \| { ok: false, refusal }` unions | `Result` | about 8 files |
| A9 | about 260 functions across packages (remote 77, metakit 70, cms 23, sync 21) | `(…) => Effect.gen(function* () {…})` | `Effect.fnUntraced`, or `Effect.fn("name")` for a span | mechanical, per package |
| A10 | five copies (see A10 below) | sorted-key "canonical JSON" | none in Effect: share one of ours | small to medium |
| A11 | `metakit/src/schemaChecks.ts:4,170` | the comment says "Effect 4.1.4" | the table is complete for 4.2.0 | 2 words |

### Details

**A1. Sync crashes over plain HTTP.**
- Browsers define `crypto.randomUUID` only in a secure context (HTTPS or localhost). Both sync sites call it unguarded.
- Remote already handles this. `remote/src/client.ts:240-250` (`mintOperation`) falls back to `getRandomValues`.
- Effect's `SecureRandom.layerWebCrypto` (`effect/src/crypto/SecureRandom.ts:282`) draws from `getRandomValues`, so it works on any page. `uuidV4Unsafe` (`:324`) is the same thing outside an Effect.
- Both sync sites already run inside an Effect, so `yield* SecureRandom.SecureRandom` fits. Tests also get a source of ids they can replace.
- **Decision:** switch sync to `SecureRandom.uuidV4`. Switch `mintOperation` to `uuidV4Unsafe` and delete its hand-written fallback.
- The module is `unstable`, but the project already depends on 4.1's `effect/crypto` for UUIDs (`traps-effect-4.md`, second bullet).
- Measure the bytes this adds to a page with `foldkit-bundle` before merging.

**A2. Backoff is written three times.**
- The `sync` copy draws its jitter from `Math.random`, so a seeded test cannot reproduce it. It also counts failures by hand against `maxRetries`.
- Effect has the same formula:
  - `Schedule.exponential` (`effect/src/Schedule.ts:1059`)
  - `Schedule.jittered` (`:1419`), which multiplies by a factor between 0.8 and 1.2, our range
  - `Schedule.modifyDelay` (`:1318`) for the cap
  - `Schedule.recurs` (`:1497`) for the retry limit
- The `sync` loop also resets on a healthy connection. Check that this maps to a schedule restarted per connection before replacing the `while` loop.
- The outbox takes an attempt number and returns a delay. For that copy a single shared helper may fit better than `Effect.retry`.

**A3. Guard compares stored values by their JSON text, which depends on key order.**
- A store that reorders keys makes an unchanged value look changed. Postgres `jsonb` does this; D1's JSON functions can too.
- The result is a false revision conflict, or a false "field changed" that applies a stricter write rule. It fails safe, but wrongly.
- `Equal.equals` (`effect/src/Equal.ts:125-187`) compares plain objects key by key, in any order, and is stable.
- It differs on one point: it counts a key whose value is `undefined`. Stored values are JSON and never hold one.
- The same swap applies to the equality uses of `stableStringify` in `remote/src/law.ts:71-72`, `scenario.ts:197` and `active.ts:82`. Those have lower stakes. Remote's encoding also tells `-0` from `0`, which `Equal` does not, so check each site.

**A4. Error recognised by message text.**
- `build()` catches whatever `transitionOf` throws and tests `message.startsWith('[foldkit-entity] transitionOf')`.
- Rewording that message in `write.ts` would silently turn a "cannot read this write" verdict into a crash, or a crash into a verdict.
- Fix: have `transitionOf` throw a dedicated class, and test it with `instanceof`.
- The file already has `Unreadable` (`:52`). Since this is thrown control flow, a class of its own is enough (see B7).

**A5. The SSE client parses by hand.**
- `parseFrame` splits lines on `\r\n|\n` only. The SSE standard also ends a line with a lone `\r`.
- Error frames are read with ad-hoc `Predicate` checks (`:94-110`) rather than a Schema. Every other wire answer in Remote is decoded through a Schema.
- **Do now:** decode the error frame through a `Schema.Union` of the unauthenticated, refused and failed shapes. This uses only the stable Schema API.
- **Then:** consider `effect/encoding/Sse.ts`:
  - `makeParser` (`:279`) and `decodeDataSchema` (`:237`) on the client
  - `encode` (`:452`) in `remote-server/src/fetch.ts:284,309`, which also writes frames by hand
- Sse is `unstable` and brings in `Channel`. Measure the page bytes first; a Remote page already carries `Stream`.

**A6. Hex and base64.**
- `effect/encoding/Hex.ts:39` and `Base64.ts:45` are stable, pure and tree-shaken.
- `btoa(String.fromCharCode(...bytes))` in `describe.ts:36` also overflows the call stack on a large input.

**A7.** The lines just above it already use `Schema.fromJsonString`, the 4.2 spelling (`effect/src/Schema.ts:9831`). This one should match.

**A8. `{ ok }` unions where `Result` means the same.**
- These `kept*` files already import Effect and are not reached from `./lowered`.
- `Result.match` makes each use exhaustive.
- The same shape in `lowered*.ts`, `compileStep.ts` and `compileLower.ts` stays as it is (C): it runs on a page without Effect.

**A9. Effect's own convention for functions that return an Effect.**
- `node_modules/effect/CLAUDE.md` asks for `Effect.fn("name")` where a trace span helps and `Effect.fnUntraced` elsewhere. It says not to write a function that only wraps `Effect.gen`.
- `Effect.fnUntraced` (`effect/src/Effect.ts:25045`) is used nowhere. `Effect.fn` (`:25174`) appears in 13 files.
- Library internals take `fnUntraced`: the same laziness, nothing extra per call. Public service methods take `Effect.fn("Package.method")`, so a user's tracer shows our spans.
- Do it one package at a time, after other work in that package lands. This is low priority.

**A10. Five canonical-JSON writers.**
- The copies:
  - `metakit/src/hash.ts:77-128` (RFC 8785 key order; refuses `-0` and non-finite numbers)
  - `remote/src/queryIdentity.ts:91-103` (`stableStringify`; encodes `-0`, `NaN` and bigint)
  - `sync/src/serverJournal.ts:300-305`
  - `durable/src/journal.ts:537-555` (handles non-plain objects and a `__proto__` key)
  - `successor/src/journal.ts:117-125`
- Effect has no such function. A search of `effect/src` for canonical or stable stringify finds only the AI and MCP code.
- So the fix is not a switch to Effect. It is one module of ours, with the differences above stated as options or as separate, named functions.
- The three journal copies all decide idempotency, so their drifting apart is a correctness risk.

**A11.** A check of every `effect/schema/is*` identity in 4.2.0's `Schema.ts` against `schemaChecks.ts` and `schemaNumericChecks.ts` finds them all classified. `isInt` goes through `intCheck.ts`. Only the comment is stale.

## (B) Right to differ, but say why

Each entry is a divergence that is correct. Each needs a sentence at the place named, so nobody "fixes" it.

| # | Ours | Why not Effect's | Write it in |
|---|---|---|---|
| B1 | MetaKit content hashes: canonical JSON and a synchronous SHA-256 (`metakit/src/hash.ts`, `hashSha256.ts`); FNV-1a over key text in `keyedIndex.ts:131-136` | `Hash.hash` is 32-bit and per process. It gives a function or a by-reference object a random hash (`effect/src/Hash.ts:117-176`, `random` at `:214`) and caches by object. A content hash must be identical in every process and version. `Digest` is async and unstable. `keyedIndex` runs on a page with no Effect. | `hash.ts` header and `docs/semantics.md` ("Content hashes"); `keyedIndex.ts` header |
| B2 | Remote's query identity text (`queryIdentity.ts`) | It is parsed back (`queryRequest.ts:28`), names live lists on the server, sizes snapshots, and must not collide. `Hash` collides. `PrimaryKey` (`effect/src/PrimaryKey.ts`) is only an interface with no canonical form. | `queryIdentity.ts:70-83` |
| B3 | `memoRead` and the weak maps (`remote/src/memo.ts`, `layers.ts:43-85`) | `Cache.make` (`effect/src/Cache.ts:297`) keys by `Equal`, holds keys strongly, and is effectful. Ours is weak, synchronous, and runs inside a pure `update`. | `memo.ts:14-18`; `docs/design/384-read-memo-DESIGN.md` |
| B4 | The in-flight table in `remote/src/coalesce.ts:280-346`, on top of `Request` and `RequestResolver` | Effect's request cache does not count waiters per key or cancel late. | `coalesce.ts` header |
| B5 | `RemoteData` (six states) | `AsyncResult` (`effect/src/reactivity/AsyncResult.ts`) has no NotFound. Its Failure carries a `Cause`, not a serialisable `RemoteError` with the previous value. It is unstable and part of the Atom family. | `remoteData.ts` header |
| B6 | SHA-256 through `crypto.subtle.digest` (media, ssr, `sync/src/serverJournal.ts:307`, remote-server) | `effect/crypto/Digest.ts` is unstable and adds a service every caller must be given. Durable keeps `@noble/hashes` for runtimes without `crypto.subtle`, and already says so. | one line in `docs/agents/traps-effect-4.md` |
| B7 | Classes that extend `Error`, thrown inside synchronous callbacks (`entity/src/queryErrors.ts:12`, `metakit/src/fnGuardPlan.ts:82`, `abstract/support.ts:14`, `bundle/src/placed.ts:114`, `host/src/node.ts:38`) | A failure in the Effect channel is a `Schema.TaggedError`. A synchronous throw caught nearby gains nothing from being one. | the rule, once, in `docs/agents/traps-effect-4.md` |
| B8 | Seeded generators (`mulberry32` and kin) in `metakit/src/temporalWalk.ts`, `foldChecks.ts`, `writeChecks.ts`, `entity/src/conformance/tuples.ts`, and about 25 test files | `Random.withSeed` (`effect/src/Random.ts:316`) works only inside an Effect. Effect does not document its generator's sequence as part of its contract. A walk's printed seed must replay the same order outside an Effect and after an upgrade. | `temporalWalk.ts` header. Also share one generator between the test files (a small A). |

## (C) Right as is

- **Schema identity through `SchemaRepresentation`.**
  - `metakit/src/schemaInterface.ts:262` projects `SchemaRepresentation.toRepresentation(SchemaAST.toType(ast))`, with the reasons recorded in decision rows 8 and 97.
  - The portable-programs design note had planned to hand-build a reversible Schema form of 1,500 to 2,500 lines. The review (`docs/design/metakit/probes/portable-design-review.md`, "Use Effect's own reversible Schema form") showed Effect's `toJson`/`fromJson`/`fromRepresentation` with revivers already round-trip it. Row 249 adopted this.
  - That was the largest would-be rebuild of an Effect built-in, and it is settled.
- **The Schema-guided copy and freeze** (`metakit/src/stateCopy.ts`, `schemaFreeze.ts`). Decoding with Schema would read a live object's getters and Proxy traps more than once. The copy reads each once, and its header says so.
- **The page path without Effect.** This covers `lowered*.ts`, `loweredBase.ts`'s `Refusal`, and the `{ ok }` results there (`lowered.ts:1-13`).
- **Order.**
  - `entity/src/rowOrder.ts` `byCodePoint` exists because `Order.string` compares UTF-16 code units, while SQLite and Postgres compare bytes. `collation.ts`'s ASCII fold also matches SQLite. Both say why.
  - MetaKit derives Effect `Order` and `Equivalence` from its own total order (`metakit/src/ops/traits.ts`).
- **JSON Schema.** `entity/src/jsonSchema.ts` is a thin wrapper over `Schema.toJsonSchemaDocument`. `agent/src/jsonSchema.ts` is a near copy; merging the two is optional.
- **Field words.** `entity/src/words.ts` reads Effect's annotations and covers the 4.x loss of `title` under a check (`traps-effect-4.md`).
- **Remote's default clock.** `Date.now` is the default in `remote/src/domain.ts:1211-1214` because it is read inside a pure `update`. The clock can be replaced, and `Clock` is used wherever there is an Effect.
- **Identity caches.** The `WeakMap` caches keyed by object identity in entity and MetaKit are right; `Cache` keys by `Equal`.
- **MetaKit's graph.** `metakit/src/graph/*` is a dependency graph specific to its domain, and `tooling.ts` reports a cycle's path. Effect's `Graph` would not give the path.
- **Tag branching.**
  - MetaKit's `switch (x._tag)` blocks end in `default: return x satisfies never`, and its open tags carry the `// tag-check: open` marker.
  - Form and entity switches have no catch-all.
  - `pnpm tags:check` already guards the rest.
- **Small swaps not worth making.** `JsonPointer.escapeToken` (`effect/src/JsonPointer.ts:44`) for `temporalObligations.ts:143`, and `Order.string` for `hash.ts`'s `byCodeUnits`.
- **Form validation.** `Schema.decodeUnknownResult` per key, with Effect's own messages. The submit-time whole-input decode (`form/src/form.ts:1514-1526`) could pass `{ errors: 'all' }`. This is optional, because per-key checks already report each field.

## Where we already use Effect well

- **Schema throughout.**
  - Wire errors are `Schema.TaggedError`: 14 in Remote, plus all of `sync/src/errors.ts`, durable and ssr.
  - JSON goes through `Schema.fromJsonString` and `Schema.toCodecJson`.
  - JSON Schema comes from `Schema.toJsonSchemaDocument`.
  - MetaKit hashes return `Result`, with `Unhashable` as a tagged error.
- **Remote's plumbing.**
  - Batching uses `Request.Class` and `RequestResolver.makeGrouped` (`coalesce.ts:113,362`).
  - Storage uses `effect/persistence` `KeyValueStore` (outbox, snapshots).
  - The wire uses `effect/rpc` `RpcClient` (`rpc.ts:7`).
  - Deadlines use `Effect.timeoutOrElse` plus a `Context.Reference` (`deadline.ts`).
- **`auth`** takes credentials as `Redacted<string>` (`auth/src/server.ts:25,157`).
- **`durable`** retries on `Schedule.jittered(Schedule.spaced(…))`, which is the pattern A2 asks for.
- **`Match` and `Option`** are everywhere: 152 files import `Match`, and MetaKit has about 850 `Option.Option<` types.
- **Tests.**
  - About 48 test files drive time with `TestClock`, not fake timers (6 use `vi.useFakeTimers`).
  - MetaKit's conformance and pair checks use Effect's own `Arbitrary` module (`conformanceValues.ts`, `pairs.ts`).

## Not settled here

- **Sync's own WebSocket framing** (`sync/src/transport.ts:159,167,471,525`) next to `effect/socket`. The protocol is specific to sync; the socket layer under it might not need to be. Not compared.
- **`sync/src/indexedDb.ts`** next to `@effect/platform-browser`'s IndexedDB store. Its compare-and-set on `revision` (header, lines 4-13) has to survive any switch. Not compared.
- **`@effect/vitest`.**
  - No package depends on it. The only copy in the store is `4.0.0-rc.117`, pulled in by something else.
  - About 719 test files run Effects with `Effect.runPromise` or `runSync`.
  - Whether a release built for 4.2 exists was not checked, so adopting `it.effect` is left open.
- **Page bytes.** What A1 and A5 add to a page was not measured.

## Order of work

1. A1, the crash over plain HTTP.
2. A3 and A4, the two places where the wrong answer is silent.
3. A2, A7, and the error-frame Schema in A5.
4. A10, sharing canonical JSON across the journals.
5. The (B) sentences, all of them, in one pass.
6. A6, A8 and A11.
7. A9, one package at a time, and the SSE parser half of A5 once its bytes are measured.
