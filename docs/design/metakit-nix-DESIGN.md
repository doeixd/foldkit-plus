# MetaKit and Nix

**Status: low priority, on the back burner.** A design for later, with nothing scheduled; it belongs to [workstream W6](./metakit/workstreams/W6.md) (targets). Written 2026-12-05 at the maintainer's request. Nothing here is built, and nothing here may be built before W6's own needs are met. **When it is built, its main deliverable is the list of improvements it reveals in MetaKit's core design.** The Nix code it writes is second to that list, as [W11](./metakit/workstreams/W11.md) intends: build a common thing, and fix in the core what building it shows ("What building it should teach the core", below). Every claim is marked: **built** means code in this repository, **probed** means compiled and run for this note (scratch in the untracked folder `packages/metakit/.rnix/`), and **proposed** means it does not exist.

## The question

The maintainer, 2026-12-05: "Theoretically [MetaKit] also provides a great foundation to compile to something like Nix, right?"

Yes, in two ways that should be kept apart, and with three corrections to the first answer given.

1. **Nix as a target.** A MetaKit rule can be printed as a Nix expression that gives the same answers, as one is printed as SQL or as plain JavaScript today. A language for typed configuration, defined with MetaKit, can then emit a NixOS module, with its rules carried into Nix as assertions. This was probed: nine terms over 14 edge inputs gave 126 answers in Nix equal to the reference's.
2. **Nix's model for MetaKit's own build.** Nix names a build by a hash of its inputs and caches its output by that hash. MetaKit already names every definition by a hash per node. So lowering a definition can be cached the same way: keyed by its hash, the target and the compiler's version. The note recommends a cache of MetaKit's own, keyed as its proofs and stored SQL already are, over emitting real Nix derivations.

## What Nix is, for this note

Nix is a package manager and build system with a small language of its own (the [Nix manual](https://nix.dev/manual/nix/stable/), read at 2.34.9; probed with Nix 2.36.0).

- **The language** is lazy and pure: values are integers, floats, strings, paths, booleans, `null`, lists, attribute sets (records keyed by name, called *attrsets*) and functions.
- **A derivation** is "a specification for running an executable on precisely defined input to produce one or more store objects" ([derivations](https://nix.dev/manual/nix/stable/store/derivation/index.html)).
- **The store** (`/nix/store`) holds each output under a path that is a hash. For an ordinary derivation the hash is of its inputs, so the path is known before building. For a *content-addressed* derivation it is the hash of the output, known only after ([outputs](https://nix.dev/manual/nix/stable/store/derivation/outputs/index.html)). Content-addressed derivations that float are still experimental (`ca-derivations`, [experimental features](https://nix.dev/manual/nix/stable/development/experimental-features.html)).
- **The NixOS module system** builds an operating system's configuration by merging many modules. Each declares typed options (`lib.mkOption { type = lib.types.port; }`) and defines values; checks that span options are `assertions`, a list of `{ assertion; message; }` the evaluation refuses on ([assertions](https://github.com/NixOS/nixpkgs/blob/master/nixos/doc/manual/development/assertions.section.md), [`lib/types.nix`](https://github.com/NixOS/nixpkgs/blob/master/lib/types.nix)).

## Three corrections to the first answer

**Nix is pure, not total.** The first answer said MetaKit terms "are pure and total, as Nix expressions are". Nix has general recursion, `throw`, `abort` and infinite recursion. MetaKit terms always end with a value, null or a refusal. So Nix can hold everything MetaKit says, and MetaKit cannot hold all of Nix. That is the right way round for a target.

**MetaKit does not refuse NUL in text; its profile does.** A path read returns text holding a NUL unchanged. Equality and the text operators refuse it (`unportable`), and the bundle profile `metakit/safe-int-k3@1` keeps it out at the boundary. Nix cannot hold it at all (probed: `builtins.fromJSON` of `"a\u0000b"` fails with "cannot be represented as Nix string because it contains null bytes"). So a value sent to Nix is screened when it is emitted, and inside the profile nothing changes.

**Integer overflow is an error Nix cannot catch, and text is bytes.** Nix integers are signed 64-bit, and overflow stops evaluation ("integer overflow in adding", probed). `builtins.tryEval` does not catch it (probed), so a lowering must decide the range before it multiplies. And Nix strings are "a sequence of bytes" ([types](https://nix.dev/manual/nix/stable/language/types)): `builtins.stringLength "é"` is 2, where MetaKit's `str.len` counts code points and gives 1. Ordering agrees: Nix compares bytes, and UTF-8 byte order is code point order, which is MetaKit's (`ops/str.ts`).

## Direction 1: a MetaKit term, printed as Nix

The smallest example is the rule "TLS on wherever a service is public", over a service whose `tls` may be null. In MetaKit (probed, `.rnix/term.ts`):

```ts
import { Schema } from 'effect'
import { Bool, Expr } from '@doeixd/metakit'

const Service = Schema.Struct({
  public: Schema.Boolean,
  tls: Schema.NullOr(Schema.Boolean),
  // … port, replicas, host, kind
})
const tlsRule = Expr.in({ svc: Service }, ({ svc }) => Bool.or(Bool.not(svc.public), svc.tls))
```

`Artifact.encodeExprBundle(tlsRule, { env, profile: Language.safeIntK3 })` (with `Artifact` from `@doeixd/metakit/artifact`, `Language` from `@doeixd/metakit/language`, and `env = { svc: Service }`) writes it as a bundle: the node table in the profile, each distinct subterm once. A printer of about 25 lines (`.rnix/print.ts`) turns the table into one Nix `let`, so a shared subterm stays one binding:

```nix
mk: env:
  let
    n0 = mk.read (env."svc"."public" or null);
    n1 = mk."bool.not" n0;
    n2 = mk.read (env."svc"."tls" or null);
    n3 = mk."bool.or" n1 n2;
  in n3
```

`mk` is a prelude of the profile's 27 operators as Nix functions (`.rnix/metakit.nix`, about 80 lines), the Nix counterpart of `@doeixd/metakit/lowered`. `mk."bool.or"` is Kleene's three-valued `or`, as MetaKit's is: `false` or `null` gives `null`.

**What happened.** Nine terms (the rule above; `num.mul` and `num.add` at the ends of the safe range; trim, case and concatenation; `str.len` on `"Café 😀"`; `endsWith` and `contains`; an order past the surrogate range; an `If` over a `Match`; `eq.is` against null) were evaluated by `Expr.evalResult` on 14 inputs. The same 126 calls were run by `nix-instantiate --eval --strict` in the `nixos/nix` container. Every answer was equal, refusals included. The check can fail: with `str.len` written as `builtins.stringLength`, three calls disagreed; with `num.mul` written as plain `*`, Nix stopped with "integer overflow in multiplying". One evaluation of all 126 took 0.11 s inside the container.

### A refusal is a value, not a `throw`

The prelude writes a refusal as `{ __refused = "unsafe-integer"; }` and every operator passes it on. Three reasons:

- MetaKit's answers distinguish null from a refusal, and a refusal carries its reason. `builtins.tryEval` of a `throw` gives `{ success = false; value = false; }`: the reason is lost.
- Some refusals do not refuse: `null.coalesce(1, refused)` is `1`, and `any` is true past a refused element. With refusals as values this is ordinary code.
- Every operator is then total, so Nix's laziness cannot change an answer. An untaken branch that would refuse is never forced, and forcing it would give the same answer anyway.

A host that wants Nix's own failure (a NixOS build that stops) turns the value into a `throw` at the very end, once, with the reason in the message.

### Two ways to emit, and when each is right

- **Emit values.** MetaKit evaluates, and Nix receives data: an attrset, a list, a string. Exact by construction, apart from the boundary screens of the table below. This is right for a configuration fully known when it is built.
- **Emit terms.** The rule itself is printed, and Nix evaluates it against values only Nix knows: another module's option, `pkgs.system`, a value after the module system merged several definitions. This is right for a rule that must still hold after Nix has done its merging, which is the case for the assertions of the configuration language below.

## The mapping, operator by operator

"Exact" means the Nix gives the reference's answer on every input inside the profile. "Guard" means it does with a check the lowering writes. "Refuse" means the lowering names the part and declines ([plan](./metakit-PLAN.md) rule 6), using `LowerUnsupportedError` from `@doeixd/metakit/pass`. Rows marked *probed* ran in the agreement check; the others are read from the source and the Nix manual.

### The profile `metakit/safe-int-k3@1`

| MetaKit | Nix | Verdict |
|---|---|---|
| `Lit` int, bool, text, null | literal; text printed with `\\`, `\"`, `\$`, `\n`, `\r`, `\t` escaped | exact (probed) |
| `Path` | `env.a.b or null`: a missing key reads as null, as in MetaKit | exact (probed) |
| `If` | a function over the condition: refused passes on, null gives null | exact (probed) |
| `Match` | `cases.${on}` in an attrset; no case and no fallback refuses `unmatched` | exact (probed) |
| `bool.and`, `bool.or`, `bool.not` | Kleene tables written out; not `&&`, which needs booleans | exact (probed) |
| `eq.is`, `eq.equals` | `==`; `eq.equals` strict over null | exact (probed) |
| `null.isNull`, `null.coalesce` | `== null`; the first value that is not null | exact (probed) |
| `num.add`, `num.sub`, `num.neg` | `+`, `-`, then a check against ±(2^53−1) | guard (probed) |
| `num.mul` | refuse when `abs b > max / abs a`, before multiplying | guard (probed) |
| `ord.*` on integers | `<`, `<=`, `>`, `>=` | exact (probed) |
| `str.lt` and the other orders | `<` on strings: bytes, which is code point order | exact (probed) |
| `str.concat` | `+` | exact (probed) |
| `str.len` | count bytes outside 0x80–0xBF; `builtins.stringLength` counts bytes | guard (probed) |
| `str.lowerAscii`, `str.upperAscii` | `builtins.replaceStrings` over the 26 letters | exact (probed) |
| `str.trim` | `builtins.match` over space, tab, line feed and return | exact (probed) |
| `str.startsWith`, `str.endsWith` | `builtins.substring` on bytes; exact for well-formed UTF-8 | exact (probed) |
| `str.contains` | empty needle is true; else `replaceStrings [p] [""] s != s` | exact (probed) |
| A slot value (a runtime input filled by the host) with NUL or a lone surrogate | none: Nix cannot hold NUL; the profile refuses both | refused at the boundary |

### Outside the profile

| MetaKit | Nix | Verdict |
|---|---|---|
| `num.div` (five rounding modes), `num.rem` | `/` truncates toward zero (probed); each mode from it and the remainder | guard: test zero first |
| `num.mulScaled`, `Money` | integer arithmetic in the same helpers | guard, as `num.mul` |
| A finite non-integer number | Nix floats are IEEE 754 doubles, but `1 == 1.0` is true (probed) | refuse until a profile admits it |
| `NaN`, infinities | `fromJSON` cannot produce them; the reference refuses them in comparisons | refused at the boundary |
| `time.*` (calendar days, months) | civil-date arithmetic over integers in the prelude | guard (proposed, unprobed) |
| `Rows` `any`, `every` | a fold that settles past a refusal, as MetaKit's does | guard (helper) |
| `count`, `sum`, `min`, `max` | `builtins.foldl'` with the range check where MetaKit makes it | guard (helper) |
| `keep`, `find` | `builtins.filter`; the first match | exact once order is kept |
| `reduce` with a custom operation | the operation's own Nix lowering, if it declares one | refuse otherwise |
| `Rec.make`, `rec.get` | attrset literal; `.field or null` | exact |
| `Rec.with`, `Rec.merge`, `Rec.pick` | `//`; `builtins.intersectAttrs` | exact |
| A list; `arr.append`; `arr.at` | list; `++ [ x ]`; `builtins.elemAt` with a bounds check, null outside | exact; guard |
| `set.*` | sorted, deduplicated lists | guard (helper) |
| A keyed list with text or integer keys | an attrset by key (`toString` of an integer) | guard: see below |
| A keyed list with boolean or null keys | `"true"` and a text key `"true"` would collide | refuse |
| `Option`, `NullOr`, an optional key | `null`; a missing attribute, read with `or null` | exact for reading; see below |
| `Opaque`, a custom operation without a Nix lowering | none | refuse |

**Keyed lists as attrsets.** An attrset keyed by the list's key makes a duplicate key impossible to write in Nix too (a second definition of one name is an error). But an attrset is ordered by name, and a keyed list by the order it was written in. So the lowering keeps the order where something reads it (`find`, `first`, a printed list) as a list of keys beside the attrset, and drops it where nothing does (`any`, `every`, `count`, `sum`, a lookup by key).

**Absence.** MetaKit has one absence, null, held four ways (`semantics.md`, "No value"). Reading is exact in Nix: each of the four reads as `null` through `or null`. Writing is not one-to-one: a write of null to an optional key leaves the key out in MetaKit, and Nix's module system distinguishes an option set to `null` from one not defined (a default applies only to the second). The emitter must print each field's absence from its Schema, the same table every reader uses (`absenceOf`), and the agreement check must draw all four.

## How it fits the readers MetaKit already has

Three readers lower MetaKit to another language today, and each has the same shape: a tree of the target's syntax built as data, a printer at the end, and a refusal that names the part.

- **SQL** (`sqlLowering.ts`, `sqlOperators.ts`): pieces of text, values to bind and column reads, rendered by a dialect; `LowerUnsupportedError` (formerly `SqlUnsupportedError`).
- **Plain JavaScript** (`compileJs.ts`, `compileLower.ts`): a `Js` tree printed once; every value printed by `literal` or `JSON.stringify`, never pasted; `LowerUnsupportedError` (formerly `Compile.Unlowerable`).
- **Z3** (`prove/lower.ts`, `prove/solve.ts`): terms of the solver's API; a verdict of `Unknown` with a reason where it cannot.

A Nix target would be a fourth of the same kind (proposed):

- **A reader entry, `@doeixd/metakit/nix`**, holding the lowering, a `NixTerm` tree like `Js`, its printer and `LowerUnsupportedError` refusals (from `@doeixd/metakit/pass`). Rule 26 holds it on the reader side: no value module imports it. Rule 27 says what each operator lowers to travels beside the operator, and the table of all of them is assembled by this reader where it runs, as `sqlOps` is.
- **The prelude as data**, shipped with the entry as the text of one Nix file and versioned with it, as `@doeixd/metakit/lowered` is the JavaScript lowering's runtime.
- **Two inputs.** A bundle, for the profile: the printer of this note reads only the bundle, so Nix is a host of the portable contract, the second after Reffect's Rust host (W6 step 2). And the authored term, for what the profile does not admit (folds, records, keyed lists), as `Compile` takes it.
- **The agreement harness** sits where `a5-sql-replay.test.ts` sits for SQL: it replays the profile's corpus (`safe-int-k3.corpus.json`, 7,296 calls) through `nix-instantiate --eval --strict`, all calls in one evaluation, and draws [row 78](./metakit/decisions/078.md)'s conformance input shapes for what lies outside the corpus. Rule 24 asks for this test before anything relies on a Nix answer. It needs Nix, so it runs in CI in the `nixos/nix` container and is skipped, by name and counted, where Nix is absent.

## A typed configuration language that emits a NixOS module

The NixOS module system checks types one option at a time when it evaluates, and cross-option rules only as hand-written assertions over the one configuration being built. MetaKit can state the options as a Schema, the rules as terms every reader reads, and check the rules against every edit, not only the current value. Probed in `.rnix/config.ts`:

```ts
import { Schema } from 'effect'
import { Arr, Bool, Expr, type Expression } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'

const tlsWherePublic = <Env>(svc: {
  readonly public: Expression<Env, boolean>
  readonly tls: Expression<Env, boolean>
}) => Bool.or(Bool.not(svc.public), svc.tls)

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }))
const Service = Schema.Struct({ port: Port, name: Text.schema, public: Schema.Boolean, tls: Schema.Boolean })
  .pipe(Expr.refine(tlsWherePublic, { message: 'a public service must have TLS' }))

// A port used once: the list is keyed by port, so a second row on a held port has no spelling.
const Config = Schema.Struct({ services: Arr.keyed(Service, each => each.port) })
```

An edit to the configuration is a transition (`AddService` appends a row; `ExposeSecurely` patches a row to `public: true, tls: true`; `Expose`, wrong on purpose, patches only `public`). The emitter prints the options from the Schema, the values from a sample, and the rule as an assertion, lowered by the same printer as above:

```nix
{ lib, config, ... }:
let
  mk = import ./metakit.nix;
  tlsWherePublic = mk: env: let n0 = …; n3 = mk."bool.or" n1 n2; in n3;
in {
  options.metakit.services = lib.mkOption {
    type = lib.types.attrsOf (lib.types.submodule ({ name, ... }: {
      options = {
        port = lib.mkOption { type = lib.types.ints.between 1 65535; default = lib.toInt name; readOnly = true; };
        name = lib.mkOption { type = lib.types.str; };
        public = lib.mkOption { type = lib.types.bool; };
        tls = lib.mkOption { type = lib.types.bool; };
      };
    }));
  };
  config.metakit.services = {
    "443" = { name = "web"; public = true; tls = true; };
    "5432" = { name = "db"; public = false; tls = false; };
  };
  config.assertions = lib.mapAttrsToList (port: svc: {
    assertion = tlsWherePublic mk { svc = svc; } == true;
    message = "metakit.services.${port}: a public service must have TLS";
  }) config.metakit.services;
}
```

**What happened.** The emitted module was evaluated with `lib.evalModules` from nixpkgs 24.11. As emitted, no assertion failed. A second module setting `metakit.services."5432".public = lib.mkForce true` made the lowered rule fail with its message, after Nix's merging, which a value checked only in MetaKit would have missed. A service on port 70000 was refused (note: the original probe emitted `types.port`, which admits `0–65535` and is strictly looser than `minimum: 1`; a real emitter must use `types.ints.between 1 65535` unless `minimum: 0`). On the MetaKit side, `Prove.machine` proved `AddService` (by Z3). It left **both** `Expose` and `ExposeSecurely` undecided ("the value of rows.patch is not bounded in Tier 3"), and a step of `Expose` leaves a state its own Schema refuses (probed, `.rnix/expose.ts`). The prover cannot yet tell the wrong edit from the right one. That is the first finding against the core, and the kind this work exists to find.

**How Schemas map to option types** (proposed): `Schema.Int` with a range to `types.ints.between` (using `types.port` only when the range is `0–65535`, since nixpkgs defines `types.port` as `ints.u16`); `Schema.String` and `Text.schema` to `types.str`; `Schema.Literals` to `types.enum`; `Schema.NullOr` and `Schema.Option` to `types.nullOr`; `Schema.Array` to `types.listOf`; a struct to `types.submodule`; a keyed list to `types.attrsOf` of a submodule keyed by name; a refinement to an assertion lowered as a term. A Schema the table cannot say (a pattern, a refinement outside the profile) is refused by name, not printed as `types.anything`.

**Merging is the hard part.** NixOS merges definitions from many modules: `listOf` concatenates, `str` refuses two different definitions, priorities (`mkDefault`, `mkForce`) choose. A MetaKit configuration is one value. The language should own its options and be their only definer, and carry its rules into Nix as lowered terms, so a rule still holds, or fails loudly, after anyone else's module has merged into it. Modelling Nix's merge itself in MetaKit is a later and larger question (open question 4).

## Direction 2: MetaKit's build, the way Nix builds

### What a "derivation" of a definition would hold

Nix's input-addressed derivation is a recipe named by the hash of everything it reads. A lowering of a MetaKit definition reads:

- **the definition**, named by its executable hash (`metakit/transition@5`, `metakit/expr@4`). With the hash per node (W12 item 38) it already covers the input and supplied Schemas' interfaces and the hash of every derived operation it calls, so it is a Merkle hash, as a Nix derivation's inputs are;
- **the reader**: its id and version, such as `@doeixd/metakit/compile` and its lowering's version;
- **the target and its options**: `js-module`, `sql:postgres` with a table and prefix, `nix`;
- **the profile** it is written in, where it has one;
- **the identity of each foreign lowering** it uses.

This is exactly `Artifact.evidenceKey`'s shape: `{ fingerprint, reader, profile, schemaFingerprint, foreignIdentities, assumptions }`. It is **built** for two readers already. `Prove.machine` keeps a proof under the transition's contract hash, the solver and MetaKit's version. `@doeixd/metakit/sql/stored` keeps a statement's text under the definition's executable hash, the dialect, the options and each lowering's identity (`semantics.md`, "Kept evidence"). MetaKit already caches the Nix way for SQL. The JavaScript lowering and the Vite plugin's `loadables()` do not.

### What follows from it

- **Incremental builds.** `loadables()` writes a module's transitions again whenever the module, or any module it imports, changes (`vite.ts`). Keyed by hash, an edit that leaves a definition's hash unchanged (a rename, a moved file, a comment, a change to a neighbour in the same file) lowers nothing again. A changed derived operation lowers again exactly its callers, since their hashes hold its hash. `Tooling.semanticDiff` already names them as `affected`.
- **Reproducible builds.** The printers are pure and print every value by one function, so one key gives one output, byte for byte. A test can hold it: lower twice from separate builds and compare.
- **A remote cache.** A `KeyValueStore` over HTTP or object storage, shared by CI and every developer, is the store. Nix's own rule for trust applies: a content-addressed output needs no signature, but the mapping from a derivation to its output does (RFC 62, "[content-addressed paths](https://github.com/NixOS/rfcs/blob/master/rfcs/0062-content-addressed-paths.md)": "content-addressed realisations must be signed"). In MetaKit's words, rule 4: a cached lowering fetched from elsewhere is a claim. A receiver either trusts the signer named in its configuration or lowers again and compares.
- **Early cutoff, from hashing the output too.** Nix's content-addressed derivations stop a rebuild when an output comes out the same. MetaKit gets the same by recording the output's hash beside the key. After a compiler upgrade, a definition whose printed module did not change leaves the page's chunks, its size budget and a resumed page's check that "its code is still the code it was rendered with" untouched.

### How it relates to what is planned

- **Item 48's plan as data.** `Plan.of(machine, observed)` is a pure function with a content hash made of its inputs' hashes. It is the derivation graph: each pass a builder, `Plan.emit` the realisation. A Nix target is one more `emit`, and the cache above is what makes `Plan.of` "never planned twice".
- **Item 38(e), evidence by subterm.** A cache keyed per node rather than per definition is the same idea one level down: a proof or a lowering of a shared guard, found wherever the guard is used.
- **`loadables()`** becomes a caller of the cache: it asks for each export's lowering by key, and writes only what missed.

### Real Nix derivations, or a cache of MetaKit's own

Emitting one Nix derivation per definition was weighed against a store of MetaKit's own keyed by hash.

| | One Nix derivation per definition | A MetaKit store keyed by hash |
|---|---|---|
| Needs | Nix on every machine and in CI; on Windows, inside WSL or a container | nothing: an Effect `KeyValueStore` |
| Cost of a hit | a store lookup, after evaluating a `.drv` | one key lookup |
| Cost of a miss | a sandboxed process per definition, milliseconds each | the lowering itself, in the process |
| Remote cache | Nix's binary caches, signed | any key-value store; signing to add |
| Reuses | Nix's tooling | `evidenceKey`, `EvidenceStore` and `sql/stored`, built |
| Granularity | as fine as one wants, at the cost of one derivation each | per definition, and per node with item 38(e) |

**Recommendation: a MetaKit store keyed by hash, made one store for every reader.** A lowering's key is an `evidenceKey`, and what is kept is its output with the output's hash. The JavaScript lowering, `loadables()` and a Nix target join SQL and the prover. Real Nix derivations would add a dependency most of MetaKit's users lack (and Windows developers lack natively) to buy what a key-value store already gives. A team that builds with Nix wraps the whole MetaKit build in one derivation, input-addressed by its source, and gets Nix's caching for it, coarse but free. Emitting derivations per definition is reconsidered only if a user's build is already a Nix graph and wants MetaKit's steps visible in it.

## Limits

- **Recursion and fixpoints.** Nix programs lean on them: `lib.fix`, overlays (`final: prev: …`), and the module system's own `config` that every module reads while defining it. A MetaKit term has no recursion (plan §1), so it cannot express an overlay or a module that reads its own result. That suits configuration, which is data plus rules, and does not suit Nix as a whole. A MetaKit term can be a value inside a fixpoint, which is what the emitted module is.
- **Builders are opaque.** A derivation's builder is a program Nix cannot read, as an `Opaque` term is a function MetaKit cannot read. Both are checked at their typed boundary and trusted inside. A configuration language would model a package as a value of a Schema (`{ name, version, outPath }`), never by its build.
- **Import from derivation.** A Nix value that needs a build to exist before evaluation continues has no counterpart in a MetaKit term, which is evaluated with everything it reads already supplied. Such a value is a slot filled by the host, after Nix has built it.
- **Floats and `1 == 1.0`.** Nix compares an integer equal to a float. A profile with finite numbers would need a lowering that keeps the kinds apart, or MetaKit's number model would decide it first.

## A typed NixOS-module language as a W11 showcase

W11 builds ordinary software with MetaKit's published entries and treats every stumble as a finding. A typed language for NixOS modules is a good ninth build, for four reasons.

- **It is a language.** MetaKit's purpose is small typed languages, and this is one people already want: the NixOS module system is checked when it runs, one option at a time.
- **One definition, several readers, a new target.** The same Schema gives the option declarations, the documentation, a form to edit a host and a SQL table of hosts; the same rule gives a Nix assertion, a disabled control, a database check and a proof.
- **It tests the portable contract on a host that is not JavaScript or SQL**, with a reference evaluator anyone can install, before Reffect.
- **Edits as transitions.** An operator changing a fleet's configuration is a machine whose invariants the prover checks against every edit, which NixOS cannot do.

**What it would cost**, roughly: the Nix reader and prelude for the profile, about a week with the harness (the probe's printer is about 25 lines; the work is the guards, folds and the corpus run); the Schema-to-option-type table and the emitter, a few days; folds, records and keyed lists outside the profile, another week; Schemas generated from NixOS's exported option declarations, so a term reads `config.networking.hostName` by typed reference, a week or more and the largest unknown; and a CI job that runs Nix in a container. About a month in all, most of it in work that improves the core whatever the target.

## What building it should teach the core

The maintainer, verbatim: "For the nix plan. When Building it, it should highlight areas to improve the core design." This section predicts where, from the mapping and the probes, and says how the work keeps that its main yield.

### Where it should stress the core

1. **Text.** MetaKit lets a NUL or a lone surrogate through a path read and refuses them later; Nix cannot hold a NUL at all. *Might need:* one rule for which text a value may hold, stated by the Schema (`Text.schema` as the default), so no target screens at its own boundary. *How to tell:* count the Nix lowering's screens that the Schema could have made.
2. **Numbers.** Safe integers against Nix's 64-bit integers that stop on overflow, and Nix's `1 == 1.0`. *Might need:* the number domain as a property of the profile that every target reads, with a profile for 64-bit integers. *How to tell:* whether a second numeric profile can be added without editing every reader.
3. **Absence.** Four ways to hold nothing against Nix's "set to null" and "not defined". *Might need:* `absenceOf` to say what a write stores per target, not only per Schema. *How to tell:* whether the emitter's absence code is a read of `absenceOf` or a copy of it.
4. **Keyed lists as attrsets.** Order matters to some folds and not others. *Might need:* each fold to declare whether it reads order, a fact on its descriptor (rule 27). *How to tell:* whether the lowering has to list the order-reading folds itself.
5. **Recursion and fixpoints.** *Might need:* nothing; the finding is where users ask for them. *How to tell:* each place the build wanted a recursive term is logged with what it was for, and the plan decides (open question 6).
6. **The reader-with-a-target contract.** SQL, JavaScript and Z3 each built their own lowering skeleton. *Might need:* one public shape for a target (a tree type, a printer, a named refusal, a prelude, a per-operator fact), so a fourth and fifth target are a module each. *How to tell:* how much of the Nix reader is copied from `compileJs.ts` and `sqlLowering.ts`, and whether it needed anything private (rule 23). **Moved into the plan as W6 step 3 (the target contract, written once from the three readers), 2026-12-05.**
7. **The agreement harness across a foreign evaluator.** Today the harnesses call JavaScript and SQL drivers in the process. *Might need:* a harness that batches calls to an outside process and reads back values and refusals as data, shared by Nix and Reffect. *How to tell:* whether the Nix harness and the Reffect harness share it.
8. **Content addressing.** Node hashes against Nix's input hashes, and an output hash for early cutoff. *Might need:* the output hash and the signer in the kept record; one store for proofs, SQL and lowerings. *How to tell:* whether the JavaScript and Nix lowerings can be cached with no new key format. **Moved into the plan as W12 item 54 (the JavaScript lowering and `loadables()`; the signer and a remote store stay here), 2026-12-05.**
9. **Opaque terms at a builder boundary.** *Might need:* an opaque term that declares a typed result and is checked at that boundary, as a derivation's outputs are. *How to tell:* whether a package value can be modelled without `Opaque`.
10. **The prover on configuration invariants.** Already found: a patch into a keyed list is undecided, so the wrong edit and the right one look alike. *Might need:* the prover to read a patched row against the row's own rule. *How to tell:* `Expose` refuted with a replayed witness and `ExposeSecurely` proved. **Moved into the plan as W12 item 30's sharpened done-when, 2026-12-05** (probed again: undecided with a declared length bound too).
11. **Typed references in a module system** (rule 22). NixOS names options by path strings. *Might need:* Schemas generated from a foreign declaration, so a term reads another module's option by typed reference and a printed option path never comes from an author's string. *How to tell:* the emitter takes no string naming a field.

### The process

- **A friction is a finding, not a workaround.** Each place the build guessed, copied, cast, read MetaKit's source or wrote Nix to cover for the core is logged against the core in the ledger's style: what was tried, the input that shows it, the part of the core, and the fix or the reason not to. It is not patched around in the Nix code.
- **The build's done-when includes that list, reviewed.** Each finding is fixed in MetaKit, with its test first (§0 of the plan), or recorded as a deliberate limit with its reason (a row of §9.3). A Nix target that works while its findings are open is not done.

## Prior art

| Project | What it is | What MetaKit would add |
|---|---|---|
| [Nickel](https://nickel-lang.org/) | A configuration language with opt-in static types, contracts and merging | One rule read by SQL, a UI and a prover, not only checked |
| [Organist](https://github.com/nickel-lang/organist) | Nickel driving a project's tooling, with Nix underneath | A target among several, not a front end to Nix |
| [CUE](https://cuelang.org/docs/concept/the-logic-of-cue/) | Types and values in one lattice; constraints unify | A prover over edits; transitions; exact SQL lowering |
| [Dhall, `dhall-to-nix`](https://github.com/dhall-lang/dhall-haskell/tree/main/dhall-nix) | A total typed language, compiled to Nix | Refinements a prover checks; one definition, many targets |
| [KCL](https://www.kcl-lang.io/docs/user_docs/getting-started/intro) | Schemas and rules for cloud configuration, emitting YAML | The same rules reaching a database and a page |
| NixOS option types | Run-time checks per option, and hand-written assertions | Rules proved for every edit, and readable as data |

The closest is `dhall-to-nix`: a total, typed language printed as Nix. Its own README calls it "a proof-of-concept illustration" and names what Dhall cannot express of Nix's idioms: "general recursion, weakly-typed conversions such as `builtins.listToAttrs`, and row polymorphism". MetaKit meets the first limit in the same place (Limits, above). What MetaKit adds over every row is not typing, which all of them have, but **readers**: the rule that becomes a Nix assertion is the same value a prover checks against every edit, a database enforces as a `CHECK`, and a form shows as a disabled control. None of these projects has more than one consumer of a rule.

## Open questions, each with a recommendation

1. **Profile or authored term as the Nix reader's input?** *Recommend:* both, as `Compile` takes the term and Reffect the bundle; the profile first, since its corpus is the harness.
2. **A wider profile for foreign hosts** (folds, records, keyed lists)? *Recommend:* a second profile, decided with Reffect's needs, not for Nix alone.
3. **Refusals: values or `throw`?** *Recommend:* values in the prelude, one `throw` at the edge; probed, and the only way to keep the reason.
4. **Model NixOS's merging in MetaKit?** *Recommend:* no; own the options and carry rules into Nix as lowered terms. Revisit if a user needs to prove a property of merged modules.
5. **Real derivations or a MetaKit store?** *Recommend:* a MetaKit store keyed by `evidenceKey`, one for every reader (above).
6. **Admit recursion for configuration?** *Recommend:* no; log each place the build wanted it, and decide from that list.
7. **Who owns the Nix target?** *Recommend:* MetaKit's reader entry, like `/sql`, since its correctness is the reference's agreement; the module emitter is an example under `examples/metakit/`, since a NixOS vocabulary is not MetaKit's.
8. **Is Nix in CI acceptable?** *Recommend:* yes, in a container, as one job; the harness is skipped by name and counted where Nix is absent.

## What would make it worth un-shelving

Any one of these:

- A user, or the maintainer, wants to define NixOS hosts with MetaKit's checks.
- Reffect's host (W6 step 2) is built, and a second foreign host would test the portable contract cheaply.
- W11 needs a build that exercises the portable contract and a target outside JavaScript and SQL.
- The JavaScript lowering's build time becomes a cost: then the store of direction 2 is worth doing for its own sake, Nix target or not. It is the one part of this note that could be scheduled without the rest.

## What was read, run and not

- **Read:** `docs/direction.md`; the plan's §1, §4, §7 and its W6, W11 and W12 index; W12 items 13, 38, 41 and 48; the MetaKit UI design's sections 2, 5 and 6; `semantics.md` §1, §4, §5 and §7; `bundles.md`; the heads of the SQL, JavaScript and Z3 lowerings, `ops/str.ts`, `ops/divRem.ts` and `vite.ts`. The Nix manual's pages on types, operators, derivations, outputs, advanced attributes and experimental features (2.34.9); RFC 62; nixpkgs' `lib/types.nix` and assertions section; the prior-art pages linked above.
- **Run** (scratch in `packages/metakit/.rnix/`, untracked): `term.ts` and `config.ts` type-check with `tsc -p .rnix/tsconfig.json`. The emitted Nix was evaluated with Nix 2.36.0 in the `nixos/nix` container, since Nix is not installed on this machine: 126 of 126 calls agreed, and a wrong `str.len` made three disagree. The emitted module was evaluated with `lib.evalModules` from nixpkgs 24.11. `Prove.machine` ran over the three edits.
- **Not run:** the profile's corpus through Nix; any fold, record or keyed-list lowering; calendar arithmetic; a NixOS system build; a cost measurement of real derivations against a key lookup. The cost estimates are judgement, not measurement.
