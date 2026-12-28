# Storage contracts, migration graphs and the apply protocol

**Status:** a design note, written 2026-12-28; recorded as [row 326](./metakit/decisions/326.md) (open). Nothing here is built unless it says **built**. It extends [W12 item 11](./metakit/workstreams/W12/item-11.md) ([`metakit-migration-DESIGN.md`](./metakit-migration-DESIGN.md), built) and draws on the operational design of Prisma ORM 8's migration graph and database policies (published 2026-12-23) without adopting its second model of stored data. It proposes no Stage 1 surface now: under [the plan](./metakit-PLAN.md) §7 the soundness sequence runs first, and no new surface starts before the W1, W2 and W4 gate. Design notes may be written beside the sequence.

**What this note answers.** MetaKit already has a declarative migration value with readers, proofs, SQL lowerings and history crossing. It has no way to name the stored contract a migration starts and ends at, to compose independently authored migrations into a graph across branches and storage spaces, to plan the path a particular store needs, or to apply a plan safely and verify it afterwards. The plan is to add those as **readers and a host protocol over existing values**, not as a parallel migration system.

## 1. What already exists, and what the boundary is

**Built (W12 item 11, `metakit-migration-DESIGN.md`; row 260):**

- `Migration.make/carry/compose/chain/reversible/rollback` — a migration is a value over existing expressions, with `when`, `transform` and `ensures`.
- `Migration.machine` with `keep`, `upcast` and `retire`; `MachineMigration`; `History.replaySegment`, `crossSegment` and `upcastCommand`.
- `Prove.migration`, `Prove.migrationChain`, `Prove.roundTrip`, `Prove.machineMigration`, `Prove.implies`, `Prove.direction`, `Prove.schemaDirection` and `Prove.diffDirection`.
- `Sql.migrationPreflight`, `migrationUpdate`, `migrationSelect`; `Compile.migration`.
- `migrationHashes`; `Tooling.manifest` and `semanticDiff`; `EvidenceStore`.

**The boundary in item 11 stands.** MetaKit owns the pure migration value, its proofs and checks, SQL lowering and history crossing. DDL execution, ledger and signature tables, batching and recovery stay in host/storage adapters (Stage 2/3). This note designs the missing pure values and the protocol between them and those adapters; it does not move database I/O into `packages/metakit`.

**Not built:** contract versions, migration graphs, refs, plans, signatures, ledgers, apply protocol, target atomicity facts, or the CLI views over them.

## 2. The model

Seven concepts, each derived from something MetaKit already has.

| Concept | Meaning | Built from / owned by |
| --- | --- | --- |
| **Space** | One storage boundary that evolves independently: a server root, a table family, browser storage, or a package-owned table set | Existing root/table/Schema declarations (`Root.server({ tables })`, item 52, W7 roots) |
| **Contract version** | A digest over a Space's stored semantics: layout plus state Schemas, invariants/checks and declared row policies | Existing `SchemaRepresentation`/interface hashing and content-hash domains; the **semantic** node of the graph |
| **Layout hash** | The physical form a database must match | Derived from the contract's table/Schema descriptors |
| **Migration edge** | A `Migration` (and, for a machine-backed Space, its `MachineMigration` and history-upcast compatibility) from one contract version to another, with declared dispositions | Existing migration values plus `from`/`to` version references; no second migration language |
| **Ref** | A named target contract version with policies, committed with the migrations | A typed reference to a contract version (rule 22), not a magic string |
| **Plan** | The pure result of planning from a store's recorded version to a ref: ordered edges and steps, pre/post checks, proof and policy verdicts, consent requirements | Graph planner plus existing `Prove`, `Sql.migration*`, `Migration`, `History` and evidence keys |
| **Signature / ledger** | The store's record of which contract version it claims to match, and the append-only list of edges and steps actually applied with their verification evidence | Host adapter, following the same hash, redaction and verification rules as `History` |

**Node identity is the contract version, not the layout hash alone.** Prisma names a state by its database layout; that is stable against text edits, but it makes a data-only migration a self-edge with no ordering, hides an invariant-only change, and cannot express a transition/guard-only change that affects pending commands and history. A contract version hashes the stored semantics; its layout hash is one derived part. Consequently:

- a data-only migration (or one that strengthens an invariant without changing layout) moves between distinct contract versions that share a layout hash;
- a store's "matches" status means the physical layout matches **and** the data meets the contract's declared checks where they were verified — not that the tables merely look right;
- a change that touches only a machine's transitions, guards or `History` pins is a **protocol compatibility edge** for resume envelopes and pending-command upcasting, not a storage migration edge.

## 3. Graph laws

The graph is data: nodes are contract versions; edges are migration values with endpoints and consequences. A planner is a pure function over a graph, a store signature and a target ref. These laws define what the graph may answer.

1. **One representation.** A contract version is derived from the Space's declarations and hashing code. An emitted contract artifact is checked: re-deriving it must produce the same hash. No editable second schema or copied contract file.
2. **Edges wear existing values.** An edge contains or points to a `Migration` (and machine/history dispositions), never opaque SQL or a hand-written callback in its core. A structural edge may be proposed by `Tooling.semanticDiff`; an authored data migration is an edge whose endpoints differ semantically (possibly sharing a layout hash). Opaque steps are labelled as such and are visible to policy (§5).
3. **Every active head has a path.** Planning a merge must leave a path from every supported head to the merged version, or `check` names the orphan. A merge node may have incoming edges from several heads. Planning one edge from only one branch and reconciling the others with a direct `update` is not an accepted production path.
4. **Path choice requires data agreement.** Where two paths exist between the same contract versions, they may be chosen freely only when their composed migrations are proved or tested equivalent on data (composition laws, generated inputs, `Prove.migration`/`roundTrip`), or where an explicit merge edge says how the data reconciles. Shortest-path and creation-time tie-breaks are never used to choose between data migrations. A graph that cannot show agreement refuses by name rather than picking silently.
5. **An edge covers a machine's whole footprint.** For a machine-backed Space it carries the state migration, pending command/answer upcasting (`Migration.machine`, `upcastCommand`) and history-segment crossing (`crossSegment`, `replaySegment`), each with evidence or a named refusal. A stored state is not migrated if old history or an in-flight command can no longer be read.
6. **Composition is the edge algebra.** Sequential composition is `Migration.compose`/`chain`. Squashing a chain into one edge is composition with an equivalence proof; splitting is replacing an edge with its chain. The ledger stays append-only and records what actually ran; history is never rewritten.
7. **References are typed and resolved once.** A ref names a contract version; `@contract`, `@db` and `@empty` are reserved targets/tokens with stated meanings. `check` resolves every ref and edge offline and refuses a missing or malformed endpoint.
8. **Retention follows live signatures.** An edge required by a live store's signature cannot be deleted until a plan reaches it or a retention policy says otherwise; an unreachable ref is an error, not a silent reset.

## 4. Plan, apply and verification

A migration **plan** is a pure value, not an execution side effect. It names the edges on the chosen path, each edge's ordered steps (with stable identities derived from the edge hash and position/label), the preconditions and postconditions available as MetaKit expressions or lowered SQL where the target supports them, the proof evidence keys it relies on, and its policy verdict and consent requirements. Dry-run is printing the plan; there is no second format.

The host applies a plan:

- **Closed operations.** The host applies only steps from the plan value. An opaque or raw-SQL step must be labelled as such; a strict policy refuses it rather than pretending to check it.
- **Pre/post verification.** Before the first edge the host verifies what it can of the starting state; after each step it verifies the postcondition where the target supports it. A signature alone is a claim, not evidence (rule 302 C); its standing is reported as `verified`, `claimed` or `unknown`. Policy states which standing production requires.
- **Retry and partial failure.** A failed apply stops and records a named partial state with what ran and what it left. Retrying re-checks the last step's postcondition before skipping it; "the ledger says done" is not sufficient evidence. Where an engine cannot run DDL transactionally (MySQL auto-commit, MongoDB partial writes), that is a declared target fact, not hidden behind one promise of atomicity.
- **Ledger.** Append-only: each applied edge/step records its hash, resulting contract version, verification standing and evidence keys (the existing `EvidenceStore` is reused). A rollback is another planned edge applied the same way, with its own pre/postconditions and loss declaration; `ReversibleMigration.equivalence` says how close the return trip is.
- **Reconcile mode.** Dev/test may change a store directly to match a contract; production policy decides whether `migrate` and/or `reconcile` are allowed. As with Prisma's change policy, a pipeline should not silently gain the reconcile mode.
- **Target capabilities.** What a target can verify, whether its DDL is transactional, how its ledger is written and what recovery is possible belong to the target contract (W6), not to a provider branch in the planner.

## 5. Policy and loss

Policy is a check on the plan's values, not a regular expression over generated SQL.

- **Settings and outcomes.** Like Prisma's database policies, a Space declares a change policy (which operations may change it), a data-loss policy and an access-widening policy, with three outcomes: allowed, explicit consent required, forbidden. Strict environments also refuse `Unknown`; no policy treats an unanswered question as permitted (rule 2).
- **Two-sided policies.** A ref declares the policies a target environment should have; the store records the policies it has. Planning and applying compare them; a mismatch is an error, and changing them is a separate, explicit act that names the change, never a flag a deploy pipeline passes by default.
- **Loss is classified, not guessed.** For every removed or changed field, arm or path an edge declares a disposition: carried, transformed, retired with a reason (as `Migration.retire` does for arms), or dropped with a witness of what is lost. `Prove.roundTrip`, `ReversibleMigration.equivalence` and `Prove.direction`/`implies` classify whether a transform preserves data and whether an invariant became stronger, weaker, equal, incomparable or unknown. Consent names what is lost through typed references (the path, field or arm), not a free-form flag.
- **Access widening is implication.** Redaction flow (`redactedFlow.ts`), row policies and guards decide who may read or write. Replacing a policy is compared with the old one by implication: a new policy that admits more is widening; `Unknown` is refused by a strict policy. This generalises Prisma's syntactic check, which cannot see a replacement or raw SQL.
- **Checked at plan time and apply time.** `plan` refuses to emit a plan the ref's policy forbids; `apply` refuses to run one the store's policy forbids. Opaque steps are named in the verdict so a reader can see what the policy could not decide.

## 6. Spaces and MetaKit UI

A Space is the unit of independent evolution and policy, but an application plan is composed across Spaces:

- Every `Root` or table family declares its Space and contract version. An App-level plan orders Space steps to satisfy cross-space obligations (foreign keys, relations, invariants spanning tables) and names the spaces it touches.
- A browser `Root.storage` record carries its contract version. On load or cold resume, an older record follows a planned migration path to the current Space version, or is refused by name; it is not silently dropped. The resume envelope carries the same version so a page whose shape differs takes over or migrates deliberately, never by accident.
- Server-root installations record signatures and ledgers through the same host protocol. Package-owned Spaces follow the same rules, so a package can ship declarative migration values rather than unchecked code; the host still applies policy and proofs uniformly.
- History and journal entries stay readable across versions through the edge's history crossing (§3 law 5). A plan that cannot upcast old history says so before applying the storage step.

## 7. Ownership and stage placement

| Layer | Owns | Stage / condition |
| --- | --- | --- |
| `packages/metakit` | Contract-version derivation, edge/ref/plan values, graph planner and its laws, policy verdicts and loss classification, extensions to existing readers | Stage 1, **after** the W1/W2/W4 gate and §7 step 6; design now |
| Stage 2 host adapters (`packages/metakit-ui` and later storage packages) | DDL execution, signatures, ledgers, pre/post queries, retry, partial-failure states, reconcile mode, ref files and installed policies | Stage 2/3 (W7 cuts and later) |
| W6 target contract | Per-target capabilities: pre/post checks, transactional DDL, ledger atomicity, recovery | W6 step 3, extended by this note |
| W9 tooling | `plan`, `graph`, `status`, `check`, `log` as views over the planner and host ledger; JSON output and errors that name the next command | After a named consumer asks |
| W8 skill and docs | The contract-change workflow: change definition → inspect affected claims/queries → plan from a ref → dry-run, verify, policy → apply | When the surface exists |

## 8. Seams (rule 47)

This note adds concepts but no reader in `src` yet. Before any code merges, the seam map (`packages/metakit/docs/seams.md`) gains the rows this design creates:

- **Identity of a stored contract** — one derivation of contract version and layout hash, consumed by migration edges, refs, plans, `check` and the host signature; it must call the existing hashing and schema-identity kernel (`Hash`, `Artifact.schemaInterface`/`schemaFingerprint`, `schemaSame`) rather than a second serializer. **Before:** no row. **After:** new row, no *own copy* cell.
- **A migration path and its plan** — graph planning, path composition, policy verdicts and host apply all read one plan value and the same migration/history answers (`Migration`, `History.crossSegment`, `Prove.migration`, `Sql.migration*`). **Before:** migration readers exist but no path/plan concept. **After:** new row; any host or CLI path computation must consume the planner.
- **Verification standing** — `verified` / `claimed` / `unknown` follows the existing evidence and standing rules (rule 46, rule 302 C) and is reported by `status`, `plan`, `verify` and the ledger alike. **Before:** rule only in prose. **After:** one answer every reader asks; the targeted test must fail if a signature is treated as verified.

No second history, schema language, hash function or policy language is introduced. The agreement tests the design owes are generated graph-law tests (round-trip refs, every-head reachability, path-equivalence refusal, composition/squash/split, retry postcondition recheck) beside the seam-map rows; they are named in the build order below.

## 9. Build order and done when

Nothing here is built, and no published surface lands before the W1/W2/W4 gate and §7 step 6. This note is design only until then.

1. **Review.** This note takes a design review by the other model family and a security review of stored formats, the ledger and the host boundary before any code (§9.1 point 6). Decisions still to record: the contract-version hash domain and contents; whether the graph/planner lives in `@doeixd/metakit/migration` or a tooling entry; the policy names and loss classes.
2. **Pure MetaKit values.** Contract version and layout hash derivation; Space, Edge, Ref and Plan values; graph planner and the laws of §3; policy verdicts, dispositions and loss classification; tests and mutations named by the seam section.
3. **One host apply target.** A host adapter for one target with ledger, signature verification, pre/post checks, dry-run and retry, proving the protocol on a real database; W6 records the target capabilities.
4. **W7 integration.** Roots, resume envelopes and browser storage declare and migrate contract versions; server roots record signatures and ledgers; history crossing is required for machine Spaces.
5. **CLI and skill.** W9 exposes the planner and ledger views once a consumer asks; W8 teaches the workflow.

**Done when:** the laws of §3 hold on generated graphs; the protocol passes dry-run, apply, retry and policy tests on one target with a partial-failure case; every seam-map row has no *own copy* cell; a migration across two Spaces with a history upcast and a refused policy is checked end to end; and the reviews named in step 1 have approved.

**Deliberately out of scope:** an ORM query layer (`combine`, fragments, scopes, middleware); raw-SQL or callback migrations in the core; layout-only node identity; shortest-path selection over data migrations; and any new surface before the gate.
