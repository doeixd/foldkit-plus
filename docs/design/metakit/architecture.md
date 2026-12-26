Part of [the MetaKit plan](../metakit-PLAN.md), which holds the rules, the order and the list of parts. This is its §5; the section numbers are kept so a reference to §5.1 or §5.2 still finds its place.

# 5. Architecture: three layers

`#649` asks for an inventory in three categories. This is the assignment; W3 turns it into a checked document.

| Layer | What belongs | Entry points today |
|---|---|---|
| **Kernel** (indispensable; the base of §5.0) | Paths, expressions (seven node kinds, the operator set and its reader tables), transitions, verdicts; the two reference readers, partial evaluation, the facts about a term | `metakit`, `/build` |
| **Standard library** (derived from the kernel's public API) | Domain Schemas, aggregates, relations, machines, policies, functions, custom and derived operations, languages, stores | `/domain`, `/aggregates`, `/relation`, `/machine`, `/policy`, `/fn`, `/operation`, `/language`, `/store`, `/pairs`, `/temporal`, `/graph`, `/graph/match`, `/graph/prune`, `/graph/readiness`, `/inspect` |
| **Adapters and tooling** (optional, never on a page unless asked) | SQL, Drizzle, the solver, conformance, the portable codec, the interpreter service, authoring helpers, the semantic index | `/sql`, `/drizzle`, `/aggregates/sql`, `/operation/sql`, `/prove`, `/conformance`, `/store/check`, `/artifact`, `/interpreter`, `/syntax`, `/tooling` |

## 5.0 The base: one primitive and two shapes

Effect Schema is the type authority (rule 7) and is Effect's, not ours. Over it the kernel has one primitive, the expression, and two shapes around it:

| | What it is | Where |
|---|---|---|
| **Expression**, `Expr<Env, A>` | A pure, terminating tree over an environment `Env` (a `Schema.Struct`) that gives a value, null or a refusal. A **Path**, a typed reference to a field of `Env`, is an expression (`path.ts:32`), and the one a write may target | `path.ts`, `node.ts`, `expr.ts`, `ops/` |
| **Transition** | Built from expressions: one guarded step, which is a guard expression, writes (each a target path and the expression for its next value, row 51) and emitted records | `transition.ts` |
| **Verdict** | Given back about them: what a reader that does not run a term answers, True, False with a witness, or Unknown with a reason | `verdict.ts:48` |

**Sources.** `#598` (2026-11-20, "MetaKit as an `Env`-Indexed Calculus"): "the kernel reduces to Schema + Path + two total, first-order ASTs", listed as `Path`, `Expr`, `Transition`, `Verdict`. `#598` (2026-11-19): "four real core primitives". `#648`: "Keep the kernel small: `Expr<Env, A>` over Effect Schema, with Path, operation application, structural elimination/binding, and an explicit opaque boundary." The post `docs/blog/2026-11-28-beyond-components.md:96` names three (a path, an expression, a transition): the three an author writes. These counts agree once it is asked what each thing is made of. `Path extends Expr` in the code, so `#598`'s Path and Expr are one primitive; a transition holds no term that is not an expression; a verdict holds no term. So one thing is primitive, and the other two are named because every layer speaks them, not because either adds a second kind of term (maintainer's review of the base, 2026-11-29).

**Inside the expression: one carrier, four formation rules** (`#680`). `Expr<Env, A>` (`path.ts`: contravariant in `Env`, covariant in `A`, and a `Path` is one) is the judgement "under `Env`, this term has a value in `A`". Its seven node kinds are four rules; the number of tags is not the number of ideas.

| Rule | Kinds | What the rule must state |
|---|---|---|
| Introduce a value | `Lit` | The literal is in its Schema's domain |
| Refer | `Path`: to a field of `Env`, or to what an enclosing form bound | The scope the reference is resolved in |
| Apply | `Call`, of a core operator or a custom operation | Strict: every argument is evaluated, a refusal decides before null (rule 3), then the operator's null rule |
| Eliminate or bind | `If` chooses on a boolean and `Match` on a text, two forms of one rule and neither built from the other (row 31), and only the branch taken is evaluated; `Rows` binds each element and folds | Which branch or body is evaluated, and in what scope |

`Opaque` is none of the four: it is where the calculus stops (row 32). The calculus is first-order and has **one binder**, `Rows`. A function (`Fn`) binds nothing when a term is read: a call substitutes its arguments when the term is built. `matchTags` binds nothing either: an arm reads the subject's own path, narrowed. There are no function values and no recursion (§1). B6 writes these rules down as tested sentences.

**Moving a term to another environment** (`#701`). A term is written over one environment and used in another by substitution: each field it reads is given by a term over the new environment. The kernel has no value for such a mapping and needs none (row 86). It substitutes in three ways, kept apart because each promises something different (row 87). *A path move:* `Path.compose` and `Expr.lift(path, term)` put every read under a path; nothing is copied, dropped or evaluated twice. *A call:* `f(args)` puts a term in place of each parameter and keeps the function's contracts as a refusing guard (row 21); `Fn.contramap`, `Fn.compose` and `Fn.partial` are calls built ahead of time. *A writable embedding:* `Transition.lift` and `Machine.each` move reads and write targets together, along a path only, because a term that computes a value does not say how to write it. Each leaves a bound reference alone (row 41). The laws they keep, and the one rewrite they should share, are W12 item 23.

`#680` lists a transition among "domain contracts built using Expr". That is the reading above: a transition is built from expressions and adds no term. It stays in the kernel all the same (`#598`): the issue itself says a read-only term cannot state a write target or an order of writes, and the step is one of the two reference readers (rule 1).

**A node holds the reference reading of what it applies, and no other part of its meaning.** A `Call` holds its operator's evaluator (`Op.evaluate`, `node.ts:164`) and a `Rows` its fold's (row 30), so a page ships only what it builds (rule 14). Every other reader (SQL, the checker, the solver, the codec) owns a table keyed by the id. That is what "one term, many readers" means here.

**What the kernel holds**, and nothing else:

1. The expression, the transition and the verdict, and their constructors.
2. The expression's node kinds (`node.ts:445`): `Lit`, `Path`, `Call`, `If`, `Match`, `Rows`, `Opaque`.
3. The closed operator set (`CoreOpId`, `node.ts:16`), each a descriptor a `Call` holds (`node.ts:164`), and one table per reader typed by `CoreOpId`.
4. The custom operation's descriptor, `ForeignOp` (`node.ts:225`). `'Foreign'` is the tag of an operator descriptor inside a `Call`, not an eighth node kind; the `Node.foreign` constructor is gone (`9a7a0d72f`). A reader is handed the implementations as a value (`ForeignImplementations`), never finds them.
5. The two reference readers (rule 1): `evalNode` (`ops/eval.ts:165`) and the step (`evaluateStep`, `transition.ts:600`).
6. Partial evaluation (`residualizeNode`, `judgeNode`, `settleNode`), the reads of a term (`readsOfNode`), and the static facts readers share about a term (its kind, whether it can be null, whether it can refuse, whether it is an integer).
7. The property tables (`opProperties`, `foldProperties`, `writeProperties`).

Everything else is built from that by rule 23: domain Schemas, aggregates, relations, machines, policies, functions, custom and derived operations, languages, stores; and also the readers that are not the reference (SQL, the prepared interpreter, the solver, the codec). A reader outside the kernel walks a term through `Node.$match` and the public facts, as a third party's would.

**The held-value boundary (row 267; W12 item 67).** A state value and the value an expression reads from it are two forms of one thing, and the base holds the one crossing between them. For a Schema AST there is a *hold plan*: `read`, from the stored form to the logical form (a none, an absent key, a held `undefined` and a `null` all read null, row 122; a declared set as its canonical list and a keyed list held, rows 125 and 143; a struct as its declared fields only), and `write`, from a logical value back to the stored form its place holds (a `null` write stores a `none`, a `null`, or nothing, or refuses, as `absenceOf`'s `nullWrite` says). The plan is derived from the AST on `absenceOf` — the one answer to how a field holds no value — and cached by the AST's fingerprint, never by its identity and never from a value's runtime shape. Where the place carries no AST there is no plan: the read and write are storage, and the type says so. Three consequences the readers inherit without restating: a value whose runtime shape contradicts its plan refuses by name in every reader alike, because `Schema.is` admitting a shape (extra keys, an `Option` under `Unknown`) does not make it the declared one; equality and its refusals are judged once, on logical values after the read; and a reader's facts — present, finite, refined — hold only where they hold for every value that can arrive, widened at each union, conditional and `Option` on the way. A kept value is the reference fold maintained through the same read and write, so the boundary is crossed once however a value is derived.

**How the base stays one (rows 268 and 269; W12 item 68).** A concept settled above is kept by a funnel, not by memory: one kernel home answers it, every other answer in `src` is found by a census test and listed with the question it alone answers, and the list only shrinks (rule 32). Where bytes need a second home — the lowered entry cannot import the evaluator, so its equality, text and traversal walks are mirrors — the mirror is named in the census and held to the kernel by the differential law of rule 24, which draws the shapes that broke it before (row 267 H). Three further funnels of the same shape: an export is referenced outside its file or listed as deliberate public surface through the entry that re-exports it, and no two live passes share an id (rule 34); a reader that answers from a caller's value traverses it once through the one traversal home, on a copy, as the step does since item 66 (rule 35); and a reader that cannot yet pass its law refuses or answers `Unknown` throughout (rule 33). A census is itself a reader of the codebase: it lands with a mutation that plants the offence it forbids, or it does not land.

**Where the code is larger than the base** (read at `f61149cdc`):

- **Node kinds: seven, where `#598` said "fixed at 6 nodes forever".** `Rows` was added the next day because a `Call` evaluates its arguments once in the caller's environment and cannot ask a test of each element (`metakit-kernel-convergence-DESIGN.md:172`). That reason stands (§3.2). What does not fit the base is how `Rows` is read: every other kind is read from what the node holds, and `Rows` from two module-level variables (`ops/rowsReading.ts:24-25`) that `loadRows` fills (`ops/rowsLoad.ts:37-40`), first writer wins (`:28-35`), called from six places (`expr.ts:791`, `relation.ts:189`, `can.ts:26`, `artifact.ts:993`, `foldChecks.ts:65`, `ops/arr.ts:388`) and exported from `/build` for other packages. A `Rows` node built by hand throws until someone calls it (`ops/rowsReading.ts:41-45`). The reason is bytes (a page with no fold carries none), and a `Call` gets the same bytes by holding its descriptor. This is hidden state against rule 9 and a hook against rule 23. §9.3 row 30.
- **`Rows` holds ten folds** (`node.ts:388-398`) over two sources, and a `reduce` fold holds a `ForeignOp`. Whether ten are primitive is part of B5.
- **Operators: 50.** `#598` (2026-11-20) expected "~25–45 total", with derived operations as "ordinary TypeScript functions that construct `Expr` trees from primitives". Candidates to derive, by definition only and none probed: `eq.isNot` (`not(is)`); `ord.gt`, `ord.gte`, `str.gt`, `str.gte` (the `lt` forms with operands swapped); `num.neg` and `num.sub` (one from the other and `add`); `null.isNull` (`eq.is(x, null)`); `arr.isEmpty` (`count = 0`); `set.subset` and `set.disjoint` (emptiness of `difference` and `intersect`); `time.overlaps` (two comparisons under `and`). What may keep one primitive: a refusal names its operator (`ops/ord.ts:22-35`), swapped operands change which of two refusals is reported, and a derived `lte` writes its operands twice in SQL. B5 decides each by §4.3's reverse test.
- **Ways of writing: twelve** (`transition.ts:106-127`), with a thirteenth proposed (§5.2 `replace`). Each write also says itself twice, as a value and as a way; row 51 keeps the value. Part of B5.
- **`Opaque`** is a node kind whose `run` already grew a parameter (decision 23) and which `Transition.opaque` (`transitionOpaque.ts`) builds on. `#598` and `#648` keep an opaque boundary in the kernel. §9.3 row 32.
- **Hidden state in the kernel**, beyond `Rows`: an identity counter and a `symbols` map that never clears (`node.ts:491-493`, P12); a module-level nesting counter that names fold binders while a body is built (`ops/arr.ts:327-330`); two module-level slots that hand `laws.ts` its evidence constructor (`ops/laws.ts:419-428`); a Schema acceptor cache (`transition.ts:464`). The inventory marks 33 exports as holding run-time state (`packages/metakit/docs/inventory.md`); nine of them are these.
- **One binder, three mechanisms.** A bound reference is a `Path` whose first segment is the binder's name, in the same namespace as `Env`'s fields: `each`, `each#1`, … by nesting depth (`node.ts:422`, `ops/arr.ts:327-330`), which is de Bruijn levels spelled as field names. So a field named `each` is typed away inside a fold (`ops/arr.ts:312`); the level comes from a module counter while the body is built, not from where the term ends up, so `Fn` renames binders when a call lands inside a fold (`freshenRows`, `fn.ts:336`); and the codec renames them a third time to `$r0`, `$r1`, escaping a free head that starts with `$` (`artifact.ts:1213-1217`). The name is read at 48 places in 16 source files, and `docs/semantics.md` has no sentence on how a bound reference is resolved. Row 41, B3(b).
- **A contracted call multiplies the tree at every level.** The guard of rows 21 and 22 states the body once per rule. Probe (2026-11-28, `f({ x: f({ x: … }) })` over a function with `returns` alone, then with `where`, `returns` and `ensures`): five deep, the term is 1,578,291 and 4,881,779 nodes walked as a tree, 371 and 442 distinct node objects, and 11 nodes for `f.bare`; evaluation takes 188 ms and 546 ms. The tree grows 11 and 14 times per level, the graph by 73 and 87 nodes. The builders already share; the readers walk. Row 42.
- **Layers above reach past the door.** A syntax scan finds about 90 imported names in 27 non-kernel files that no kernel entry exports (B2's test replaces this estimate with the exact list). They fall into five groups, which is what the kernel's API is missing:

| Private names | Imported by | What the base lacks |
|---|---|---|
| `ops/kind` (`present`, `cannotRefuse`, `isFiniteNumber`, `isText`, `kindOf`, `isSafeRead`, `maxAbsOfAst`, …), `ops/integerTerm` (`isIntegerTerm`, `isIntegerLiteral`, `isAlwaysInteger`, `isFraction`), `ops/textChecks` | `fn.ts`, `operation.ts`, `operationChecks.ts`, `propertyChecks.ts`, `sqlLowering.ts`, `abstract/{fields,fits,lists}.ts`, `prove/{shape,transition}.ts` | Public static facts about a term (item 6 above). Today only `fractionBesideInteger` is exported, for one caller |
| `ops/guard` (`guardedBy`, `guardPlan`, `conjoin`, `matchGuard`, `UnstatedGuard`, `storedGuardInputs`, five more) | `fn.ts`, `operation.ts`, `sqlLowering.ts` | The refusing guard of decisions 21 and 22 is `Fn`'s contract machinery filed under `ops/`. It is standard library, built on `Match`; SQL recognises its shape by a private matcher |
| `storedGuardInputs`, a symbol `Operation.expandDerived` puts into the argument record it passes to a function, under a cast (`operation.ts:944-950`), so `callSymbolic` guards literal arguments at evaluation instead of decoding them at build (`fn.ts:772`) | `operation.ts`, `fn.ts` | The behaviour is right and the channel is hidden: a public call form on `Fn` for arguments that are stored values |
| `ops/eval` (`applyForeign`, `matchArm`, `normalizeRead`), `ops/format` (`formatValue`), `ops/table` (`coreOps`, `coreArity`, `isCoreOpId`), per-operator helpers (`isShift`, `roundHalfEvenBig`, `isOnZero`, `isRoundingMode`, `mulScaledOp`) | `interpreter.ts`, `artifact.ts`, `conformance.ts`, `abstract/rowOf.ts`, `operationChecks.ts`, `sqlLowering.ts`, `prove/lower.ts`, `domain/fixed.ts` | What a second reader needs to agree with the reference: the read normalisation, the arm rule, the foreign-call rule, the operator table. `applyForeign` is public only by a re-export from `/operation` |
| `ops/core` types and the unchecked `call` (`EnvOfInput`, `ValueOfInput`, `NullOf`), `assertLiftablePath`, `abstract/unordered` (`ordered`, `Slice`), `ops/laws` (`issueForeignEvidence`) | `domain/*.ts`, `relation.ts`, `machine.ts`, `policy.ts`, `operationChecks.ts` | The input types a constructor outside the kernel needs to write its own signature; the liftability check; the checker's unordered-comparison refusal |

  Fair use, not a hook: `/machine` taking `evalNode` and `readsOfNode`, `/policy` taking `Abstract`, `/domain` taking operators, `/relation` taking `Arr`'s helpers. Those names are public (`/build`, `index.ts:18-29`); the modules import them by file, which rule 14 wants.

## 5.1 Identity: a definition is named by its content

`#579` states the aim: "Unison-like benefits within the declarative TypeScript subset: change-impact analysis, incremental verification, deterministic compiled-plan caching, exact semantic versioning of durable operations, and eventually portable definition resolution, without a new programming language". Unison names a definition by a hash of its syntax tree, so a rename changes nothing, an unchanged definition never needs re-testing, and code can be sent to another machine by hash. MetaKit can have that for what is written as MetaKit data, and for nothing else: TypeScript closures and Effect programs cannot be hashed.

A definition has three identities. They answer different questions and must never stand in for one another.

| Identity | What it is | Changes when | Used for |
|---|---|---|---|
| **Name** | A logical id a person chose (`DeclarationId`, an operation's `id@version`, a transition's tag) | Someone renames it | Finding it; reading a report. A name is metadata and is never hashed |
| **Definition hash** | A hash of the definition's canonical form, the types it reads, and the hashes of the definitions it refers to | Its meaning could change | Deciding whether two definitions are the same one; keying anything derived from the definition alone |
| **Evidence key** | The definition hash plus who checked it and under what: the reader and its version, each implementation's identity, the assumptions | Any of those change | Reusing a proof, a test result, a compiled plan. Exists today as `Artifact.evidenceKey` |

A definition hash has two strengths, as `#579` asks:

- The **executable hash** covers what a reader runs: an expression's tree; a transition's guard, writes and emits; a function's parameters and body.
- The **contract hash** covers the executable hash plus what is claimed about it: a transition's `ensures`, a function's `where`, `returns` and `ensures`, an operation's declared claims.

A compiled SQL statement or native artifact is keyed by the executable hash, so adding a postcondition does not recompile anything. A proof is keyed by the contract hash, so adding a postcondition does invalidate it.

**What goes into a hash**, in a canonical form whose rules are written down and versioned:

1. **A domain tag**: the kind and the canonical format's version (`metakit/expr@1`, `metakit/transition@1`, `metakit/operation@1`, `metakit/fn@1`, `metakit/machine@1`), so a transition and an expression can never collide and a change of rules cannot be mistaken for an unchanged definition.
2. **The term**, in evaluation order, with local binders renamed. No reassociation, no reordering of commutative operands: two trees that mean the same thing but are written differently have different hashes. That is deliberate (`#579`: "do not attempt to prove algebraic equivalence").
3. **The interface**: every path the definition reads, with its kind, nullability and admitted literals (the slots of §6.1 of the adapter plan). Without this, one tree over an integer field and the same tree over a text field share a hash.
4. **References, by hash.** A call to a derived operation contributes that operation's hash, which covers its parameters, result, null rule and body. So changing a body changes every definition that calls it, with no version to remember to bump. A machine's hash is the hashes of its transitions.
5. **Opaque leaves, by name.** A primitive custom operation is implemented by a JavaScript function and has no content to hash. It contributes its `id@version`, and the definition is marked as depending on a named leaf. Its implementation's identity belongs in the evidence key, where it already is. `id@version` is a compatibility assertion by its author, not a proof that two implementations agree.

Never in a hash: names, documentation, source positions, test evidence, the TypeScript variable a definition was assigned to.

**What a hash is not.** Not an authorization token, not a proof of correctness, not a result-cache key (a result also depends on the data, the principal and freshness), and not Remote's `QueryRef.identity` (a query's name plus its input, which stays as it is). It is also not a row's name. An instance (a root, a row of a keyed list, a journal's stream) is named by its *address*: the root's declared name and a path whose keyed segments hold keys, which must stay the same when a rule is edited, where a hash must change. The two kinds, the laws a key keeps and which kind each cache's key is are in [`metakit-identity-DESIGN.md`](../metakit-identity-DESIGN.md) (row 155; W12 items 55 to 58).

**The manifest.** A build can emit one deterministic file: every definition's hash, kind, references and canonical form, and a separate table from names to hashes. Comparing two manifests then says exactly what happened: *renamed* (same hash, new name), *changed*, *added*, *removed*, and *affected* (everything whose hash changed because something it refers to did). Nothing at run time needs the manifest; it is for tooling and build comparison.

**What stays out**, so this does not grow into a second system:

- No codebase-as-database, no hash-addressed imports, no structural editor. TypeScript files stay the source.
- No hashing of closures, `Opaque` nodes or Effect programs. A definition holding one has no hash, and says why.
- Renaming a Schema field changes the hash. That is a real change against stored data; Entity versions and upcasters own it.
- A server never runs a definition a client sent. It resolves a hash against its own manifest, or refuses.
- Ordinary evaluation never hashes anything.

## 5.2 Phases: a machine whose states are named

**The problem**, as a public critique of an Effect UI component put it (2026-11-27): a dialog modelled as `{ open: boolean, asking: boolean, … }` has four combinations of which one is impossible; `asking: false` is reset by hand in six handlers; and the one real decision (close, or ask first) is hidden in a ternary inside a handler. MetaKit today answers only the third well. An invariant plus `Prove.machine` *catches* the impossible state but does not make it unrepresentable; the resets are as repetitive as anywhere; and there is no named state, so nothing says "this transition goes from Editing to Confirming" (`#612` mentions "named domain phases" once, with no design).

**The design, in one sentence:** a phase is a variant of a tagged union in the state Schema, a transition names the phases it leaves and the phase it enters, and all of it lowers to guards and writes the kernel already has.

```ts
// Illustrative; not compiled. Names are settled in §9.3.
const Dialog = Schema.Struct({
  saved: Schema.String,
  phase: Schema.Union([
    Schema.TaggedStruct('Closed', {}),
    Schema.TaggedStruct('Editing', { draft: Schema.String }),
    Schema.TaggedStruct('Confirming', { draft: Schema.String }),
  ]),
})

const DialogMachine = Machine.make({
  state: Dialog,
  phase: state => state.phase,
  // `phase` holds one typed reference per variant, derived from the Schema:
  // phase.Closed, phase.Editing, phase.Confirming. No phase is named by a string here.
  transitions: ({ from, phase, state }) => ({
    Open: from(phase.Closed).to(phase.Editing, { draft: state.saved }),
    Edit: from(phase.Editing).to(phase.Editing, ({ input }) => ({ draft: input.value })),
    RequestClose: from(phase.Editing).choose(editing => [
      { when: Eq.is(editing.draft, state.saved), to: phase.Closed },
      { otherwise: true, to: phase.Confirming, with: { draft: editing.draft } },
    ]),
    KeepEditing: from(phase.Confirming).to(phase.Editing, confirming => ({ draft: confirming.draft })),
    Discard: from(phase.Confirming).to(phase.Closed),
    Save: from(phase.Editing, phase.Confirming).to(phase.Closed, undefined, leaving => [
      Transition.set(state.saved, leaving.draft),
    ]),
  }),
})
```

The string `'Closed'` appears once, where the variant is defined. Everywhere else a phase is the value `phase.Closed` (rule 22). A misspelt phase is then an unknown property at the place it was typed, completion lists the phases, and `to(phase.Editing, …)` can require exactly that variant's fields because the reference carries its type.

**The same design in the vocabulary of `#612`.** The successor RFC already has most of the frame, and this is where phases plug in:

- *What `#612` already gives.* Its transitions are **arms**: `Transition.on(msg.RequestClose).when(…)`, with `update` a list, so one message having several guarded arms is native (today's `Machine` allows one transition per tag). Admission is first-class: a control built with `Slot.action({ invoke: discard.intent() })` derives its enabled state from the arm's guard, and a refused guard is a typed rejection distinct from a no-op. It refers to things by typed reference throughout (`msg.Increment`, `model.qty`, `increment.intent()`). So the third complaint, a decision hidden in an `if`, is answered by the RFC as written.
- *What `#612` leaves open.* §3 says a transition has "an admission predicate" and §5 says the machine evaluates "one pure synchronous arm", but not which arm when two admit. §10 says only "Named domain phases can produce runnable statecharts", with no design. Its model is any `Schema.Struct` and its writes are `.set(path, expr)`, so the impossible state is caught by an invariant, not excluded, and the resets are as repetitive as in the critique.
- *What this section adds to it.*

```ts
// Illustrative; in the shape of the RFC's own §4 sketch.
const Dialog = Block.define({
  model: Schema.Struct({ saved: Schema.String, phase: DialogPhase }),
  messages: { Open: Schema.Void, RequestClose: Schema.Void, Discard: Schema.Void /* … */ },
}).build(({ model, msg, phase }) => {
  const open = Transition.on(msg.Open).from(phase.Closed).to(phase.Editing, { draft: model.saved })
  const closeClean = Transition.on(msg.RequestClose)
    .from(phase.Editing)
    .when(editing => Eq.is(editing.draft, model.saved))
    .to(phase.Closed)
  const askFirst = Transition.on(msg.RequestClose)
    .from(phase.Editing)
    .otherwise()
    .to(phase.Confirming, editing => ({ draft: editing.draft }))
  const discard = Transition.on(msg.Discard).from(phase.Confirming).to(phase.Closed)

  return {
    update: [open, closeClean, askFirst, discard],
    surface: Surface.define({
      // Enabled only while confirming, derived from the arm's `from`; nobody writes that condition.
      discard: Slot.action({ label: 'Discard changes', invoke: discard.intent() }),
      // A conditional range bound to the phase: mounted in Confirming, gone otherwise.
      confirm: Slot.when(phase.Confirming, confirming => /* … */),
    }),
  }
})
```

  Three things the RFC should then say: **arm selection** (arms for one message are tried in declaration order, and an arm fires only if no earlier one admitted, so they are disjoint by construction; `otherwise()` is the arm with no condition of its own); **`from` and `to`** as sugar over an admission conjunct and a `replace` write; and **phases as the structural dependency of §4.1**: a conditional range's read set is the phase tag, so entering `Confirming` mounts one range and patches nothing else.
- *What the successor gains beyond the critique.* A control knows which phase enables it before anyone clicks. The nested-dismissal behaviour of §4 (Escape closes the innermost eligible owner) gets its eligibility from the phase: a dialog in `Closed` is not eligible. The SSR planner of §7 can reason about reachability by phase: a closed dialog's confirm template and its draft need not ship until an arm into `Confirming` is reachable.

What each part does to the three complaints:

- **The impossible state cannot be written down.** There is no `asking` flag; "asking" is the `Confirming` variant, and a closed dialog has no draft at all.
- **Nothing is reset by hand.** Entering a phase replaces the whole variant, so the fields of the phase being left are gone. No handler mentions them.
- **The decision is an edge.** `RequestClose` has two named outcomes with their conditions, as data.

**Why this shape and not another.**

- *Effect Schema stays the type authority (rule 7).* The phases are an ordinary union of `TaggedStruct`s. There is no phase type of MetaKit's own, and a model with no declared phase is still a valid machine.
- *It is derived, not a new kernel concept (rule 4.3).* `from(phase.Editing)` is the guard conjunct `Eq.is(state.phase._tag, 'Editing')`, with the tag string supplied by the reference. `to(phase.Closed)` is a write. So every reader works unchanged: SQL sees a tag column and nullable payload columns, the prover sees an equality fact it already case-splits on, the dependency graph sees the paths written, the Reffect adapter sees a text slot. `Expr.matchTags` already reads such a union.
- *One message, several outcomes, without relying on order.* `choose` lowers each alternative to its own transition whose guard is its condition **and the negation of every earlier one**, so exactly one can fire. A statechart resolves this by document order; here the alternatives are disjoint by construction, which a reader can rely on. Today a machine holds one transition per message tag, so this is the one change to `Machine`'s shape.
- *Inside `from(phase.Editing)`, the variant's `draft` is typed and never null.* The narrowed accessor is what `matchTags` already hands a branch.
- *A flat set of phases, on purpose.* Nested states are `Machine.lift` and `Machine.compose`, which exist. "From any of these states" is `from(phase.Editing, phase.Confirming)`. History states, parallel regions and entry or exit actions are not built until an example needs one: with whole-variant replacement, the usual reason for an entry action (resetting fields) is gone.

**What it needs that does not exist.**

1. **A write that replaces a struct or variant from field expressions.** Expressions are scalar; nothing builds `{ _tag: 'Confirming', draft: <expr> }`. The kernel's idiom for this already exists in list writes: `Transition.append(list, { id: …, title: input.title })` takes a record of field expressions. The addition is the same for a single value: a `replace` way of writing whose value is a record of field expressions and whose target is a struct or union path. This is a thirteenth way of writing, against a settled "the set is fixed", so it goes through admission: every reader's answer (evaluation builds the value; SQL sets the tag and payload columns and nulls the rest; the prover assigns the fields; the graph records the target; a bundle carries one write value per slot), conformance vectors, and its commute and idempotence properties in `writeProperties`.
2. **`Machine` accepting several transitions for one message**, produced only by `choose`.
3. **The phase helpers** (`from`, `to`, `choose`) in `metakit/machine`, built from the public API.

A phase with no payload needs none of item 1: `Schema.Literals(['closed', 'editing', 'confirming'])` and `Transition.set` work today. So phases can ship on a literal field first, and gain payloads when `replace` lands.

**What falls out once edges are data.**

- **A state diagram** generated from the machine, never drawn by hand.
- **Reachability:** a phase no edge enters; a phase no edge leaves; an edge whose guard the prover shows can never hold.
- **A phase-by-message table:** for each phase, which messages move it and where, and which are refused. The gaps are visible instead of discovered.
- **Invariants scoped to a phase.** "A confirming dialog has unsaved changes" is a refinement on the `Confirming` variant's Schema, and `Prove.machine` checks every edge into `Confirming` establishes it.
- **A database constraint for free:** payload columns are null unless the tag matches.
- **Affordances per phase**, from the `affordances` that exists.

**Risks to settle by probe before building.**

- Whether TypeScript infers the phase names and each variant's fields through the `({ from }) => …` callback with no annotations. `matchTags` suggests yes; a type test decides.
- What the reference evaluator does today when a transition writes a field under a union variant that is not the current one (related to K3).
- What upstream Effect UI ships. The critique ended "not for long", so they may add states themselves. W7 reads their source first and learns from whatever they build; the successor is its own runtime (`docs/direction.md`), so nothing here waits on them.

Questions this table raises, which W3 answers:

- **`Fn` and `Operation.derived` overlap.** A derived operation adds a named identity and a Schema refusal at the call, but refuses any `Fn` that has a `where`, an `ensures` or obligations. So contracts and identity cannot be had together today.
- **`Language` adds little over a plain object of operations**: a duplicate-id check and an exhaustive `implement` type. `Operation.implementations` builds the same table a second way.
- **`syntax.grammar` references no `Expr`, `Operation` or `Language`.** Nothing in it is specific to MetaKit.
- **Entries that look light pull heavy code.** `/graph` reaches SQL lowering through `/graph/readiness`; `/language`, and through it `/syntax`, `/tooling` and `/interpreter`, reach SQL lowering and `temporal`; `/policy` closes over 55 files.
- **`/conformance` mixes test tooling with `coreOps`**, and `/sql` re-exports lowering internals.
