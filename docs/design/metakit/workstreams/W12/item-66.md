# W12 item 66: A step keeps its state a value of its Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 66". The workstream's needs and its closing done-when are in its index.

**The claim ([row 246](../../decisions/246.md)).** A step never produces a state its Schema rejects, for any state value (plain data, proxies, getters, accessors, class instances, values that change between reads, values shared with the caller), provided the JavaScript platform's intrinsics (the built-in prototypes and constructors, `Object.prototype`, `globalThis`'s built-ins, and Effect's own modules) are not modified while a check runs. Code a caller supplies that runs during a check (a proxy's trap, a getter, a Schema filter or transformation) must not modify them, as a filter must not be impure. To hold the claim against code that may, run under SES's `lockdown()`, which MetaKit and Effect run under unchanged (`test/lockdown.test.ts`). The Schemas a caller gives MetaKit are frozen when it takes them ([row 247](../../decisions/247.md)); Effect's module objects, which lockdown leaves writable, stay the program's to leave alone.

**Status (2026-12-21).** In progress. Part (a) built, with fourteen soundness reviews; the last found no High and its Mediums are fixed (row 250). The confirming review after it is owed (none found). Part (b)'s first optimization is admitted (row 229); its 1.1 times gate is not met. The latest notes are below. Added by [row 215](../../decisions/215.md), which decides the question the provers' round-2 soundness pass left. Split by [row 225](../../decisions/225.md) into two parts:
- a reference, built first;
- optimizations, admitted one at a time.

**Why it is split.** Five design reviews of row 215 found 8, 6, 5, 4 and 5 Highs ([first](../../probes/design-review-row215-2026-12-12.md), [second](../../probes/design-review-row215b-2026-12-12.md), [third](../../probes/design-review-row215c-2026-12-12.md), [fourth](../../probes/design-review-row215d-2026-12-12.md), [fifth](../../probes/design-review-row215e-2026-12-12.md)). Nearly all were in the shortcuts, not in the guarantee. The shortcuts are splitting a Schema into separate checks, reusing a result, skipping an unchanged subtree, and reading footprints through parsed views. Each one has to reproduce exactly what Effect's parser does. So:
- **Part (a)** is the reference stage. For each *occurrence* (an owner Schema at a place the step selected), it runs the *whole-check oracle*: Effect's synchronous type-side check of the final candidate there, plus the decoded-form test on the exact stored value under the interpretation Effect accepted (a class also owes its field struct). It does no decomposition, no reuse and no skipping. It is sound because it uses Effect's parser itself.
- **Part (b)** holds the optimizations: row 215's obligation plan, parser-shaped tree, views, roles, row receipts and discharges. Each is admitted only when a generated differential test shows it gives exactly part (a)'s verdict and first refusal, and after its own design review.

No finding is left open for the maintainer.

**Part (a) (2026-12-12).**
- *The oracle, built* (`762adfbd0`, fixed in `e97eb2295`): `src/wholeCheck.ts`. One type-side parse read through its `Cause` (`Invalid` at a translated stored path, `Unavailable` for a suspension, any other defect rethrown); decoded form under the member Effect accepted, with `Schema.Class` fields, `Struct({})`, records by every role, held lists (a partial one refused), sets and `Option`; `unwalkable` for binding. Tests: `test/whole-check.test.ts`; mutations in `test/written-stage.mutations.ts`.
- *The stage, built and parked, not committed.* `Written` in `StepOrder`, `Why.Invalid({ origin, at })`, `Why.Unavailable({ stage, at })`, `Transition.Origin`, `Path.Segment`, `Transition.carried` (lift), whole checks at `Input` and `Supplied`, buffered `onWrite`, binding's decline, `Pairs.commutes` walking under a checked node, and the prover's replay counting an `Invalid` refusal. It turned 104 tests in 29 files red, of the 143 files run; a third were fixed with it. Left: `Compile` and SQL do not run the stage (`lower.test.ts`, `sql-shapes.test.ts`, `soundness-sql3.test.ts`), so they must match or decline first; `Schema.Redacted` is declined at binding (`explain-redaction.test.ts`), which wants a decision (walk its value as a known form); the pairs and prover-witness tests; `shape-guard.test.ts` (the commutes rule must read checks from the Schema half); the three time gates (`each-step-time`, `keyed-step-time`, `lowered-step-time`), which row 225 C moves to part (b), never finish at 100,000 rows. The patch and its new test files are in `packages/metakit/.w66/` (untracked).
- *Cost of the oracle alone* (`.w66/cost66.ts`, Node 26.5.0, tsx, median of seven warmed batches): counter 1.0 µs, four-field row 2.1 µs, keyed cart at 1,000 rows 2.6 ms and at 100,000 rows 300 ms, against today's keyed write of 40 µs. The walk at 100,000 rows is about 2.3 times row 225 C's 133 ms, mostly a stored path built per node; it should build the path only on failure. The stage's 1.1× gate is not measured: the stage is not landed.

**Part (a) (2026-12-12, later): the stage landed.** Decisions are recorded in [row 226](../../decisions/226.md).
- *Built:* the parked stage, re-applied, with:
  - the whole checks held as `Transition.keeps`, made at assembly, so the step imports no Schema and a loaded transition keeps none (226 C);
  - `Schema.Redacted` walked as a known form (226 A), and `Why.Unavailable({ stage, at })` (226 B);
  - the oracle building a stored path only as a failure returns, held by a differential test against a walk that builds one at every node (`test/written-readers.test.ts`);
  - `Compile` lowering the stage from each owner's `PortableCheck` (`src/loweredWritten.ts`), or declining by name (226 D);
  - SQL's `Written` screen and `toKeyedUpdate`'s decline (226 E);
  - `Pairs.commutes`'s check rule reading held lists and `Option`s through, and every check under a node both writes rewrite.
- *Changed answers, judged sound:* bounded adds no longer commute (`Pairs.walkPair` compares which steps refuse, and two adds near a bound refuse different steps in each order); a null written onto a held `optionalKey` refuses, as `semantics.md`'s table says; provers' witnesses replay as an `Invalid` refusal. Tests that lost their point got fixtures that keep it.
- *Time gates:* the three gates at 100,000 rows are skipped with row 225 C's reason, and a growth gate runs in their place (2,000 rows within 25 times 200), so the stage cannot grow faster than the rows it checks unnoticed.
- *`observed-explicit`:* 174 admitted steps with the stage, against a floor of 150. Its six refusals are `RenameGridSku` duplicate-key `Evaluation` refusals, which the stage does not cause (none is `Invalid`). The 144 the previous builder saw does not reproduce on this tree.
- *Not started:* arm binding in `Machine.make`; `Machine.each` selections; class rebuild on a field write; tuple writes past the end; entry and checkpoint-replay checks; the observed batch with `Unobservable`; the bundle host; witness types; corpus and golden files; executable identity.

**Part (a) (2026-12-13): the stage's follow-ups.** Decisions in [row 227](../../decisions/227.md).
- *Checks run:* `written-stage.mutations.ts`, never run before, runs 25 of 25 killed (its anchors followed the walk into `wholeCheckPath.ts`; one new test, a keyed row decoded form refuses named by its key); thirteen anchors in eight other specs the stage moved were re-anchored and run. Jev on the stage's published signatures approved after one fix (the skill's `Transition.assemble` takes `carried`).
- *Built:* the observed batch with `Unobservable` (`transitionObserveDomain.ts`); a resumed page stepping bound to the Schema of what it holds (`graph/projection.ts`, `holding`), the resume test checked again; `Compile` reading `Transition.keeps.owners`, so `./compile` loads no Schema reader (41,071 bytes, against 53,710).
- *Deleted:* the `in-range` rule that two adds commute, dead under the stage; `foldkit-remote` reads `WriteProperties.replays` instead.
- *Not started:* as above, less the observed batch.

**What the source does today:**
- A step tests its input and supplied values with `admits` (`transitionStep.ts:83-103`), which reads a field with `in`, and tests nothing it writes.
- A write past a tuple's end spreads the array into an object (`pathStore.ts:115-145`, `loweredStep.ts:22-72`).
- A machine leaves an arm with its own Schema unbound (`machineTypes.ts:247-261`). The provers take the Schema argument as both premise and goal, and read extracted rules on stored paths even where a union projected them.
- `Machine.each`'s folds check nothing and record no selection.
- An observation is a list of edits with no contract. `applyObserved` returns `State`.
- `Artifact.decodeBundle` accepts a bundle made under a weaker Schema.
- `Schema.is` and `admits` throw on an asynchronous declaration.

**Probed:** the reviews' probes reproduce every High on the current source. They are in `packages/metakit/.rrevise-215c/` (the second review), and in `.rreview-215c/`, `.rreview-215d/` and `.rreview-215e/`, each run again before the revision that answered it.

## Part (a): the reference. In the soundness loop, ahead of features.

- *What:*
  - **Binding** (row 215 B):
    - `Machine.make` binds every arm, and binding an arm to its own Schema returns the same arm;
    - `Transition.lift` with an outer Schema binds;
    - `compose`, `attach`, state entry and phase rewrites keep owners and selections;
    - a raw lift checks its carried Schemas only.
  - **Occurrences** (row 215 A):
    - `Bound` at the root, and each carried Schema at its place;
    - a `Machine.each` child at the final address of each row it selected, no-ops and nested selections included;
    - emit-only selections, collected at the guard;
    - choosing an arm selects at `[]`, and entering a child selects at its place.

    `Machine.each`'s folds and `steppedField` return their candidate and the exact selections, and run no stage early.
  - **The stage.** `Written` after `Writes` in `StepOrder` ([row 220](../../decisions/220.md)). It runs the whole-check oracle on each occurrence, in row 225 A's order, and buffers `onWrite` until it passes.
    - The type-side check is one parse: `SchemaParser.decodeUnknownExit` on `Schema.toType` of the owner, with default options. It gives both the verdict (held equal to `Schema.is` by the law test) and the first issue.
    - A `Schema.Class` owes two obligations: the instance test, and `Schema.is` of `Schema.Struct(C.fields)` on the instance's own data, with the walk under that check. A field write rebuilds the instance through `new C(fields, { disableChecks: true })`, or refuses as `Unwritable` where the class cannot be rebuilt.
    - The decoded-form walk follows the interpretation Effect accepted, and never switches union member on a representation failure. It walks:
      - known containers (struct, tuple, array, union, `Option`, held list, declared set, class fields);
      - every role of a record key, with enumerability for dynamic keys;
      - suspended nodes, lazily.

      `Struct({})` owes a plain object. A partial keyed list is refused, never thrown. Parameterless declarations, `Unknown` and `Any` are opaque leaves.
  - **The domain.**
    - Binding declines by name a Schema with a labelled effectful check, or with a declaration whose parameters cannot be walked.
    - At execution, the parse's `Exit` is read through its `Cause`:
      - a suspension refuses with `Why.Unavailable({ at })`, at the occurrence's place (or the `Input` or `Supplied` root), and is never read as `false`;
      - any other defect is rethrown.
    - This holds at every entry, at `Input`, at `Supplied` and in replay.
  - **Refusals.**
    - `Why.Invalid({ origin, at })`, with `origin` either `Write` or `Selection`, and `Path.Segment` paths shared with `Unwritable`.
    - Every earlier stage comes first.
    - Occurrences go in order: the root, then carried owners by placement, then rows by position before the step.
    - Within an occurrence, Effect's first issue, then the walk's first failure. A union with no match, or with an ambiguous `oneOf`, gives the union's place.
    - An issue's path is translated to a stored path before `origin` is chosen. The translation stops before a synthetic segment, an unmatched member or a filter's own path, at the nearest stored container, and resolves a row position to its key.
    - Reasons hold no keys and print "root".
  - **Entries** (row 215 F, row 225 A).
    - Foreign data decodes with the state Schema, and the decode's output is checked by the oracle before it is installed. The entries of this kind are a caller's `start`, a SQL row and an authority's installation.
    - MetaKit's own checkpoints and replay decode with the lossless wire codec and the restoration plan. They check the exact restored candidate, and install it unchanged.
    - A codec that cannot round-trip declines. `attach` checks an installed start with the oracle and does not decode it again.
  - **Replay** (row 215 H). Old and partial batches are refused.
    - The observation is an atomic batch: the contract identity, the restoration plan's hash, the writes mapped to edits, the selections and a completeness mark.
    - The wire's domain is JSON values, MetaKit's held forms, and what the restoration plan knows from the Schema. An observed write whose value under an opaque leaf is outside it refuses with `Unobservable({ at })`, and local stepping stays available. Reference identity between opaque values is not carried, and the same-base replay law is stated over this domain.
    - `stepObserved` returns the edits and the batch apart. The lowered observed step produces the same batch, and the two are tested as a pair.
    - `applyObserved` and the lowered replay return a typed failure and install nothing on refusal. On another base they run the whole check for every occurrence of the recorded contract.
  - **The rest of row 215 that is the guarantee, not a shortcut:**
    - a rule's evaluator fixed at `Expr.refine`;
    - decoded form at `Input` and `Supplied`, and in `Transition.refusal`;
    - writes past a tuple's end keep an array;
    - a bundle re-derives its contract at binding against the receiver's Schema, and a bytes-only host is declared-only.
  - **Lowerings match the reference or decline** (row 200 E).
    - `Compile` lowers the whole check per occurrence against its final temporary, or declines by name.
    - SQL states the whole row check with simultaneous substitution and positive `IS TRUE`, or declines; it also declines a keyed update with parent rules it cannot state.
    - A bundle host runs the whole check or declines.
  - **Proofs.**
    - `Prove.transition(S, t)` proves `t` bound to `S`. `Invalid` and `ensures` are separate goals, and the witness is `Invalid` or `Broken`.
    - A Schema fact is a premise or goal only where every node on its path reads the same in storage as parsed, for every member that can be held there:
      - at a union, tagged or not, the field is declared by every member;
      - a tuple position does not depend on a rest part;
      - a non-MetaKit declaration counts as projecting.

      Otherwise the premise is dropped, the goal is kept unmodelled, and the answer is `Unknown` where needed. This applies to `rulesOfExact`, `Abstract.facts`, specialization, change plans, SQL and both proof paths. The #758 fix implements this predicate.
    - `Abstract.checkTransition` stays `Verdict<never>`.
  - **Identity and records.**
    - The executable identity binds the owners and their placement order, apart from the order-free Schema interface. *Built 2026-12-14 for #768* ([row 251](../../decisions/251.md)): `transition@6` holds the bound state interface and each carried Schema at its place, `machine@3` the machine's state interface; the goldens (22 hashes of 11 definitions) and the corpus (12 transition fingerprints) were regenerated once. A check's identity names the check Effect rebuilds (#770). *Built 2026-12-14* (row 251 part 2): the whole check, the step's `Written`, `Input` and `Supplied` stages, `checkOf` (so the lowered and compiled checks) and a machine's entry checks run the check each identity names (`schemaRebuild.ts`); owed the same: a filter carrying an `Expr.refine` rule (by a brand `Expr.refine` puts on its filters), and the readers outside the step that call `Schema.is` on the author's Schema (`prove/`, `abstract/`, SQL's input check, `transitionCommutes.ts`). A refusal's place does not follow field order (#769, [row 252](../../decisions/252.md)): where a node fails at several parts every side reports the least.
    - In the portable corpus, `{ step: 'refused', reason: 'invalid' }`, with cases that reach it. `unavailable` vectors live in local conformance, because the portable profile admits no callback that can suspend.
    - `semantics.md` §6 gains the stage, with a test per sentence (rule 19).
- *Done when:*
  - **The reference law.** On generated bound transitions and raw lifts, states valid under the bound Schema, inputs, supplied values and selections, each step succeeds exactly when every occurrence's whole check passes. The generator draws:
    - targets: bounded, nullable, literal-set, refined, `optionalKey`, `optional`, tuple, tuple with rest, untagged, tagged, `oneOf`, filtered union, keyed declaration, declared set, `Class`, a record with an index signature, `Unknown`, and a computing declaration;
    - arms under looser and stricter machines;
    - lifts, `compose` and `attach`;
    - `Machine.each` children, nested, rekeying, predicate-selecting and emit-only.

    The check is computed independently: a direct `Schema.is` per occurrence, and a decoded-form walk under the accepted interpretation.
  - **Readers agree** on the verdict and the exact first refusal:
    - `Transition.step`, which is also the memory backend's route (`interpreterBackend.ts:180-195`);
    - the lowered step;
    - a bundle's host;
    - replay of the step's batch, on its base and on another valid base.

    SQL gives equal rows and refusal coverage. A reader that declines says so by name.
  - **The reviews' cases, each a test:**
    - **Row 225 A review** (`.rreview-225a/`):
      - **Classes** (`oracle.ts`, `more.ts`):
        - `Positive` built as `{ n: -1 }` refuses at entry, at `Input` and in the stage;
        - `Box`'s projected `oneOf` child refuses;
        - a field write into a class instance keeps its prototype and is checked once;
        - a class that cannot be rebuilt refuses that write as `Unwritable`.
      - **The wire** (`wire.ts`, `sharing.ts`):
        - a `Set`, a `Date`, a `bigint` and a class instance under `Unknown` are refused by the observed step as `Unobservable`, and local stepping still succeeds;
        - JSON values under `Unknown` replay exactly;
        - `sharing.ts`'s identity filter refuses on replay and never diverges.
      - **The premise condition** (`tagged.ts`, `more.ts`): both provers answer `Unknown` or `False`, never `True`, for the tagged-union steps. `Abstract.checkGoal` does not prove the stored presence the filter does not read.
      - **One parse** (`failures.ts`, `oracle.ts`):
        - a filter that reads `options.errors` gives one verdict and one issue;
        - a throwing getter is a defect, not `Unavailable`;
        - a suspension in either of two fields gives `Unavailable` at the occurrence's place.
      - **Issue paths** (`failures.ts`): the keyed row 99, the `Option`, the declared set, the symbol key, the dynamic key, the filter's path and the unmatched member each give a stored `at`, and the right `origin`.
      - **`Struct({})` and keyed lists:** `Struct({})` refuses a string and an array. A partial keyed list refuses as `Invalid` or `Input`, never as a thrown `SchemaError`.
    - **Fifth review, H1.**
      - `view.ts`'s computing declaration (`y = min(x, y)`) refuses after `child.x = 0`.
      - `view.ts`'s tuple with a rest part refuses after the append at `xs[1]`.
    - **Fifth review, H2.**
      - `facts.ts`'s second step refuses.
      - `Abstract.checkTransition` and `Prove.transition` do not answer `True` for it: they drop the premise and answer `Unknown` or `False`.
    - **Fifth review, H3.** `rows.ts`'s gate change refuses on the unselected row 2, and its control succeeds. A blocked parent filter never outranks its failed prerequisite.
    - **Fifth review, H4.** `replay.ts`'s `oneOf` child replays exactly through JSON on its base and is installed as written, not projected. A foreign decode of the same value is refused.
    - **Fifth review, H5.** `sync.ts`'s async declaration refuses with `Unavailable`, at a step, at entry and in replay, and no union member after it is tried.
    - **Fifth review, M1.** `forms.ts`:
      - a `Class` instance with a hidden nested field refuses;
      - a set element with a hidden field refuses;
      - the overlapping record checks both roles at one key;
      - a struct-or-`Unknown` union with a hidden-field object refuses, and is not rescued by `Unknown`.
    - **Fifth review, M2.**
      - a union with no match, and a `oneOf` with two, give the union's place;
      - swapped declarations with two failures give the first declared one;
      - `attach` does not decode a start twice.
    - **Fourth review.**
      - `projection.ts`'s union projection refuses;
      - `parser.ts`'s `oneOf` start is refused at entry;
      - `reuse.ts`'s tuple role change and its inactive-member arm both refuse;
      - `replay.ts`'s `total = sum(rows.y)` batch refuses on the second base, in both replays;
      - a raw `Path.of` lift refuses `{ c: { x: 1, y: 0 } }`;
      - an empty root arm refuses with `origin: Selection` at `[]`.
    - **Third review.**
      - `placement.ts`'s four cases (sibling `y > 0`, selected row succeeds or refuses, emit-only child);
      - the tuple slot cases (slot 1 alone refuses, both orders give `[7, 7]`);
      - `receipt.ts`'s nested selection (`(3, 4)` passes, `(3, 0)` refuses, no-op, rekey to 2 gives `Evaluation`, swap);
      - `identities.ts`'s replay by contract identity, and loading under the receiver's binding;
      - the evaluator identities of `rules.ts`.
    - **Earlier reviews.**
      - two writes keep `x == y` together;
      - a null into `Int` refuses;
      - `optionalKey` presence;
      - SQL's keyed `qty <= cap`;
      - `Pairs.commutes` walks for `add(n, ±1)` under `[0, 2]`, and `idempotent` stays `True` for a constant;
      - both witness variants replay;
      - deleting the stage fails rule 24's counted invalid case, and a planted wrong `True` is caught.
  - **Cost** (row 225 C). The stage costs at most 1.1 times the oracle alone (`Schema.is` plus the walk, same occurrences), measured on:
    - a counter;
    - a four-field row;
    - the keyed cart at 1,000 and at 100,000 rows.

    The table is recorded, including the cart's keyed write against its time before the item. That write is expected to cost about 120 to 130 ms against 6 to 11 µs, because `Schema.is` on a keyed list decodes its rows. That figure is not a gate for part (a). A host that cannot pay it declines local stepping by name. It is why part (b)'s first optimization is the next priority after part (a).
  - **Close.**
    - Type tests for `Why` (with `Invalid` and `Unavailable`), the lowered `Why`, `StepOrder` exhaustiveness and `applyObserved`'s result.
    - The changelog entry.
  - **Mutations** (one spec, `test/written-stage.mutations.ts`, one `pnpm mutate`). Each is killed by the reference law or a case above:
    - delete the stage;
    - skip a carried occurrence;
    - drop an emit-only selection;
    - switch union member on a representation failure;
    - read an unavailable check as `false`;
    - classify unavailability by its message instead of its `Cause`;
    - check a class by its instance test alone;
    - let the observed step write a `Set` under `Unknown`;
    - exempt a tagged union from the premise condition;
    - compare `origin` on Effect's raw issue path;
    - accept a string at `Struct({})`;
    - install a foreign decode's output unchecked;
    - decode a replay with the state parser;
    - keep a premise through a projecting node;
    - spread an array past a tuple's end;
    - lose a selection's final address after a rekey;
    - order rows other than by position before the step.
- *Needs:* nothing more before code. Row 225 A's design review ran on 2026-12-12 ([report](../../probes/design-review-row225a-2026-12-12.md)), and its findings are applied. Part (a) is built without another full design review, and its build gets a code review. The #758 fix supplies the premise predicate. *Tier:* judgement for the decoded-form walk and its domain, occurrences, and the replay batch; ordinary for the rest.
- *Reviewed:* the row 225 A design review (applied); bout, mutations and Jev; a code review of the build; a soundness review of the step after part (a); a reader review of the lowered step, SQL, the bundle host and replay.

## Part (b): the optimizations. Each admitted on its own.

- *What:* the starting design is row 215's text:
  - `obligationsOf` and its parser-shaped tree (`All`, `First`, `One`) run on views (215 A);
  - `WrittenOrder`'s `Containers`, `Rows` and `Owners`, and the `Patched` receipt that limits row work (215 C, H);
  - checks that keep their owner's form (215 D);
  - the discharges: unchanged subtree, unread change, implication by binding, Shape, and a kept proof (215 G);
  - the plan's view reads in footprints, `stateReads` and resume (215 H);
  - premises that carry their projection.
- *How each is admitted:* every condition below must hold.
  1. **The differential law passes.** It is the generator of part (a)'s reference law, with the optimization on. It shows the same verdict and the same first refusal as part (a), for every reader the optimization reaches. Every case listed under part (a) is in its corpus.
  2. **A planted wrong fact fails the law.** For example: an unchanged-subtree discharge on a changed role, or a receipt missing a row.
  3. **It has its own design review** before it lands.
  4. **Part (a) stays the fallback** wherever the optimization does not apply.
- *Open findings, from the fifth review:*
  - **H1.** Footprints and the unread-change discharge must follow each projection's own dependencies: a computing declaration, a tuple's length deciding positions. Where those are unknown, they depend on the projection's whole input.
  - **H2.** A premise from a parsed value carries its projection, or is proved to read the same on the stored path.
  - **H3.** The parser decides which rows still need checks: a union's member can change for an unselected row. Failures are ranked only after their prerequisites run.
- *Done when (part b's first optimization):* a one-row write into the keyed cart of 100,000 rows stays within 1.1 times its time before item 66, by an optimization admitted as above. The counter's and the cart's lowered steps are weighed, and the growth is attributed by module.
- *Place in the order:* after part (a). Items that need only soundness (item 63's refusal reasons, items 16 and 46's history, W4's corpus, W6's host, W7's slice) wait for part (a), not part (b). A page that cannot afford part (a) declines local stepping until part (b) covers it.
- *Needs:* compile-passes items C and D, built (rows 219 and 220).
- *Status, 2026-12-13: the first optimization is admitted* ([row 229](../../decisions/229.md)). The `Written` stage checks what a step changed where the state before it is known to pass, and part (a) answers wherever it cannot show a pass. Admitted by the three conditions above: the differential law (`test/written-incremental.test.ts`, eight seeds, every step's answer equal to part (a)'s, more than 30% of steps decided without it) with its mutations (`test/written-incremental.mutations.ts`, all killed); its own design review ([design](../../probes/design-225b-incremental-2026-12-13.md), [review](../../probes/design-review-225b-2026-12-13.md): Codex found five Highs in each of two rounds, all fixed; its third run was stopped by its provider and its probes were run and answered by the builder); part (a) kept as the fallback. The keyed and `Machine.each` 100,000-row gates are run again and hold (every ratio within 1.26). Left: the lowered gate (`lowered-step-time`), which needs `compileLower.ts` to pass the state before the step to `written`; the done-when's 1.1 times the time before item 66 (a step costs about 15 to 25 µs against 6 to 11 µs); a union, a filtered container and a record on the spine, each still checked whole where it changed.
- *Status, 2026-12-13, later: row 229's soundness review answered* ([row 230](../../decisions/230.md)). Its four Highs (a tuple short of its post-rest elements, a state changed in place, a caller's own parts changed in place, a proxy whose reads differ) are tests, and the rule "a state is a value" is enforced: the check freezes each plain object and array before reading it and trusts only what is frozen in depth. The differential law adds failing starts, parts changed in place between steps and proxies, and the lowered step (it fails on row 229's code); its mutations (42) are all killed or declared equivalent. `Compile`'s step hands `written` the state before it, and the lowered 100,000-row gate runs again and holds (largest ratio 1.53); the keyed and `Machine.each` gates hold (largest 1.30). Left: the done-when's 1.1 times the time before item 66; a union, a filtered container and a record on the spine, each still checked whole where it changed.
- *Status, 2026-12-13, later still: the second soundness review of rows 229 and 230 answered* ([row 231](../../decisions/231.md)). A keyed list's tree and index were mutable after a step (H1, H2), the lowered check trusted methods the checked table carries (H3), and admitted a key two rows hold (M1). Every node of a table is now frozen when made, a table is trusted only where its module made it, the lowered check reads tables through that module or as plain data and reads keys from the rows, and checks are pure by rule (M2). The probes are tests (`test/written-tables.test.ts`, 17 mutations, all killed); the differential law adds forged lists, broken preconditions and in-place changes to a list's tree and index, and fails on the code before. The three 100,000-row gates hold (largest ratio 1.71), but freezing the node arrays costs a keyed step about 1.5 to 2 times (V8's frozen arrays are slow to slice and iterate): the done-when's 1.1 times moves further off. Left as well: order keys held where V8 reads them quickly while frozen (row 231, *Would change it*).
- *Status, 2026-12-13: the third soundness review of rows 229 to 231 answered* ([row 232](../../decisions/232.md)). The interpreter's check held against every probe; on the lowered side a compiled step admitted a `Key.by` list holding a key twice (the writers keyed its rows by a field no row holds and dropped the declaration, and the check trusted any vouched table's keys), and the same row stored at two places was never read as new. Fixing them found a write to a table built by hand vouched for, and CI's lowered insert gate failing at 2.96 (a lookup of every row of each leaf read). The lowered side now reads a `Key.by` key by the declaration a table holds, a write's rows are compared with the table before by place and its moved keys found off the two indexes' shared nodes, and a write's parts are vouched for only where the table's were. Row 231's frozen arrays are replaced by private ones, which nothing outside the table module reaches: at 100,000 rows the lowered step measures about 9 to 14 µs (row 231: about 30), `Transition.step` 14 to 24, and the gates' largest ratio is about 1.5. The probes are tests (`test/written-tables.test.ts`), 37 mutations all killed. Left: a `Key.by` key's reading as plain data, so the lowered check could read a page's `Key.by` list (row 232, *Would change it*).
- *Status, 2026-12-13, last: the fourth soundness review, of the lowered check, answered* ([row 233](../../decisions/233.md)). Three Highs: a second row under a held key at that key's order key read as a changed row (`rowsNotIn` compared two slots with one), rows of a table read unsealed so a getter changed a row already read, and a proxy's trap that added a failing element to a set already read. A table's order keys now strictly increase and a write is read place by place; an accessor anywhere in a state is refused at its place before any part is read, alike by the oracle, `Transition.step` and the lowered check; every row is sealed before any is read; a set or map read must hold the same once the check is done; a tree node is made only by its module. Found on the way: a write past a leaf's last order key left a row no reader saw. The gates pass (largest ratio 1.68, the lowered insert repeated from one state); a lowered page grows by about 2,500 bytes. The probes are tests (`test/written-tables.test.ts`, `test/written-data.test.ts`), the differential law gains getter rows and a set-changing proxy, 18 mutations all killed but one declared. Left: the oracle and the step read a set through Effect's parser, so a trap that changes a set and changes it back within one check is seen by the lowered check only (row 233, *Would change it*).
- *Status, 2026-12-13, after: the fifth soundness review, of row 233, answered* ([row 239](../../decisions/239.md)). Row 233's order guarantee held only for plain objects and arrays: a later proxy's trap, or a class field served by its prototype's getter, changed an `Option`, a class instance, a `Date` or a class instance in a `Map` after the step read it (the step and `Transition.step` admitted, the oracle refused), the oracle froze nothing, the lowered check did not look inside a `Redacted`, and a `Set`'s own getter passed all three. Now every check, the oracle included, freezes every object before it reads any, where its kind allows (not a `HashMap`, whose hash Effect writes into it, nor a typed array with elements); a `Date`'s time, a typed array's bytes and a `HashMap`'s entries are remembered and compared when the check ends, as a set's and a map's members were; a declared field held only by inheritance and a `Set`'s or `Map`'s own property are accessors, refused at their place by the one walk that knows the Schema (the seal no longer judges accessors); the lowered check refuses a `Redacted`. The order guarantee that holds: before any read every object is frozen where it can be and every accessor refuses, so code run during the check can change only what is remembered, or a proxy that refuses to freeze. Gates (one run each, a busy machine, median microseconds at 1,000 and 100,000 rows): the lowered step's patch at a key 14.2 and 22.7 (ratio 1.60), inserts walking forward 17.1 and 19.5, an insert repeated from one state 14.1 and 19.9 (1.41); `Transition.step` on the keyed cart, largest ratio `Insert` 21.6 and 29.9 (1.39); `Machine.each` falls with size. A lowered page grows by about 600 bytes (the lowered entry 12,311 Brotli), the interpreter's pages in esbuild by about 300; the ceilings are raised with dated reasons. The probes are tests (`test/written-data.test.ts`), the differential law gains a law over seven victims and every trap position up to 40, failing on the old code; 12 new mutations, all killed. Left: a getter on `Object.prototype` under a declared field's name, an `ArrayBuffer` or `DataView`, and a `Redacted` wiped during a check (row 239, *Not covered*).
- *Status, 2026-12-13, later: the sixth soundness review, of row 239, answered* ([row 240](../../decisions/240.md)). "Freeze what you read, remember what you cannot freeze" could not close: getters inherited at an `Option`, a union or a list position, a frozen proxy answering for a field its target lacks, state kept in a `URL`, search parameters or a `#private` field, a `Date` or typed array changed and changed back within one check, and a change during a later owner's check each let a side admit a state the oracle refused, and freezing broke a `BigDecimal`, a global `RegExp`, a `Chunk` and an `Error`. Now every check (the oracle, `stepCheckOf`, `Transition.step` and its input and supplied values, `Machine.make`'s start, the lowered `written`) reads the caller's value once into a copy MetaKit makes, checks the copy and gives it as the state; a part is trusted only where MetaKit made it, and a later owner checks the one copy. The seal, `readOnce` and both accessor walks are deleted. Gates (µs per step at 1,000 / 100,000 rows, start copied once): keyed SetQty 45.2 / 47.2, Insert 33.9 / 39.7; each Rename 53.4 / 55.0, Add 92.6 / 55.5; lowered within its gate; `pass-pipeline` 0.98 (CI had 1.47). A `Schema.HashMap` is now declined and an Effect `HashMap`, `HashSet` or `Chunk` refused: no copy rebuilds one without bundling them into every step. The review's probes are `test/written-copy.test.ts`; the differential law steps on from the copy each check gives.
- *Status, 2026-12-13, last: the seventh soundness review, of row 240, answered* ([row 241](../../decisions/241.md)). It blocked every earlier attack but found that "MetaKit made it" is not "it cannot change": a built-in a step gave whose prototype the caller swapped, a `BigDecimal` on a prototype the caller chose or whose fields it rewrote, a class instance whose `#private` state its method changed, and a global replaced after load each let a side admit a state the oracle refused. Now a part is trusted only where MetaKit made it and nothing can change it or what its check reads; a built-in is read again at every check on its exact platform prototype, a `BigDecimal` rebuilt on Effect's prototype (learned from its Schema's JSON codec, so no step bundles the module), a class instance never trusted; every platform function a copy uses is captured at load (`platform.ts`); the lowered check names a getter in an Effect `Option` where the Effect side does. CI then showed row 240 broke no-op identity: a step that changes nothing now makes no state and hands back its input (the step-time probes' first step now changes its state, since a no-op one no longer copies the start). Gates (µs per step at 1,000 / 100,000 rows): keyed SetQty 44.1 / 48.0, SetStockQty 52.7 / 57.9, Add 43.6 / 50.7, Remove 29.9 / 37.5, Insert 35.1 / 42.2; each Add 82.2 / 60.0, Rename 52.5 / 59.2, Note 52.3 / 61.1, Tag 52.0 / 60.2; lowered within its gate; `pass-pipeline` within 1.2. Every page's bytes rose by `platform` (a lowered page about 1.4 KB, 7%): its ceilings raised, dated. The review's probes are `test/written-provenance.test.ts`; the law gains a state a step gave and the caller then changed.
- *Status, 2026-12-13, last: the eighth soundness review, of row 241, answered* ([row 242](../../decisions/242.md)). It blocked every earlier attack but found that "changes nothing", judged by identity, let a `Transition.opaque` that changed a `Set`, `Date` or class instance in place hand back an invalid state; that a copy built by `push` and assignment took an accessor from a replaced `push` or a setter on `Object.prototype`; and that a `BigDecimal` prototype learned once for the process let one declaration decide what another admitted. Now a no-op hands back unchecked only a state the caller built or one nothing can change, and checks again one holding a part no freeze holds (in the `Written` stage, so a loaded step page carries no copy code); every part of a copy is defined through `put` in `platform.ts`; a `BigDecimal`'s prototype is learned per declaration and used only at its places. Gates (median µs per step at 1,000 / 100,000 rows, three runs, before → after): keyed SetQty 47.0 / 48.8 → 52.5 / 55.2, SetStockQty 52.7 / 67.8 → 68.7 / 69.9, Add 44.4 / 51.6 → 50.8 / 58.7, Remove 30.9 / 39.2 → 33.2 / 41.8, Insert 37.8 / 41.4 → 42.3 / 53.1; each Add 90.6 / 57.7 → 96.1 / 61.0, Rename 50.6 / 59.7 → 59.5 / 62.0, Note 54.2 / 58.2 → 62.4 / 65.3, Tag 51.4 / 57.7 → 60.2 / 65.7; lowered patch 19.1 / 28.6 → 25.4 / 32.7, inserts walking 22.9 / 27.7 → 27.7 / 31.1, insert repeated 19.7 / 25.4 → 23.2 / 30.1. The after runs were taken on a busier machine (an earlier after run of the same copy code read within 10% of before); every ratio is within its gate, and `pass-pipeline` within 1.2. Ceilings raised, dated: the measures passed the old ones by about 170 bytes (`.`), 260 (`./machine`), 170 (the cold step) and 1 KB (keyedStep in esbuild). The review's probes are `test/written-construction.test.ts`; the law gains an opaque step that changes each victim in place.
- *Status, 2026-12-13, last: the ninth soundness review, of row 242, answered* ([row 243](../../decisions/243.md)). It blocked every earlier attack but found that a class instance was rebuilt through the class its own prototype named (a subclass whose constructor returned a proxy, or whose static `ast` named no fields, ran the caller's code in the copy); that a keyed list's structured key was open to its holder (a `rowKey` replaced let a list hold one key twice); that the copy and the checks still called `Array.prototype.find`, iterators and `Object.getPrototypeOf` as they found them, so a proxy's trap that swapped one for a single lie hid a field; and that Effect's shared `none` was trusted. Now a class instance is rebuilt by Effect's build of the class its place declares and its prototype must be exactly that class's (a subclass is refused, named); a structured key is frozen with all it holds and the keyed classes' prototypes too; the copy and the checks read lists by index and call only built-ins `platform.ts` captured at load, which `test/check-builtins.test.ts` holds them to by reading their source; the state before a step is read only through copies; `none` is read again. Gates (median µs per step at 1,000 / 100,000 rows, three runs, row 242's code → row 243's, both built from source and run in turn on one machine): keyed SetQty 56.2 / 54.1 → 52.7 / 57.4, SetStockQty 65.0 / 68.5 → 66.5 / 72.7, Add 53.1 / 56.4 → 51.6 / 61.0, Remove 34.0 / 42.1 → 34.8 / 44.6, Insert 42.7 / 47.8 → 44.0 / 49.5; each Add 97.4 / 62.2 → 93.4 / 65.0, Rename 58.9 / 65.3 → 63.4 / 67.5, Note 62.2 / 65.6 → 65.0 / 71.2, Tag 57.5 / 65.8 → 62.8 / 68.5; lowered patch 29.9 / 33.5 → 29.2 / 34.2, inserts walking 28.8 / 32.7 → 30.0 / 33.7, insert repeated 24.8 / 30.2 → 26.0 / 32.5. The first build filled its own lists by `put` and read a keyed step 25 to 35% slower; lists MetaKit fills only for itself now have no prototype and are filled by assignment. Every gate passes; `pass-pipeline` reads 1.01 to 1.03 with rounds of 25 lowerings. Ceilings raised, dated, by the platform functions every stepping page now calls (`./lowered` by about 490 bytes, the cold step by about 900). The review's probes are `test/written-isolation.test.ts`.
- *Status, 2026-12-13, last: the tenth soundness review, of row 243, answered* ([row 244](../../decisions/244.md)). It blocked every earlier attack but found that row 243's guard listed files, not the code a step runs: the keyed table, its index and tree, read `Set.prototype.has` and `Array.prototype.push` as they found them, so a trap that swapped one let a list hold one key twice or hid a changed row from the `Written` stage and the lowered check; giving `Refusal` a `Symbol.hasInstance` let a key holding a NUL through; Effect's shared `none`, changed, made `Transition.step` fail with a value that is not a `Refused`; a valid subclass at a union that declares it, and a valid `Schema.TaggedError`, were refused. Now the guard holds every module a step's entries import, found by following them (`test/check-builtins.test.ts`, one exception with its reason), and closes the forms it missed (`in`, `.call`, collection methods, a class's statics, `instanceof`); MetaKit's classes are known by a private brand and frozen; the shared `none` is frozen at load; at a union the exact class wins; an `Error` class's own construction is not read. Gates (median µs per step at 1,000 / 100,000 rows, three runs, row 243's code → row 244's, run in turn on one machine): keyed SetQty 54.7 / 55.8 → 61.2 / 61.7, SetStockQty 65.3 / 70.6 → 74.2 / 76.0, Add 53.0 / 59.5 → 59.9 / 69.4, Remove 36.0 / 44.8 → 40.9 / 51.6, Insert 42.9 / 48.5 → 54.9 / 70.3; each Add 84.8 / 65.0 → 100.4 / 88.0, Rename 60.2 / 65.4 → 63.4 / 69.3, Note 62.8 / 71.2 → 68.0 / 75.0, Tag 61.5 / 68.8 → 66.5 / 74.7; lowered patch 26.4 / 34.2 → 32.5 / 40.0, inserts walking 29.6 / 32.8 → 41.3 / 46.0, insert repeated 25.1 / 32.2 → 36.8 / 52.4. Every ratio is within its gate; the inserts pay most (a node's list defines its new place). The first build kept a node's lists without `Array.prototype` and read 25 to 110% slower; they are now copied by `Array.of` as captured at load. Ceilings raised, dated, by the captured functions each stepping module now calls. The review's probes are `test/written-isolation-244.test.ts`.
- *Status, 2026-12-14: the eleventh soundness review, of row 244, answered* ([row 245](../../decisions/245.md)). It blocked every earlier attack but found MetaKit code a step reaches through a Schema value, not an import, which no list of modules covered: `Key.by`'s key functions, `Text.schema`'s filter and `Expr.refine`'s evaluator read built-ins as they found them, so a swap before the step or by a trap let a list hold one key twice, a NUL or a broken rule through, trusted after; and a valid `Schema.TaggedError` declaring `message` or `cause` was refused. Every check is now a frame that reads a measured fingerprint of the built-ins it calls (`platformWatch.ts`, `test/platform-watch.test.ts`) when it begins and ends, refusing one replaced in between (`PlatformChanged`); a value is trusted by a later step only where its frame began and ended on the platform as loaded, so a polyfill is refused nothing and trusted nothing. A structured key's functions (`keyRow.ts`) and `Text`'s filters call captured built-ins; the guard stays as defence in depth for the copy and finds the forms the review listed. Gates (median µs per step at 1,000 / 100,000 rows, row 244's code → row 245's, run in turn on one machine): keyed SetQty 51.9 / 73.1 → 64.6 / 85.3, Insert 52.1 / 66.6 → 62.9 / 76.1; each Rename 62.8 / 90.5 → 70.3 / 98.9; lowered patch 30.9 / 38.7 → 36.9 / 49.6, insert repeated 32.3 / 46.0 → 43.6 / 55.6 (the rest in row 245): a frame costs about 10 µs a step at any size, and every ratio is within its gate. The review's probes are `test/written-isolation-245.test.ts`.
- *Status, 2026-12-14: the twelfth soundness review, of row 245, answered* ([row 246](../../decisions/246.md)). It found the platform-swap class of attack open-ended: Effect's own filters call built-ins the fingerprint never measured, one `Object.prototype.disableChecks` turned every Effect check off, and a parser Effect built under a swap kept a wrong answer for every side, the oracle included. The claim now states its boundary once (above): it holds provided the platform's intrinsics and Effect's modules are not modified while a check runs, and SES's `lockdown()`, under which MetaKit and Effect run unchanged, holds it against code that might (`test/lockdown.test.ts`). Row 245's frame and `PlatformChanged` are removed; a throw during a check refuses as `Unreadable`, never out of the step; the parse's options have no prototype and annotations are read by own keys. A step is about 6 to 20 µs faster at 1,000 and 100,000 rows (row 246 has the numbers). The review's probes are `test/lockdown.test.ts` and `test/written-isolation-246.test.ts`.
- *Status, 2026-12-14: the thirteenth soundness review, of row 246, answered* ([row 247](../../decisions/247.md)). It found no regression from removing the frame, and three Highs needing no platform change: the lowered check handed back a root shaped like an `Option` reshaped or uncopied, and took any struct tagged `None` or `Some` for a plain `Option`; a state's own throw (a `get` trap) escaped every step; and a trap could replace a filter or a check of a Schema a state passed, which nothing froze. The lowered check now gives its root copy as the state and opens an `Option` only where a check declares one; a `State` stage reads the given state once into the copy every later stage reads, refusing a throw while reading it as `Unreadable`; a Schema MetaKit takes is frozen; annotations are read by own keys. Step times are within the noise of the machine at 1,000 and 100,000 rows (row 247 has the numbers). The review's probes are `test/written-isolation-247.test.ts` and `test/lockdown.test.ts`.
- *Status, 2026-12-14: the fourteenth soundness review, of row 247, answered* ([row 250](../../decisions/250.md)). It found **no Highs**, the soundness loop's stop condition: the loop ends once its Mediums land, which they now have, and a confirming review finds none. Its three Mediums and one Low were all one gap, §6's read-once promise kept only for the interpreter's state: a lifted step with no root Schema read the caller's root by `get` after its `State` stage; a machine's message, the host's options and a compiled step's input and supplied values were read in place, outside any `try`, so a throw escaped raw and a compiled step admitted an input whose own data the oracle refuses; a refused start was decoded again from the caller's value. Now everything a step reads from its caller is read once, by own data, into a copy, on every side: the way to a carried place is copied under an unbound root; one reader (`dispatched`) serves the interpreted and compiled machine; the compiled `Input` and `Supplied` stages check and read a copy (`taken`); a start's refusal is told from its copy; the lowered copy asks no proxy's `has`. Keyed and `Machine.each` step times are within the machine's noise; a lowered step pays about 2 to 7 µs at 1,000 rows for its input's copy, within its gate (row 250 has the numbers). The review's probes are `test/written-isolation-250.test.ts`, with a differential law over callers whose traps lie or throw. Owed: the confirming fifteenth review.
