/**
 * Every version in `src` that keys a stored answer, with the code whose
 * answers it keys (decision row 295 E, #858). `version-keys.test.ts` holds
 * each row to its code and the table to `src`: a version written in `src`
 * that no row names, or a row naming one that is gone, fails.
 *
 * A version moves when a stored text would be read as something else, when what
 * is written now is a text an older reader refuses, or when a hash that was
 * right changes. It does not move where the version that moved is written in the
 * text or is under a digest in it. A hash that two different things shared may be
 * corrected in place, with a record that names them: the old record of one of them
 * then no longer matches, which is refused and never misread (#949).
 *
 * Adding a record: when the code a row stands for changed, either bump the
 * version in `src` and append a record with the new version and the hash the
 * failing test prints, or append a record with the same version, the new hash
 * and an `unchanged` reason. Never edit a record in place.
 *
 * A hash domain's rows hold the modules that build its payload, not
 * `hash.ts`: the canonical form is held by the golden vectors
 * (`c7-golden.test.ts`), whose pinned digests move with any change to it.
 */
import type { VersionKey } from './support/versionKeys.js'

export const versionKeys: ReadonlyArray<VersionKey> = [
  {
    id: 'evaluation',
    keys: 'every kept proof (`proofKey`), a target identity (`Target.identity`) and the prepare reader`s evidence: what `evalNode` and partial evaluation answer',
    // Folds dispatch through the node. Their implementations need not be imports of eval.
    roots: ['ops/eval.ts', 'ops/residualize.ts', 'ops/folds.ts', 'machineEachFold.ts'],
    sites: ['evaluationVersion.ts#EVALUATION_VERSION'],
    history: [
      { version: '2', hash: '7709a15852e8e70c749849a8b01d96ce10abb5c19c64e2a6893b6c7d2d6f196a' },
      { version: '3', hash: '05e2eeff3ac66fc3dc04045c02488272ed5b5f2bc42f13138e171920b3a049a7' },
      {
        version: '3',
        hash: 'f467be4f66a38016961846a254f3e807f51a4124283c15edac89a462e39ecb45',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: '3',
        hash: '09aaf9c46cff5b4888efc1ba8025e31f28800930843b3de5334db9beb99591aa',
        unchanged:
          'residualize and the judge ask one rule for the list operand they keep whole (`keepsGivenOperand`, `ops/eval.ts`, #897); it answers as both copies did on every call (the judge`s "a part is open" was residualize`s caller`s "not every argument known"), so no residual, verdict or pass output changes',
      },
      {
        version: '3',
        hash: '0b177f20e4112506f7810d5884bc2688175636eed5fcb92f3923f40365f2cfcb',
        unchanged:
          '#903: the journal, history escape and the equality kernel read a plain Option through plainOption; escape and the kernel required its exact keys already, and the journal no longer reads a record with an extra key as a Some, which no journal or history this build wrote holds, so no stored answer changes',
      },
      { version: '4', hash: '0865797c956f8080d5cc6968302c9048ba7d43b608b6060ef6a0d6e401c1cb27' },
      {
        version: '4',
        hash: 'e1f1695607764070d988e007881c76f530dbce8551458158b813f08395151af3',
        unchanged:
          'the builders of #892 read absentWriteOf through absenceOf (its absentWrite), the same answer; nodeText takes back its own copy of the plain Option rule, the same rule as plainOption: no answer changes',
      },
      {
        version: '4',
        hash: '0de29233502ff0ca5f24f44a05cb320bf94bdb8bac2864e3fea7c5ef8a114a7e',
        unchanged:
          '#896: the builders that made a path node by hand now give it the read forms Path.make or Path.compose would (readForms, joinedReadForms, Node.formsInserted); a node that gains forms carries them in its key and hash, so a definition whose reads change is keyed anew and no answer stored under an unchanged key changes',
      },
      {
        version: '4',
        hash: '7d1197d3ed31cdcf0dcc9bfe82fb1edd1a975221e34edd74248edde7b6831ded',
        unchanged:
          '#903: the plain Option rule has one home, the leaf `plainOption.ts`, read by the equality kernel, the lowered pages and the observed-write readers; the kernel and the lowered pages read it as they did, and an observed write is revived by it, so a record with a symbol key beside the form is no longer an Option, which JSON never writes: no stored answer changes',
      },
      { version: '5', hash: '6e7731dacfb3c58dcd27658dac9712fc388bb74a4382a11b0f0ac121d2928f8e' },
      {
        version: '5',
        hash: '28f9489686287b505a66d9a866f08c537af24c98423d498bdc755ec1bf668b8c',
        unchanged:
          '#915 at `Path.set`: `Path.set` runs the writer`s plan (`writePlanOf`), and its light interpreter (`holdOptionAst`) and the resolver the keyed and set annotations carried for it (`findHoldPlanOf`, `holdPlanOf`, `SetListInfo.holdsOf`) are deleted; no evaluation, step, check or lowering runs `Path.set` on a Schema path (its callers in `src`, `prove/witness.ts` and `transitionObserve.ts`, write raw paths, which take no plan) or read that resolver, and no plan changes: no stored answer changes',
      },
      { version: '6', hash: '763fb04cfcb470b66f716e3a4ac7a7569efd984c31de38e63c1d608cedad13a1' },
      {
        version: '6',
        hash: 'ec37d01f8e3dadbb802e3393f82d283335a9ca709381398e5e035c2407a09821',
        unchanged:
          '`takesExactly` moved from `variantWrite.ts` to `writeHoldsOf.ts`, beside the new `storesExactly`; only the checker and the prover (`abstract/`, `prove/`) call either, so no evaluation answers differently: no stored answer changes',
      },
      {
        version: '6',
        hash: '067cd17210864212581e5573f464601f93f50ff892136866630028d7a2c121c2',
        unchanged:
          'the writer`s plan leaves out an own symbol key its place does not declare, as it left out a name (rows `Relation.withRows` attaches); a value holding one is outside `covers`, which every kept answer is about, and no step from a start in it writes one (a literal refuses such a value, and an input holding one is outside its domain); a printed plan names the same keys (`namesOf`): no stored answer changes',
      },
      { version: '7', hash: '10790830778a0bed14cf10927797cb4d8d9641612ec8332b886466ddcbb68460' },
      {
        version: '7',
        hash: '1708e406f709fba5bdb3b1bd4c58e07000c70e86b0c35eebbcc70b63b11872d3',
        unchanged:
          "`CheckingStages` moved from `transitionStep.ts` to `writeStepOrder.ts` (the same four stages), and a node`s key tests the one `Absent` (`absent.ts`) where it spelled `Symbol.for('metakit/Absent')`, the same symbol (#889, #887): no stored answer changes",
      },
      {
        version: '7',
        hash: '40d0330a61e89b5facea03f396de2e1cb98e1184151939533b33ab89b7189492',
        unchanged:
          'a `Refusal`s reason is typed by the one list `RefusalReasons` (`refusalReasons.ts`), the same nine reasons it spelled as a union (#898): a type, no answer changes',
      },
      {
        version: '7',
        hash: '138330da5fe0390b47c73fb327dac8ccd7463f61a590221fe576556c466b82e2',
        unchanged:
          '`makeSetHold` moved from `writeHolds.ts` to `setHeld.ts` and rides on `SetListInfo.hold` so non-Set pages drop `storedSame.ts` (Rule 27): the same hold function runs on every declared set, so no stored answer changes',
      },
      {
        version: '7',
        hash: '84cea11004f885f4520685b63ad8eb2c2b4e676e91db88890e1839a3e9e87928',
        unchanged:
          '`RawAstKey` and `rawAstOf` moved from `path.ts` to `pathRoot.ts` so `machineEach.ts` can read the unstripped keyed AST (#921): pure module move, no stored answer changes',
      },
      {
        version: '7',
        hash: '26bc71f4253e542d06af40d0116b09a70b0f76ee200c80e5031378eb065eb33b',
        unchanged:
          'can.ts review fixes (H1-H2, M1-M4): `lookupPartial` propagates `readOnce`/`heldAt` refusals on unreadable/undeclared inputs outside `covers` instead of treating them as unknown, `copyWalk` validates own-data option/table entries and scopes read-once walks, and `evalNode` exports `unreadable`; on `covers`-admitted environments and well-formed reader options, no stored answer changes',
      },
      {
        version: '7',
        hash: 'b6e53ca6c5d910017a0d2ab41caa92d9c73f91f17fe5b5ce4af2d5c280b964f4',
        unchanged:
          'can.ts confirm fixes: reader-option snapshotting moved from `copyWalk.ts` into `readerOptions.ts` (zero casts over live caller objects), `Copying` traversal threaded explicitly instead of ambient `activeRead`, and `Opaque`/hostile-proxy guards hardened; on `covers`-admitted environments and well-formed options, no stored answer changes',
      },
      {
        version: '8',
        hash: '773bbf9f8e9b9b4f6521f559b93cc0a22297e1a59d76f25928df398c99d75b3d',
      },
      {
        version: '8',
        hash: '8236f83c76d085ce27140e966231025acd3291b4837730943250037d07e13f0b',
        unchanged:
          'replace runtime `effect` HashSet/DateTime/Duration/BigDecimal imports in `logicalDomain.ts` with zero-import Effect 4.2 TypeId descriptor checks to eliminate the ~35 KB HashMap bundle leak; logical-domain admission and normalization answers are identical',
      },
      {
        version: '8',
        hash: '136a43b94717f0174395a6ed1c5de0b3f11cf2ddb29ef085cc5164eec4f24c9c',
        unchanged:
          'an Opaque`s function reads the environment through one view of the reader`s traversal (`callerView.ts`) and `judge` and `residualize` take its answer into the logical domain as evaluation did; a term holding an Opaque has no hash, so nothing stored is about one. A foreign result is inspected inside its call`s boundary, and a callback`s answer is rebuilt whole: no policy MetaKit makes answers with the variant that was cut down, and on `covers`-admitted environments and well-formed options every answer is what it was',
      },
      {
        version: '8',
        hash: 'd8fd1cf87fb16993f820ad16f8977ede920326a24f7d2162643ba22937cc16c9',
        unchanged:
          'whether a check is only a length is asked through `isLengthCheck` (`passes/shapeSchema.ts`), the expression `ops/textChecks.ts` held itself, moved: every check answers as it did',
      },
      {
        version: '9',
        hash: '6e38e9b2c693234b0a986571dc3d69852a3d1f4390fdd3923282b6f5d5d6d6c4',
      },
      {
        version: '10',
        hash: '250edc9df0acb88bb18e530e777e53907f5bc69fe0d0edbc3a25142ec493efb0',
      },
      {
        version: '10',
        hash: 'c5a39e7ee8c6b22b33ff3745583bc203d66e2bbc0435d0ddddb851db919ad09a',
        unchanged:
          'a lazy copying holds the function that reads each part once (`Reads.once`), so a page whose copies are not lazy keeps no lazy reader: `fieldOnce` runs on every read it ran on, so no stored answer changes',
      },
      {
        version: '11',
        hash: '6622c4b5e2e9dedbd0fed99782dc1973391eb867b44254591dfdf3c87d041e9e',
      },
      {
        version: '11',
        hash: '1ae0c65f9ad2fd73730e573e3e5fa64d736779f0135b7a8b696f254a9d2e0bbe',
        unchanged:
          'the literal check, the rule of well-formed text, the fold refusal and the node key are written shorter, with the same answers and words, and the built-ins `nodeOps.ts` captures are the answers of pure calls: no stored answer changes',
      },
      {
        version: '12',
        hash: 'b08127665601eb940064b6946047470a50ecd412eb79a20a2e235ceab0f33101',
      },
      {
        version: '12',
        hash: 'd05b1bd137c27d5e94b06f2af8d4ceedbc3573449eb0605d68b47197d48d119a',
        unchanged:
          '`logicalDomain.ts` says each rule once: 150,000 random values read by it and by the version it replaces agree, value, identity and refusal words, so no stored answer changes',
      },
      {
        version: '12',
        hash: '958c1d7c4600297bdf959b5aaab7bb96c27f7af54626cfa7ac6e2f941e252e6c',
        unchanged:
          'only how a built-in is captured at load changed: it is read then, in a call a bundler may drop',
      },
      {
        version: '13',
        hash: '7c74acf523f1f1ec78e9066697da1fb5536f51fa37fbe54ca9380bb544db7989',
      },
      {
        version: '13',
        hash: 'eca95cf9e95cd7e9680ce9ce2d108f949aabb7f24af73011f5d035d752f1e299',
        unchanged:
          'the foreign operations a term runs are found by one walk in `nodeReads.ts`: what a term evaluates or reduces to is the same, and only an Unknown, which no kept answer holds, names an operation it did not',
      },
      {
        version: '13',
        hash: 'd659edc713bf36b4310db804731067b44597e6a42859705938a3deff99620cc1',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '13',
        hash: '36ce1534202532e7e8a6e64a320957ac30b94e07dfa98cadd751b918fe647def',
        unchanged:
          'The mark that leaves a key out is a local symbol: no stored form can hold it, and every step answers as before.',
      },
      {
        version: '13',
        hash: '608f8b69fee5c4bdec41d50cdfbfc4b72c7e79ed08737773ed94d9bffd165cd7',
        unchanged:
          'a value is a keyed list only where this copy of the package made it (`loweredTable.ts`): a list made here is read, stored, hashed and answered as it was, and a value that only carries the mark is refused, where it was read by what it said of itself',
      },
      {
        version: '14',
        hash: '150ab1c67885f2d51e2fa1047137cb217f47c1276ade5f45ee579bfd5bfe6132',
      },
      {
        version: '14',
        hash: '9f6612f0e559dc52e8e8cb3f88689311bd22540dd631140205d18f7b210162bc',
        unchanged:
          'A transition no longer carries a second, keyed-only copy of its hold plan, which nothing read; what a write stores is as it was.',
      },
      {
        version: '14',
        hash: '66955d8a0d4d27c8f28e4749c1ec02bbba76be0f3d0b45e73815f33c76f8b997',
        unchanged:
          'a function a caller wrote is handed copies of what it could change (`handedOver.ts`): one that changes nothing it is given answers as it did, and one that changes its argument is one no identity names, since its answers then hung on the calls before',
      },
      {
        version: '14',
        hash: '373d59f8606bd71d9b5ce000353b4cc7a5b6fd2a505abeaf98f11d8a8cc1616d',
        unchanged:
          'Whether a value is an Option has a function of its own; what evaluation reads of one is as it was.',
      },
      {
        version: '14',
        hash: 'b9b67b43a01060a3df0f468e467904dfad3360fe30fdd513eafe7f31aac0c9ed',
        unchanged:
          '`heldOption` stands in a module of its own, and is no export of `./build`: the function is as it was.',
      },
      {
        version: '14',
        hash: '4ae5b96baa4467318d6dcbad52bc2dcb72a186a340e3ba2fe10ca83c8cd83621',
        unchanged:
          'the record of what was made gives a type to what it finds; it answers as before',
      },
      {
        version: '14',
        hash: 'deb0ed1ed72cd4cea353e58dac26ae374c8bcfa0ae8b83cf7ba8d19e0335977c',
        unchanged:
          'a throw while a state is read is refused, and a carried place is found by one walk; both only where no Schema binds the root, which no stored or printed step has',
      },
      { version: '15', hash: 'e52a3cf88e8f443e220eb763ba733a0b920d4a12e9c4a21dc63e756b2aa4c410' },
      {
        version: '15',
        hash: '6d17b5a93bcbc1ec65dc8e4fbfacba4ba6fb628870c33f672f9a931405a15158',
        unchanged:
          '`./build` exports three functions more, and `effectValue.ts` says what a `Cause` is: nothing this version stands for reads either',
      },
      {
        version: '15',
        hash: 'fd01b22821577e064035d6e6b7fb8b5b6c406b60a08a925e12958abfafd983a1',
        unchanged:
          '`Keyed.fromTable` throws for a table a page keyed by a selector, and a reader of such a table says so (`bySelector`); the text of a selector is the same, with a narrower type: no other list or table is built, read, stored or answered otherwise',
      },
      {
        version: '15',
        hash: 'b303fb488c4f0fab46273f873ead8870ea080efbcfb50f64f1f8e443b19ae6e9',
        unchanged:
          '`formsInserted`, which said storage for whatever it put before a path, is gone: `formsJoined` and `Node.prefix` require the outer forms, and `Node.inSlice` names a slice of the environment. A path over a suspended Schema, and a field `Rec.with`, `Rec.pick` or `Migration.carry` reads of one, says the form its Schema gives. No value a term gives changed; such a term, and a lifted one, now carries other forms, so its hash is another and an old key matches nothing',
      },
      { version: '16', hash: '2c320cf11e4688ba32af72fc26adb8cd7e8e95dbabf13340e0149c080451df23' },
      { version: '17', hash: 'ec2d4016b287711b46fb0cb6b417e4398ed436b841d5cf28719071509bf63ada' },
      {
        version: '17',
        hash: '412cd0348bb59c18c44da615d7bed88bf5adbdbd1aad74edb18c1983cfd3bdd0',
        unchanged:
          'A path to a field that the variants of a union declare differently carries their union as its Schema and the forms that gives, where it carried none and read as storage. A value the Schema admits reads the same; the term has another hash, so an old key matches nothing. `wayMayMiss` is asked by makers and decoders, not by evaluation. A match by tags over a union that may be absent writes its tag with the literals alone, and `Rec.pick`, `Rec.omit` and `Rec.with` of a record that a step or a fold reads beneath a place that may hold none ask whether it is there, and of one in a case on its variant ask no longer: each such term has another hash, so an old key matches nothing. No other term changed',
      },
      {
        version: '17',
        hash: '13f1b1ca19213cba1298a9aaa0f06e9ae3b743d3e3f893711cd09b5076f4a3b8',
        unchanged:
          'a node, an operator and a fold are recorded where they are made and frozen, and only a term of such parts has a key: each kept answer is of one, and is worked out as before',
      },
      {
        version: '17',
        hash: '5748192f4697d0f712b4134f93c8a7637343fda4dec37433081db5b0b9ebbf5d',
        unchanged:
          'a table of implementations and a rewrite policy are read only where MetaKit made them, and refused otherwise; a made one answers as before',
      },
      {
        version: '17',
        hash: 'ab1805a6c98490f3dc46dcb530f2c7ee3df02250f5fb85c56d84a5e4db756e5a',
        unchanged:
          'the annotation key of a rule is defined in `pathSchemaLists.ts` and read from there; its text is the same',
      },
      {
        version: '17',
        hash: '8c09f6b691c801795a07769a3555b975d2f4f8d4d9713c1446ae6f922075d68a',
        unchanged:
          'that this copy made a part is kept in a private field of the part and no longer in a map beside it, and a list of one member or a rewrite with nothing to change is no longer built twice: each answer is the same',
      },
      {
        version: '17',
        hash: '546e1b742d3e40a201030c6b6f504f72d26e622bb04ff1c41f321a77bc84108a',
        unchanged:
          'no answer changes: a list the platform module makes has a type of its own, and a step that threw on a set whose member is stored in another form now stores it, which no kept answer was made from',
      },
      {
        version: '18',
        hash: '82a41df0b40b5b0fb096d2f27a5daf84bbdad7e30784164e35fa67690cddb307',
      },
      {
        version: '18',
        hash: '8882dc11cff50975e490d0f1bdf85660181b5a7c3e5fa11213acf64831192217',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      {
        version: '18',
        hash: 'a75e0410d43d2b1037b82493ddc71c64032b9b9d6115cfb1d65088f84b80670f',
        unchanged:
          'the keys a hold plan declares are a sealed list and what a fold carries is frozen; `evalNode` and partial evaluation ask neither for another answer',
      },
      { version: '19', hash: '59ae468a219bc9182dddc172387c30ba7e92888ed9a0a3393f062053029d4979' },
      {
        version: '19',
        hash: '7d3dd322973bfcf613516ec1da3b91962811c0b08b0ac83f488f66c13f58fec4',
        unchanged:
          'concrete write checks now distinguish a literal star from its siblings. Opaque bodies have no stored lowering or proof, and the literal prefix tests for narrowing and change plans retain their answers.',
      },
      { version: '20', hash: '4c8d37326a5035e62c0dbf71efa60022ad3f12738cc8c3c60973661133282759' },
      {
        version: '20',
        hash: 'a89ba776f5d7a32f2aa03f1aa40d2365c43f5bfe134b03f5822fc9d2786c22f0',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '20',
        hash: '599f3833f0c6f3b417f0247d4e10a258ea9501dc96f965f2cd2ff9318bff4616',
        unchanged:
          'A private null-prototype dictionary indexes the same slot records by symbol. Their identity, lifetime and relation membership are unchanged.',
      },
      {
        version: '20',
        hash: 'e85be18cc080865d3ca67d9bc1afd52caa5f572bbb5d33a811fb907978fb36fc',
        unchanged:
          'Path traits share the root key cache and path arm. The hold plan reads Option targets from the same non-null union members. No key, stored form or wire format changes.',
      },
      {
        version: '20',
        hash: 'f197ba796a79da2ac800b9bf400081292a50e1914d41b6cd5f4f9ea6a402772c',
        unchanged:
          'Opaque results carry the existing caller view. Held evaluation and caller evaluation still normalize terms in their own environments, and only a whole write takes stored state.',
      },
      {
        version: '20',
        hash: '6d818749781e492569a490a26fc40bc853abd0fb40c4f3b475f754d467ee03c9',
        unchanged:
          'The exported result constants name their branches of OpaqueGives so declaration emit can name the private brand. No runtime expression changes.',
      },
      {
        version: '20',
        hash: 'eb56b648abcf5d14049cee71c32171c81542132abb4df5f0c6c8c9c1472e53bd',
        unchanged:
          'Numeric constructors take each scale, rounding mode and zero policy from one own data descriptor. They build the same calls for valid inputs. No evaluation rule changes.',
      },
      {
        version: '20',
        hash: 'ca33b118625fc5b5b035296f08ba3fa3b323a782da938cd5a73e260aed1a1a2a',
        unchanged:
          'Opaque result descriptors now live beside their sole constructor in Node. The private stamp, view function and stored result have the same meaning.',
      },
      {
        version: '20',
        hash: '642341b47302a4ebc27fecc1fe10a19138f6d682375566eb1faf81e9b197e3c3',
        unchanged:
          'Only the typed option keys and overload changed in the evaluation graph. The decoder takes receiver choices earlier, outside evaluation.',
      },
      {
        version: '20',
        hash: '1404a13d2f651f6d4cc55ecdd709a7823b534c78fa44e8b75da7aa8ea6d58efc',
        unchanged:
          'The new list and term readers in optionReads serve the abstract checker and artifact decoder. Evaluation of made terms stays the same.',
      },
      {
        version: '20',
        hash: '41bca8c781ff95e70a9ecf4fe79ffa7828e3be28f0e1041d6b3f10a5ddf5061b',
        unchanged:
          'The dense positions reader infers its element type for typed inputs. Its checks and the values read by evaluation are unchanged.',
      },
      { version: '21', hash: '0aa3d4e9ae9d37105230652b99132bc21e81bbef4cac22c87e3058d5f34a1aab' },
      {
        version: '21',
        hash: '01e3ef00b7266223f8fa205852e6577e3968e88a08d8cd08c50656b407b481b9',
        unchanged:
          'Scalar comparison moved intact into portable.ts so an aggregate can compare a key without the row index. Key admission and refusals are unchanged.',
      },
      {
        version: '21',
        hash: 'bb813b75936c19d6f1912d9e6aa4a2dec8358e71a6815d3e54069cd86128ae07',
        unchanged:
          'The same finite key reader moved into logicalDomain.ts. Aggregates still count the same scalar classes and reject the same inputs.',
      },
      {
        version: '21',
        hash: '2155d8b637dbb7f13a4557fc551167112c5af8cbfea1058d219727b428e265b1',
        unchanged:
          'The option key types now name journal revisions and foreign identities. Evaluator inputs and reads are unchanged.',
      },
      {
        version: '21',
        hash: 'b1828cf735fc5441f386b9132bd84b1877722f0a2818e10b0d420a2f661475e6',
        unchanged:
          'The registered reader identifies held lists directly. Only the same Keyed instances have that reader and their whole mark is unchanged.',
      },
      {
        version: '21',
        hash: 'b61acc8020f7b583e0b8fb3846aff1a0d0ce955e182bbcbcce5cbde6bddfeef3',
        unchanged:
          'Only the journal option name inFlight was added to the option key types. No evaluator path changed.',
      },
      { version: '22', hash: '77117bb9331785c6d9805afd546eac6899be8f87e69bf50885d0e55f6514af89' },
      {
        version: '22',
        hash: '2527f4a139102b5c30e8649a6f8220ea4b6cb1f0c27d737046e4a73a98d03218',
        unchanged:
          'Evaluation version 22 already distinguishes selectors by shape. Sharing the field reader preserves readHeld on term fields. Only mutable JavaScript callers can change a selector after capture.',
      },
      { version: '23', hash: 'ef61d50ba752a617a319d086e75007ecec213f6c04fc60652400d1a9c7a35cff' },
      { version: '24', hash: '01e5c267fad5332ff796faac6a37a3c2c7d1e17555a7c010f57e6a0b76305cbe' },
      { version: '25', hash: '0b38b790e334b5ca207e60fb82ad61b28e2d98347a5f905014c72dfcb1c38b79' },
      {
        version: '25',
        hash: 'd63172a421e2e13ac69e4aafe8ec166aa4f95f128e6849edd9ce95f652ef9e28',
        unchanged:
          'The source reader recognizes the same branded refusal for each kind of table. Its reason, operation and detail are unchanged.',
      },
      { version: '26', hash: '0b0189f3ba8c6c0bbbb8d1da9ad5313a925a9dd28805525762b32ec828f617b5' },
      { version: '27', hash: 'dd7f992a7890a94102ddb86d16ae799b418b3f7d2d24333463219b7045ffcde3' },
      {
        version: '27',
        hash: 'c989e73238d5be517d7b289bc3a3d9e7eb03890fa2d7a97c1b1920498f21cde4',
        unchanged:
          'The new field index predicate is used by page holds only. Evaluation still reads the same ordered rows.',
      },
      { version: '28', hash: '0d9a1eb1c06f0429bbf766655ba42e0dc46aec95ae6b83d11a1f2346114e2a60' },
      { version: '29', hash: '0ec7b6127d26274d3b572f80abd0767e117b1a7471622189936d35aabb1d4ecf' },
      { version: '30', hash: '12a0349afe6460fc292815b0616b8531e72738d21b968f02b420175885e8c819' },
      {
        version: '30',
        hash: 'f50fa3b80a354bb58293852b2064b05a05e4bffa2d58d08a3fc07f7a4db0faf1',
        unchanged:
          'The same outer list and inner tuples are admitted. Evaluation still rejects partial and foreign lists before reading fields.',
      },
      {
        version: '30',
        hash: '45e872a5ca7050e222e94831e61bcd7e4ec5bc1337ec25f1084ad59f79b95b59',
        unchanged:
          'Both literal constructors hold the same frozen data. Expressions still reject instances and nodes still refuse partial lists before evaluation.',
      },
      {
        version: '30',
        hash: 'ba75956836c95a8ea215664daed03a1a3a22866f338a698731b12f79aedc934a',
        unchanged:
          'Expression literals still copy caller data once. Array indices are already canonical decimal strings, and number interpolation names both signs of zero as 0.',
      },
      {
        version: '30',
        hash: 'f3dfe2d80f9fc3f0cf55af649fcc1923515663103ca7e150c54036f9ff34344c',
        unchanged:
          'Evaluation already kept the source when unchanged, returned filtered rows for explicit entries and rebuilt derived keys. The page now shares that last choice.',
      },
      {
        version: '30',
        hash: 'bcdc2ff646862afdf20cea5ff0e9f2c71262e0bba3929de7fdf223538530f0b2',
        unchanged:
          'Only the TypeScript field parameter of indexedByField changed in the evaluator. Its runtime comparison and the list readers are unchanged.',
      },
      {
        version: '30',
        hash: 'eb4ebae66bdae36ba11726e01f63bae4a850fe054deb670deb1c2ccd53849ef6',
        unchanged:
          'Known-row folds now look up a pinned key before materializing the list. Missing and negated pins still stay open, and scans still use the same known rows.',
      },
      { version: '31', hash: 'f820c0225008d7d24db61e44861a3621ae7c0100f2b3d97abddad953a959b2c4' },
      {
        version: '31',
        hash: 'eb02b8d0f080f335ddfe0a9bdf5eb8316055b41552ab474cf95c1ef5bb05d3cd',
        unchanged:
          'Set canonicalization compacts the same sorted copy in place. It still compares every adjacent pair, reports symbol conflicts and keeps the first representative.',
      },
      { version: '32', hash: '903016aa6237c359bc0a2147189f531c114490d09f8bbbd858d25db1d7de38d3' },
      {
        version: '32',
        hash: 'bdce928583e6d030bf9824d568237830666a6c0504572aae3f693055c1d1ad01',
        unchanged:
          'Expr.lit uses the literal arm of the same node key. Primitive keys retain their exact spelling, and general wrappers still require a node this copy made.',
      },
      {
        version: '32',
        hash: '17a36820eff53d3889ed9e997341ce83e18d622fb125b684c8b1359f680d3b99',
        unchanged:
          'The key of every admitted literal is unchanged. An unsupported symbol still has no key, with the original diagnostic restored.',
      },
      { version: '33', hash: '56b82571f460e38a5ea3ba118f09724adeb37cd7d545c28e63fb3fc20a23c730' },
      { version: '34', hash: '20cec6a70702e10266404bc2afbdca51ebb826b2086a4ccd3cc608b411f7739b' },
      {
        version: '34',
        hash: 'fd39401fe9bfd2febccdaa28eaef5e07480cfe3f713aa2bd38b5b5d72c3ee296',
        unchanged:
          'The same exact-owner and strict-ancestor test runs on the child at lift time. Adding the same nonempty prefix preserves both relations. The step applies the resulting hold without inspecting owners.',
      },
      { version: '35', hash: '529d7f6a44312660c656a30a69e8f2f204ade0cd5dbff4c5b34434570b2eb2e2' },
      { version: '36', hash: 'eecc7bfabb3c1c8649e6f7bd83f7742fc58b8c2171991ac1bc96f5c649144f0c' },
      { version: '37', hash: '8b7ddbc42b9203d5dc2e511a6e72b51d9eb7a46c4103f07fcc32fba807e32520' },
      { version: '38', hash: 'be84e905ca839a6e56820e31ab5179a7bd6b7e626082bc2c94eeb7c1df10964c' },
      { version: '39', hash: 'caafeeff43f753e0572ed3d09800b51162076c494517304dec62ca5422d3166d' },
      { version: '40', hash: 'a4825a2bdd11bdd5eb470181e70dd07f94b07efdc49c0b9278f060a41cd45043' },
      { version: '41', hash: '7a6ddb505244742f5ae34828be8aaae9ce3ec49b02f3f510ece704f3eef5bdca' },
      { version: '42', hash: '7f5ac26f815709880698aa00271c374bd5a24802e6e9a57cda9be8a7b5af14d4' },
      { version: '43', hash: 'beeb0415c6a013805a572cc194ccd613afff6fb1d9693b55701c3a6a2afbb174' },
      { version: '44', hash: '7a8f4b6f9bbfe8756750534e95d0369a7b5d7923b775cdb8e93c03d90b134f02' },
      { version: '45', hash: '26588cabaaff25f7a7bf3aadd3873f34dfab5c209190cf1f84774421dbdafbbb' },
      { version: '46', hash: 'baff685187a229c6fb3f6c63f51ac36e9de13655ba8268a2fce61c20f05e8970' },
      { version: '47', hash: 'd35806f50c866fc9359c845315e6595ad33a31383099141a0d40ab77dd976deb' },
      { version: '48', hash: '1fc6da2e4f855e2fb1daee56fd00af20fc9e938a1edb59080dc17623aedfd8d7' },
      { version: '49', hash: '5c0b01b39710533e705acc29376b95b8e328b1bf3b52980ceeacd04ebd46b24b' },
      { version: '50', hash: '028f07c823df371ea923c86dc2d66bfb13f7707e59bec2043d1b36962b7da91c' },
      { version: '51', hash: 'f33af42803286d92460be666380872833651552009bfc28c13c69ae0d5039234' },
      {
        version: '51',
        hash: '13fa0e32068b6bc0fbbcd0fa5a801389da0a155fc15dd3e58312dde8f5fea197',
        unchanged:
          'Each nonempty table supplies the same snapshot frame as before. The empty table has no implementation that could observe a frame. Only the module retaining its constructor changes.',
      },
      {
        version: '51',
        hash: '62a3050ae8d57b7c1383c5c073149663dbed814a70e28c9a3e0b964398bba8f5',
        unchanged:
          'a machine and a lifted child are recorded as made with their placements (machineMade.ts), and a copy of one is refused where it is placed: a term, a step and a proof of what is taken read as they did',
      },
      {
        version: '51',
        hash: '5f824884aa5aca32ca8fb87afc0a9c7fe14c8de232cf847d1dd51ecfaf80978d',
        unchanged:
          'what For, Kit and Machine.states made is asked of the record and not of a mark (#958), and For.table holds a copy of its list: what is taken reads as it did',
      },
      {
        version: '52',
        hash: '69826075ff21c866efcbde9aadc98d1c60cd9d05d8f930f1d7527a9ac68b8047',
      },
      {
        version: '52',
        hash: '16630a50084d90886c5f57fddc3e669b9afa160c210aebdeb63e9cbcb663d3a6',
        unchanged:
          'the keyed list declaration freezes its payload and a declaration keeps the identity its factory registered (ops/arrKeyed.ts, collectionOrigin.ts), which a fingerprint reads: what evaluation answers is the same',
      },
      {
        version: '52',
        hash: '5f47abb4db089ed943b5122f6c26d44e4912d4be0178911c85e0f4eb41d2ea05',
        unchanged:
          'A term reads each place by the form its path carries, which is made when the path is built. The change is in which paths can be built and what they are described by, and every path built before is described as it was. `sameData` and `flatChecks` call captured built-ins and answer as they did.',
      },
      {
        version: '52',
        hash: 'c21af9c1cf265eac66bdd02b0c0178792326e684b54bf25a5b85ee462f322a40',
        unchanged:
          'no operator evaluates otherwise; each says as data which operands it refuses, and the readers take the operators they listed',
      },
      {
        version: '53',
        hash: '794f97dac317134a3cb6c45ee57e83c5dae1767decdca88936456ca4b510f185',
      },
      {
        version: '53',
        hash: '5871b11495a2b9adbd8f97aa09ae4ebf68c4faed2fe48696c3d8c7ad8945826e',
        unchanged:
          'a literal is copied as before; a frozen part is kept where it was copied, with the same value',
      },
      {
        version: '53',
        hash: '8ef6e72652bc91ee316157223830568e1d2f792b7174dc6b5886111a0ef05203',
        unchanged:
          "a name of a path's own is refused where a term is built, and `Path.at` builds the path the accessor builds: every term that was right is the same term, with the same answers",
      },
      {
        version: '54',
        hash: '5d4e1b6e7f85e5a3ac93f293cd4e17991b014231c45d0dbb3a5d1d784cc51281',
      },
      {
        version: '54',
        hash: '6912636156e4c456a726afc64e27f741aecf6fc56ef910db136ed7bc9efca554',
        unchanged:
          'The path read moved whole from `ops/eval.ts` to a leaf, `pathRead.ts`, so that a definition reads a value it is given as evaluation does (#963); each read gives what it gave.',
      },
      {
        version: '55',
        hash: '12f603f26e05142af624e16c1893a57f9dce64614d94874abe496fa7c2f6f4c1',
      },
      {
        version: '56',
        hash: '98ac12e230609df68583e85b09c3038616624c8dcd63957cff7ee565cf0d89a3',
      },
      {
        version: '56',
        hash: '93ee2009ace90935e6172863c9380966375bdcf8706d915216cca2115da58187',
        unchanged:
          'two copies of the forms of wholeCheckForms.ts became reads of it, and no answer changed',
      },
      {
        version: '56',
        hash: '67e47951f2bf7788e0bc6d02a5f9e622e5ae66e7f5a6808ce1d7929a34079900',
        unchanged:
          'path.ts gives out two functions it did not, both as they were; nothing evaluation runs asks for them',
      },
      {
        version: '56',
        hash: '916ec5b818a677fc1facec8ae6112a7da20fa70389badc2529fea0121f5a61ad',
        unchanged:
          'a predicate over terms that only SQL lowering asked is deleted from ops/integerTerm.ts; what an integer term is, and every answer of evaluation, stay as they were',
      },
      {
        version: '56',
        hash: '8c02c62a84a942f0319fb999cde870fa79c74824fd9d96703664d3f33c7de624',
        unchanged:
          'the one walk to the logical domain takes a guide that says more; no reader gives it one, so no answer changes',
      },
      {
        version: '56',
        hash: '259e9e6d6f60b4dd23a9ee77fe8127cbf441eb91a4601e6d009d541be785cf5b',
        unchanged:
          'the reasons a step refuses for are written once, in stepWhy.ts: each is given where it was, with what it carried',
      },
      {
        version: '56',
        hash: '19df8bcafd36714da7b54e077060fe4e4634aa3b328cc5de55922c151eee41cd',
        unchanged:
          'types alone change: what is placed under a path is compared with what the path reads, and the code that runs is the same',
      },
      {
        version: '56',
        hash: '8ff3c57d71d8ac3e8609646a08cf4c1cd120de79008644a134706c869c0f12d8',
        unchanged:
          'the walk hands a guide its own view of a value and finishes a record from what it read; no reader gives it a guide that asks, so no answer changes',
      },
      {
        version: '57',
        hash: '5ad9f4e3782302e494dedeb1ae16fe227c4d035111d9a2ad7073f17df4a7848c',
      },
      {
        version: '57',
        hash: '8c228fab70f459fd153700cf81dabf96e57afd31357dcee18387331682b15aab',
        unchanged:
          'the walk that orders a tuple or a struct by its parts is read by Key.order too, and the text order is the one leaf the operators ask: every pair is ordered as it was',
      },
      {
        version: '57',
        hash: '76d4ba137763289e5ca5a07fdd2ed703b517bdd44c4b5148fbde2af38e2df941',
        unchanged:
          'a literal is made of a copy with the same own properties as the value given, so a value that holds still gives the same literal, term and hash; only one that answers otherwise when read again is told apart',
      },
      {
        version: '57',
        hash: '40427bc034a8768ad9a6baf1319c6354afc6a9737af2cd8f125366230b05d8bf',
        unchanged:
          'one function moves from ops/arrIndex to ops/core with its text as it was, and its callers import it from there: every term, statement and hash is made as before',
      },
      {
        version: '57',
        hash: '352fb24576504eb0e990241c3a2755263ccbad7405508e17d6f78b1c5276be64',
        unchanged:
          'evaluation takes a pin only on a keyed list, whose key is text, a number, a boolean or null, and `givesKey` says of each of those what it said; it says yes anew only of a declaration Effect names (a Redacted, a Date), which no keyed list admits as its key',
      },
      // What partial evaluation leaves keeps the read of a row while a fold in it still waits on the
      // related rows of that row, where it wrote the row in and the fold later answered null; the
      // judge names the reads that residual keeps.
      {
        version: '58',
        hash: '6e76ad229e623469977ca56ffcd553c0d005242f9f9a2e58e56f4d76def7b083',
      },
      {
        version: '58',
        hash: '89dbb5189d380090a930cfffdc058b157d52f4425f27332506c42049a1992b6d',
        unchanged:
          'a key that holds still has the text it had: its copy has the same parts, asked the same question. Only a key that answers otherwise when read again, which now has the text it was admitted as, and one that holds itself, which was followed for ever or refused by its Schema, are told apart',
      },
      // A fold over no row gives the identity its operation claims as the result Schema holds it,
      // where an Option in it was a plain object, and refuses one that Schema does not admit.
      {
        version: '59',
        hash: '024ff3766dc5f2254793d92318b2a0388e87a4c86d4e98007a87ff72540307ab',
      },
      {
        version: '60',
        hash: 'f3fd195f07dceebd8e6152f58a73fd8f044a21aa52c518f02b1b2354949b579a',
      },
      {
        version: '60',
        hash: '019c3ea2533b3703637a58768305e5245d8e7bb2b8a5c378be079f3b776123d3',
        unchanged:
          'The refusal location helper moved from ops/rows to foldMade so eval can name a fold without loading it. Every caller still reports rows. followed by the same fold id.',
      },
      {
        version: '60',
        hash: '3cbc094184a1387edd364a72fb1ed78b4fa6980ec51bcd15c6f09af9cd885ff7',
        unchanged:
          'Elements and the refusal location moved intact to ops/rowResult. The row field evaluator now lives beside its traversal. Both moves preserve calls and results.',
      },
      {
        version: '61',
        hash: 'c5b0e33aa52c796e4e6630c336c65fc61769b7dc911fdd9f4ded75040aa463a3',
      },
      {
        version: '61',
        hash: 'c936726afbc30337f98e9cb7a1fd9e18fa8530ceca49935172721538ef68b5b1',
        unchanged:
          'The constructed field lookup changes which result claims and writes pass definition checks. Evaluation and partial evaluation still read the same field list and operands.',
      },
      {
        version: '62',
        hash: '739472aa6d4c24706cf1c7aa43587dd0843440b8f54fe87185bc7bb4de54326f',
      },
      {
        version: '62',
        hash: '5fab0d846e57c72b3ac4540e07cd325a2bdbbc2618bd79a9b6ba7ebe14109015',
        unchanged:
          'A row patch names the field in an existing ambiguous null refusal. Evaluation accepts and refuses exactly the same writes. The changed compiled answer is keyed by the lowering passes.',
      },
      {
        version: '63',
        hash: '4a81b74b7dbb41473820e7dfceb7aa6eec6973795ccfb88cd55be0543d5dc8a7',
      },
      {
        version: '63',
        hash: '4058056d758add529f97f419eca75f3e913a9db96bc69c125622c90485d4e859',
        unchanged:
          'Only direct operator application without an environment changes. Every expression traversal still supplies its snapshot.',
      },
      {
        version: '63',
        hash: 'b0806982df63da33c0b738375d72d8e6745da8f5a4372469c5996a00d411cbc9',
        unchanged:
          'All opaque expressions now see the same callback view, including steps. An expression containing Opaque has no hash for stored evaluation evidence.',
      },
      {
        version: '63',
        hash: '9cb2acfdecee152363a32517ce01911ed09a006cb81ba5140b92edddc04d6746',
        unchanged:
          'The receiver uses the same guide checks as before. Sharing during step admission is observable by opaque callbacks, which cannot be hashed for reuse.',
      },
      {
        version: '64',
        hash: '3fce4547e95bcabb04aa7a1707115e35b8b14fb6ae9e493e532f7cf7088274e5',
      },
      {
        version: '64',
        hash: '92d0a5d7999207fe97433405ff38942ea794efa9eb19514b52f65316eaa3d89e',
        unchanged:
          'Each checked root reads the first snapshot of shared objects. Plain values read identically, and opaque callbacks observing identity have no stored evaluation evidence.',
      },
      {
        version: '65',
        hash: 'a1ad259f120198e382d72b3b357aace8ff133345d4e68f35b6c8c2abb8e3094b',
      },
      {
        version: '65',
        hash: '20171db68a8fbdb7ceb8681610727d1f5193b45e5e55e2de9bc68d28353f90c3',
        unchanged:
          'The same tag and accessor checks now live beside the Effect prototype check. The journal and Remote can recognize an Option without loading its plain record reader. The removed nodeParts.oneOf had no callers since takeRead took over plan validation.',
      },
      {
        version: '66',
        hash: 'd27b52b79dff2f7b78bbdd92ed1ab0fa53b1abf383a91fe54331e28f0e72f53b',
      },
      {
        version: '66',
        hash: 'ca2daf87f5c5df367e31a9eb70d64aa3a8909013f62f222fb42d69df7c757e37',
        unchanged:
          'Only Kept row ingress calls compileCopy. Evaluation still uses copyUnder and the unchanged objectCopy walk.',
      },
      {
        version: '66',
        hash: '2bf0826c1400baf5cb30455efc1094599b473d630750a09e0f56d3e5f334aba9',
        unchanged:
          'Only Fn argument construction calls dataValues. The copy walk and evaluation of an existing node are unchanged.',
      },
      {
        version: '66',
        hash: 'c709933b631b832b6b2f927ef39169101867a91a6cead651a2a61161bb49d3c1',
        unchanged:
          'The literal domain carries either a function or undefined. Testing the function for truth gives the same branch in both cases.',
      },
      {
        version: '66',
        hash: 'a518aa36ced2821afb5376e384b0eaed932a625e9825b42d0163153e48134b27',
        unchanged:
          'Copying reuses the same positionAst results where length cannot affect them. A trailing declaration still uses the actual length. The literal walk again compares its optional callback to undefined explicitly.',
      },
      {
        version: '66',
        hash: 'd467c754b6c94767c76e447f9190ca617760af17335ce0b0d25008024da06367',
        unchanged:
          'KeyedSchema now names the decodeTo type that keyed already returns. Removing its result cast leaves the decoder, key selection and row evaluation unchanged.',
      },
      {
        version: '66',
        hash: '2b38dd44b47a2943d836f095fa8344e77bdbf29132e590cfd8e33f77253fe459',
        unchanged:
          'Tuple guides reuse positionAst by distance from the end only when every prefix and suffix fits. Short overlapping tails still use the actual length.',
      },
      {
        version: '67',
        hash: 'b36932c9bcb692a02b8cd1bb808feadbafccf19150a757d8402629144b92a2fa',
      },
      {
        version: '67',
        hash: 'bf966df3bc6f0de2391bf610cb017003f217c22ecb9fbea143042829bbafeae9',
        unchanged:
          'Placement now consumes the evaluated record inside placeEmit. The same fresh hold and whole check run in the same order. Neither executable inputs nor wire records change.',
      },
      {
        version: '67',
        hash: 'f6ef8bf094dffb04ae95f674a231d9be5190d3a2bdeb4941741a860e06ac7665',
        unchanged:
          'Union selection still compares the same alternatives in declaration order. The storage plan skips a further read only when both reads returned the input itself.',
      },
      {
        version: '67',
        hash: 'd6e2c096e038eee4bbf50db44ec3be18dd05e5ce0d8b29d70e58cece068d899b',
        unchanged:
          'A storage alternative returning the exact immutable input reuses the read of that input within the same write. The order of plans, checks, comparison of readings and refusals are unchanged.',
      },
      {
        version: '67',
        hash: 'fcb068a449cf3d88d6d0fb1db2315c0066e7530674952125e5f5ff900b3ce8e9',
        unchanged:
          'On an immutable flat record, only a uniquely covering member that passes its check can take the shortcut. The full reader still decides a tie, a refused guide, competing Option interpretations and any undeclared remainder.',
      },
      {
        version: '67',
        hash: '979f225906906274bc33cc52184b9ca0e9bdbd8415d835f4868ca04fce4139b8',
        unchanged:
          'A fully covered immutable row reuses only its member index across identical ordered layouts. Inherited fields still force the general reader. The guide checks a present Option on its snapshot and the write checks the frozen Option against the receiving member.',
      },
      {
        version: '67',
        hash: '4a9a810a8f83c88f5ed299c12d5b75861c7646fe16602ca1d15625aeeeb9c263',
        unchanged:
          'The same walk still refuses NUL and NaN for equality and non-finite numbers for placement. Only the new sameRead comparison supplies a different scalar check.',
      },
      {
        version: '68',
        hash: 'd9c6fbe8ba047c6fbaa2783864d6f823702b16396b357a63e01c35ad2d947a85',
      },
      {
        version: '69',
        hash: '78c8f42229b2ace9a389c7e2292e0c990e487aca54ecac6cd86591243f12edd0',
      },
      {
        version: '70',
        hash: '833b4f0794ae7128de2c89c85220d38ec215d2032b8fc9df7f4eedf439dba4df',
      },
      {
        version: '70',
        hash: 'a5a069d4330a94852044956e1aafa309a244ad91b9da2578d7a9e30a56dce79c',
        unchanged:
          'Conditional edits still require an append and the same stored path in the other arm. An append already satisfies preservesKey, so skipping that check changes no result.',
      },
      {
        version: '71',
        hash: 'f02ba072694d025a44297e8a844e60f4672f2b9f4e881b6f7b2920dcd96265f8',
      },
      {
        version: '71',
        hash: '9f32a5b30960ff94814124054bdcaf9660d626127d9c553370cb13def27d8250',
        unchanged:
          'The same children are checked for opaque terms. The shared member walk keeps identity and the first refusal. Tied set members compare every nested attachment with the existing comparator.',
      },
      {
        version: '72',
        hash: '35d661235bae7dae7d5048ba81e4ac70a5412c4273f62fce7ab72f9997183d89',
      },
      {
        version: '73',
        hash: '1eebd0be09f788ecc8c2116c49ed7f98d7b5a0a8bb30a6bd78472b4f190fd53d',
      },
      {
        version: '74',
        hash: 'dc4a60d9faaf7eb9ea4e082a22879f4a8a3d42f0f031339ad37d940e6f198fd3',
      },
      {
        version: '75',
        hash: '560f3429fec319e3aea7e7283c3a5bf0f7453ce2cdc357d2b159dbc5644618a1',
      },
      {
        version: '76',
        hash: '25b564fb43413624dea7eedc5aa4ca6d20fc276cabeb0794ef7112e393884774',
      },
      {
        version: '77',
        hash: 'ad92f831b26c76c02b01cd111052cac45eaf9045204489f26d8493887a2cf567',
      },
      {
        version: '78',
        hash: '61d8edf9c5c5f0d2560b3870977198fc71a2d29290ce6112dc539db5f0c5ae0b',
      },
      {
        version: '79',
        hash: '62ddd5fe350f5ff1a85559a6ea2ade624e11f244e16f57e581c007462bdaa08f',
      },
      {
        version: '80',
        hash: '6754ae13321524c8b090a1a7edec476e86bfb7bc728cc8905090660248a732d2',
      },
      {
        version: '81',
        hash: '3ffff9541f41a8c43a9d6305a1674d2ef2b812a0e06de1b504e2ca1ac19a37bd',
      },
      {
        version: '81',
        hash: '86f56e6b153bfc4f7beb56b0fefccca4718a24aa7997d084e3ef95c2d2be0fa8',
        unchanged:
          'Path.nodeOf exposes the existing term reader. The metadata readers and Path.at share the same path stamp check. No node, read plan or evaluation rule changes.',
      },
      {
        version: '81',
        hash: '8e458f76cea7b8bf62622dbda21271b89bd58216f7e06f6638d500be93599a90',
        unchanged:
          'The accessor finishes its own carrier. The node snapshots the same read result and the path still marks a fresh Some. Child paths use the original node’s read plan before the scope check as before.',
      },
      {
        version: '81',
        hash: 'c7228165426e665f5e56993181675d43f7b8ad4246758710d09fa038581857c0',
        unchanged:
          'The readers return the same node, declared Schema and segments of each genuine term. The step still computes field holds from the write node and target before applying any writes.',
      },
      {
        version: '81',
        hash: '0f8dcd41c06b7a6ce2c8a81430b2f2aa8886b9a777026362a35bb621d6ac498c',
        unchanged:
          'Paths compute the same absence diagnostic when reading the Schema. The input and supplied stages still admit their own values in order and install the same checked copies.',
      },
      {
        version: '81',
        hash: '017d7c032764b227e1bff28a41bdc9fa45064a65e6608bf09c39547bd5498c47',
        unchanged:
          'Term readers take the same nodes and declarations from symbol keys. JavaScript probes affect only path construction. The shared expression prototype reads the same node for equality and display. Copies still install original properties before replacements.',
      },
      {
        version: '81',
        hash: 'b56f8dcaa83bbd8fc9c98f43ef4350278cfbcc6ef6a65ec738c522ba2fb979e2',
        unchanged:
          'The proxy rejects computed indexes before consulting the child cache and skips collapsed fields during implicit probes. Neither change alters evaluation of an existing node.',
      },
      {
        version: '82',
        hash: '544add99f42056413686eed6282d41ca49922d837909017e31f4df243d06a33b',
      },
      {
        version: '83',
        hash: '39019aadecf85aa37367ecdf88a30d0db7b4167d4feb22c2a1bde17341969d62',
      },
      {
        version: '84',
        hash: 'fb93ee2e77bd9d19f4b998e9e01eb45d06ad34c37770a08cdf6798bc6a2d7e55',
      },
      {
        version: '85',
        hash: '6f2ca9035bf412519fd5ae171f6a72237b14ae180f129766db5f80ead8f700bf',
      },
      {
        version: '85',
        hash: '274e73df475fb7f710955cc6f6edcd902c27b7357a7c207e9b82e7c68b8ca283',
        unchanged:
          'The host catches the same prototype and list read failures inside the shared walk. Only compiled paths acquire a new refusal.',
      },
      {
        version: '86',
        hash: '8adb933fd698c8eda16dece3c76066cb2c6e921e98ab482231b4f06aa32f8c84',
      },
      {
        version: '87',
        hash: '853c8df17855c4c906c20b02ac70f29f74a0a1c2efa786153da03fd95516e0be',
      },
      {
        version: '87',
        hash: '03de3e2ef8ba31613a78efad683048e2a44de0cc5808cba820a8253beeb906ae',
        unchanged:
          'Record builders reject unsupported fields before construction. Evaluation of already constructed terms is unchanged.',
      },
      {
        version: '87',
        hash: 'a35a5aa21bdfc19f7341aac7fb5dbb233c2d2fb7227ab4cacda9c08a23263445',
        unchanged:
          'Only the type of a dynamically declared Struct input changed. Construction and evaluation run the same code.',
      },
      {
        version: '87',
        hash: 'd0b7c5d5c919c9a1f19ac3be5ca620d45b417efcc1b3e0e9e9ec1526034f4158',
        unchanged:
          'Only explicit Kept entry keys can be NaN. Evaluation reads those rows by position and rejects NaN in a declared key or lookup.',
      },
      {
        version: '88',
        hash: '39e8acdf00838272851898fa41e1892d039fee87dcadcf3a182dd0c72bd63f23',
      },
      {
        version: '88',
        hash: 'ec90cdc59bc5c5c9a40bbf4261c8f3f0a1a233c698ab9d8393dd5aee92870551',
        unchanged:
          'The list shape reader exposes its existing position bounds to witness construction. No expression reads changed.',
      },
      {
        version: '89',
        hash: '56ab574ef00832f2e533bd0cf1977d7a7e10418830799c6c118728e6ddb907db',
      },
      {
        version: '89',
        hash: '71e8cef4118ca131451afad6e27a6256b4718f2e371e783c8b81205d2dfd4eac',
        unchanged:
          'The new authentic kind belongs to Kept. Row bindings change incremental execution alone. Expr evaluation still uses the same implementation table and scope.',
      },
      {
        version: '89',
        hash: '9656c49bf6c1189a3806c3de0c4111981f6ab10ba1348223f2d4b6633c5c074d',
        unchanged:
          'Only generated code calls optionPayload in loweredBase. Interpreted writes already distinguish Effect Options from tagged records.',
      },
      {
        version: '90',
        hash: '67c59d5c5e8d14f24ce5605bcec8e135b164fbafe292a884503e7c8c78848791',
      },
      {
        version: '90',
        hash: 'fbe62fa2c1f2875b672464c36003c4904c089604ff81dd3a94822909e613ab01',
        unchanged:
          'The new option reader snapshots planner and Visible inputs only. The evaluator never consumes a change plan or its authenticity mark.',
      },
      {
        version: '90',
        hash: '5c8bad0f3864ad90156d1a8b19648c23f557d400a45c07170f2bfa7599b1a083',
        unchanged:
          'The planner records which Schema facts a committed step establishes. Neither the evaluator nor its refusal rules consume the planning record.',
      },
    ],
  },
  {
    id: 'prover',
    keys: 'every kept proof (`PROVER.version`): the solver encodings and the checker',
    files: ['prove.ts'],
    dirs: ['prove/', 'abstract/'],
    roots: ['prove.ts'],
    through: ['evaluation'],
    sites: ['prove/evidence.ts#+prove@', 'prove/lowerTypes.ts#version-literal'],
    history: [
      {
        version: '+prove@7 1',
        hash: '9485d75b8d606facaf6c4ba4cc72ffcb6b1b04de40a1ae9084499b4b97c90231',
      },
      {
        version: '+prove@7 1',
        hash: '266e0b0ddce2e04cf90ce7575797b871b75bd7a02873aeb759418b6e845f18c0',
        unchanged:
          'only the pairs reader version in pairsEvidence.ts changed (+pairs@1 to +pairs@2); the module is in the closure of prove.ts and a pair`s evidence key carries it and a prover proof`s key does not',
      },
      {
        version: '+prove@7 1',
        hash: '2e6c770d35e3f0e202c0f8f2fa7f877e360b7b81d63f0b63225ff2a043c4243c',
        unchanged:
          'machineMake.ts and temporalDiagnoseFacts.ts compare by the kernel`s referee (#893): Machine.compose builds a reset to a start it refused before, and Temporal.diagnose offers fewer candidates; no kept proof is of either',
      },
      {
        version: '+prove@7 1',
        hash: '5ac4130951376fe87d2f29d8f42d5de97ef5a6298c62e7a53e98416b02401311',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'aaa1a627cb23b5485f85fe89e31435f64855720d2f1f6197bfe98231410477e0',
        unchanged:
          '#892: Rec.make, Transition.replace and Machine.each ask absentWriteOf whether a null leaves a key out; what changes is the field spec those builders write into a definition (its omitNull), so an affected definition, and every key over it, changes with it, and no answer stored under an unchanged key changes',
      },
      {
        version: '+prove@7 1',
        hash: 'cd4005c332817101a35ed1833fc331c28d9df7e845ac1dc58ed7062a29d8dfb4',
        unchanged:
          'residualize and the judge ask one rule for the list operand they keep whole (`keepsGivenOperand`, `ops/eval.ts`, #897); it answers as both copies did on every call (the judge`s "a part is open" was residualize`s caller`s "not every argument known"), so no residual, verdict or pass output changes',
      },
      {
        version: '+prove@7 1',
        hash: 'd3a2ebeda838722a5af4c02a56f8c78bf8768e047970f7e6f2b2f83d2b1a4164',
        unchanged:
          '#903: the journal, history escape and the equality kernel read a plain Option through plainOption; escape and the kernel required its exact keys already, and the journal no longer reads a record with an extra key as a Some, which no journal or history this build wrote holds, so no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '22dd91c6994e3643052212b7be7f5db2fd1a7067b4893ade5b2d666eefb4d338',
        unchanged:
          'EVALUATION_VERSION 4 (#915) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan that leaves an undeclared key out (`closed`, the row-local keyed path, a migration held by that plan)',
      },
      {
        version: '+prove@7 1',
        hash: 'd15324cde029053f2707b063b7f0ae1a4af998f2be77910c03f16ab6df642647',
        unchanged:
          '#901: the history and journal readers ask one recogniser of the redaction marker (exactly its one own key, as it is written); no history or journal this build wrote holds a marker with another key, and no proof reads one, so no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'fcae16d68824284fd6b3ec990e3456d23e4ef105262c6be591299eecc4572871',
        unchanged:
          'machineMake.ts asks the kernel`s same, now published in /build, where it asked the referee (#893): the two agree on the plain values it compares; no kept proof is of a composition',
      },
      {
        version: '+prove@7 1',
        hash: '33e9bb70d9f32fb6c0ae7e664e585ac688d87dd6403f7138d5cb89ea9d283457',
        unchanged:
          'key identity reads one kernel (`keyRow.ts`, #900): evaluation`s scalar key, key text and duplicate refusal are what they were (the refusal`s words were already the kernel`s), Machine.each`s duplicate refusal now names the key as a keyed list reads it, a path no Keyed or admitted start reaches, and Arr.keyed`s decode issue reads in the kernel`s words, a Schema message no key stores',
      },
      {
        version: '+prove@7 1',
        hash: '18fde53031214c2178c195c888507e73181f971d6c6044678f4d29bc452a93e6',
        unchanged:
          'the builders of #892 read absentWriteOf through absenceOf (its absentWrite), the same answer; nodeText takes back its own copy of the plain Option rule, the same rule as plainOption: no answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'd717dc501fb555c25bd83bd36c85d3567f73d9f430a6d288d74ab58f5a6e628e',
        unchanged:
          '#896: the builders that made a path node by hand now give it the read forms Path.make or Path.compose would (readForms, joinedReadForms, Node.formsInserted); a node that gains forms carries them in its key and hash, so a definition whose reads change is keyed anew and no answer stored under an unchanged key changes',
      },
      {
        version: '+prove@7 1',
        hash: '31f66b6e176cf72f10c4c21be931151f3d59ab3efc1e0e48ff658a11274a8354',
        unchanged:
          '#903: the plain Option rule has one home, the leaf `plainOption.ts`, read by the equality kernel, the lowered pages and the observed-write readers; the kernel and the lowered pages read it as they did, and an observed write is revived by it, so a record with a symbol key beside the form is no longer an Option, which JSON never writes: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '032906b72d42ca6f871b8373851e0baf70586f9f18f499261b939918cfc9a99e',
        unchanged:
          '#914: a False`s witness names a present record whose fields are all left out (`readModel`, `prove/witness.ts`); only the witness a False reports changes, the replay that decides it runs on the model`s whole environment as before, and only a True is kept, so no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'fc1b82d6e233cc3f26ba6af8d547b2edb1b27b48fb126b5e547a8ead8f05f7c1',
        unchanged:
          'EVALUATION_VERSION 5 (#916) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan at a union of an Option and members that hold none (`optionBeside`, `storedInside`, `holdsOption`)',
      },
      {
        version: '+prove@7 1',
        hash: 'f42524d889f9b912a11000abe47c2b85eb2d8870d23ddd27afb35f49e229d328',
        unchanged:
          '#914 follow-up: a False`s witness names an empty present record only where its place may be absent, so a required record (an always-present slice) is no longer named; only the witness a False reports changes, and only a True is kept, so no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '78bb8d90465aa53f54367e5cdb9d6e3dc0646d183a00b60cf84c078ebe7b98f9',
        unchanged:
          '#915 at `Path.set`: `Path.set` runs the writer`s plan (`writePlanOf`), and its light interpreter (`holdOptionAst`) and the resolver the keyed and set annotations carried for it (`findHoldPlanOf`, `holdPlanOf`, `SetListInfo.holdsOf`) are deleted; no evaluation, step, check or lowering runs `Path.set` on a Schema path (its callers in `src`, `prove/witness.ts` and `transitionObserve.ts`, write raw paths, which take no plan) or read that resolver, and no plan changes: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'eb07abb103bb003a8dfda0f33d59f0f33f11d380b8509993cc969f2c64571a96',
        unchanged:
          '#913: the domain of an answer (`covers`, `outside`) leaves out an Effect Option at a place that declares none, at any depth; the domain only narrows, so a True kept before still holds of every value now in it, and no candidate the checker draws nor witness the solver builds holds such an Option, so no verdict changes: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '9c91ba8a3624387b8217731cd5423fa0947946677dcac6a073754db75de7ffee',
        unchanged:
          'EVALUATION_VERSION 6 is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the test a union holding an Option beside other members tries its members by (`typeAdmits`, which answers as `Schema.is` with no parser and refuses a template literal or an index signature where the plan is built)',
      },
      {
        version: '+prove@7 1',
        hash: '91f8e4de5021d364783b77e2b6a6b52f16a3f23d0f56f9a28da7d140992def3d',
        unchanged:
          'the lowered runtime`s hold moved, unchanged, into `loweredHold.ts` (`hold`, a plan with no keyed list) and `loweredRows.ts` (`holdKeyed`, which hands the same walk the keyed table`s code); every plan is held as before, so no replay a proof rests on changes: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'b930af4bc5a697f0adeff591055b2f08da839403f53b53f9069fc71f255ff4f2',
        unchanged:
          'the checker and the solver ask a literal written whole as the writer`s plan stores it (`storesExactly`), not as written (`takesExactly`); a value `takesExactly` took is stored as one it takes, so no True is withdrawn, and a step whose literal holds a key the write leaves out (#915), refused before and replayed to Unknown, is now proved; a store keeps only Trues: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: 'c6e502848060ae9a73f4860416bc80a668f8f8a85a8072920157c5bed85f0d0a',
        unchanged:
          'the writer`s plan leaves out an own symbol key its place does not declare, as it left out a name (rows `Relation.withRows` attaches); a value holding one is outside `covers`, which a kept proof is about, and no literal the checker or the solver asks holds one (a literal refuses it): no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '512d109e6258d184c83bc728b452fd8c0bc6969a9d9920985cc3efbc6f9676a2',
        unchanged:
          'the hold`s plan type is split (`PlanOf`, `Plan`, `UnkeyedPlan`, so `hold` takes no keyed plan by type) and the printer chooses `hold` by `unkeyedPlan`, which rebuilds a plan as an `UnkeyedPlan`, in place of `holdsKeyed`; both answer by the same recursion over the plan, so every lowering prints and holds as before: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '3cfc6709eb12dba6b5ea31709402d02907e0a51d54513f85088832410bfaace5',
        unchanged:
          'a set write keeps the held set only when it stores the same set (`sameStored`, #893), where it kept one equal to the language; EVALUATION_VERSION 7 is part of every kept proof`s key (`proofKey`), so each proof kept before is retired by it, and the solver encodings ask no set write',
      },
      {
        version: '+prove@7 1',
        hash: 'f80c80fed67d2b751d23795ad2b94d21bb0bacf851b666c320166cb75b1fa447',
        unchanged:
          '`CheckingStages` moved to `writeStepOrder.ts` and a node`s key reads the one `Absent`, the same stages and the same symbol (#889, #887): no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '10916c3fd2f2fd1f78d7337ea7c9068d34d9a1521b4b916695ba65c7255699fc',
        unchanged:
          'a `Refusal``s reason is typed by the one list `RefusalReasons`, the same nine reasons (#898); the provers` counterexample rule is unchanged: no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '79856bbcfcd5129353a0d04a74b203150e811f4a1f91e9febc4fd3699a5c3e43',
        unchanged:
          '`makeSetHold` moved from `writeHolds.ts` to `setHeld.ts` and rides on `SetListInfo.hold` so non-Set pages drop `storedSame.ts`: the same hold function runs, so no stored answer changes',
      },
      {
        version: '+prove@7 1',
        hash: '40079381a6ae776d3622313f6d1ff249800f34cec122292193e84b9636df8bf8',
        unchanged:
          '#919: `writtenStage.ts` refuses structural copy/spine stops at `State` as `Why.State` instead of `Why.Invalid(Selection)`; `covers` already excludes non-plain starts, so no kept proof changes',
      },
      {
        version: '+prove@7 1',
        hash: '80065217368e9eb55bbbed233f99a7d26018a194ab02c101bc145a9de0afbe74',
        unchanged:
          '#920/#921/#923: `transitionAssemble` strips stale `holds`/`optionHold` on reassembly and requires an admission check, `bundleLoadable` refuses empty `keeps`, and `machineTypes`/`transitionLift` preserve recorded `accepts`/`keeps` for loaded arms; Schema-bound transitions proved before assemble identically',
      },
      {
        version: '+prove@8 1',
        hash: 'a79a50deae217a19fbcc10ed64f8f3ccf04dc3d731ae40e9701e4f329e35f3cf',
      },
      {
        version: '+prove@8 1',
        hash: '1608633c7059223eb81a878524db3b71d4cc08b948ad41958ab15ce845050d5f',
        unchanged:
          '#922 follow-up: `prove/transition.ts` uses `writtenFits` (`mayBeNull`) for `earlyHoldGoals` and replaces `underPremises` with sequential `refute` stages; `#111` moves from `Unknown(unreplayed)` back to `True` and no previously stored `True` is withdrawn',
      },
      {
        version: '+prove@8 1',
        hash: '826e79f5d15df7b654bd316c09d3423a526e7d5d350efd2f8576fc1db65d9b29',
        unchanged:
          '#912: `abstract/check.ts`, `stepCheck.ts`, `refusedBranches.ts` and `replay.ts` replay reachable breaking branches of `Unknown(refused)` conditional writes into concrete replayed `False` witnesses; no `True` verdict or solver encoding changes, and only `True`s are stored',
      },
      {
        version: '+prove@8 1',
        hash: '2d9a0f3e90608ba72b63b2896b2b5b6cf72215c2b6b61b5998fb842572538716',
        unchanged:
          'can.ts review fixes (H1-H2, M1-M4): shared read-once `affordances` walk (`copyWalk.withReading`), own-data `options.foreign`/`rewritePolicy` helpers, and `lookupPartial` refusal propagation only change behavior on hostile/unreadable inputs outside `covers`; kept proofs are over `covers` and well-formed options: no stored answer changes',
      },
      {
        version: '+prove@8 1',
        hash: 'e2a6183d56c65091d6267487de2b8df2daa02392f6d65b73eb722a8b9d91ec22',
        unchanged:
          'Wave 1 Codex fixes (H1-H4, M1): `transitionAssemble` enforces `writeTargetsProblem` and `transitionPreserve` keeps recorded admission on schema-less loaded transitions across `lift`/`each`/`insideState`/`withStateSchema`; Schema-backed well-formed transitions prove identically',
      },
      {
        version: '+prove@8 1',
        hash: 'e0ce78bcd56f76abfbc422360eb2d52e6b3a12f4ab2d36eb2e9db86a062c01b6',
        unchanged:
          'Artifact decoder review fixes (H1-H11, M1-M6, L1-L4): `holdCompatible` and `hasWrapperChecks` moved unchanged from `abstract/recordFits.ts` to `writeHoldsJoin.ts`, and decoder hardening only rejects malformed/forged wire artifacts; solver encodings and kept proofs are unchanged',
      },
      {
        version: '+prove@8 1',
        hash: '2189e3f4a153b20d25e3a905d9c3c7ed1173ae131bdab7e7b017339565cae6ae',
        unchanged:
          'Compile review fixes (H1-H11, M1-M5): changed `compile*.ts`, `loadableWrite.ts`, and `lowered*.ts`; prover reaches only shared `lowered*.ts` helpers (`machineRun`, `abstract/replay`, `transitionObserve*`, `interpreterLoad`), so solver encodings and kept proofs over `covers`-admitted inputs did not change',
      },
      {
        version: '+prove@8 1',
        hash: 'd806142b202dde13498d51d43ed552cdf4b64f8f66b48ad8154b0a935f10db07',
        unchanged:
          'History codec review fixes (H1-H10, M1-M7): changes are confined to the `history*.ts` codec and `redactedFlow.ts`; the prover reaches them only for witness printing and redacted-path collection, whose answers over well-formed histories are unchanged, and no solver encoding changes',
      },
      {
        version: '+prove@8 1',
        hash: 'b1d2edace01b567ee79c87403d12d01bbcbbaef6da85121608ab7c593fb74306',
        unchanged:
          'Wave 1 confirm fixes: read-once `Transition.assemble` snapshot, required `Keeps.recorded` admission carrier, and `Machine.each` starting-row check before guard do not change solver encodings or kept proofs over Schema-backed transitions',
      },
      {
        version: '+prove@8 1',
        hash: 'c35f925e2b0e4756754cd5c827f3603b88582ccd857daa7494b89b8d9de12066',
        unchanged:
          'can.ts confirm fixes: extracting `readerOptions.ts`, explicit traversal threading, and hostile-JS guards only change behavior on hostile/non-plain caller options outside `covers`; kept proofs are unchanged',
      },
      {
        version: '+prove@8 1',
        hash: '80b498246fc3e7f8564bd8d4ee435dedb650f76a47b38e2052af6542586c0546',
        unchanged:
          'History codec confirm + temporal bundle leak fixes: changes are confined to `history*.ts`, `redactedFlow.ts`, and `temporalBfs.ts`/`temporalShrink.ts` switching to `getMachineCodecs`; solver encodings and kept proofs are unchanged',
      },
      {
        version: '+prove@8 1',
        hash: '608ffbdb2406903175f58f714039f5c6b7103feaeb410187afa4353554872f69',
        unchanged:
          'Compile confirm fixes (F1-F6): prover reaches only shared `lowered*.ts` helpers (`machineRun`, `abstract/replay`, `transitionObserve*`, `interpreterLoad`); solver encodings and `covers`-admitted witness replays do not run lowered JS steps, so all kept proofs over `covers`-admitted inputs are unchanged',
      },
      {
        version: '+prove@8 1',
        hash: '05178c437ba1dc2666736be42574f6a7879dc92cca06862d111b3bcf8b2d940b',
        unchanged:
          'Artifact decoder confirm fixes (F1-F6): changes are confined to artifact decoding, wire/result/schema checks, and `writeHoldsJoin.ts#hasWrapperChecks` union/Option wrapper checks; solver encodings and kept proofs over well-formed terms are unchanged',
      },
      {
        version: '+prove@8 1',
        hash: '1dd52a73ba8cc6759976bcd4051d114aa93054b54afe23a77396322035f2cfcb',
        unchanged:
          'W12 item 80 (a) closed transition algebra & Wave 1 Round 2 closure: sealing `RecordedAdmission` in `transitionRecorded.ts`, routing transforms through `transitionPreserve.ts`, and removing duplicate `written.copy` / `parentKeeps` shortcuts in `Machine.each` leave solver encodings and kept proofs over `covers`-admitted inputs unchanged',
      },
      {
        version: '+prove@8 1',
        hash: 'e4687a1382501593caff274f2d8c01b3005584e482aa8e097824b7cdbe01ef25',
        unchanged:
          'EVALUATION_VERSION 8 (row 296 Step 2, #904) is part of every kept proof`s key (`proofKey`), so every proof kept before is retired by it; the prover`s own solver encodings did not change',
      },
      {
        version: '+prove@9 1',
        hash: 'd8735c97e6eed16839b7e58096224d4923bb08cc1db643ca4f01c2736abbb185',
      },
      {
        version: '+prove@9 1',
        hash: '5f4e6e23d05df485dcaa11463225b1b67542f3c75cfccba02648713fa05f2e68',
        unchanged:
          'Pairs/Change/Footprint/Kept audit fixes (H1-H6, M1-M5, L1): freezing cached footprint reads/writes and bumping `Pairs` to `+pairs@4` do not change solver encodings or kept prover proofs',
      },
      {
        version: '+prove@9 1',
        hash: 'c2651baf9e7431aa5bd0e0a9b4cc9fb557d446b2e50a1ab411dbb6701a7a66f6',
        unchanged:
          'History codec Round 2 confirm fixes (H1-H4, M1-M2, L1-L2): `history*.ts` snapshotting, verified-cert cloning, branch-correlated keyed validation, and array-subclass rejection do not change solver encodings or kept prover proofs',
      },
      {
        version: '+prove@9 1',
        hash: 'bdb071e3d9a8af38ef5fd2d14128a13c765037628736504b621b63cb84b1c652',
        unchanged:
          'Artifact decoder Round 2 confirm & Loadables review #4 fixes: `transitionHash.ts` hashes `keeps.recorded` into executable hashes (only when non-empty) and `artifactResult*`/`bundle*` harden decoding; solver encodings and kept prover proofs over ordinary transitions are unchanged',
      },
      {
        version: '+prove@9 1',
        hash: '6caee3c9b8ae1bbfc1402565a5bf557fad93773f057e2770b064867c056501d2',
        unchanged:
          "a transition's obligations are sealed, frozen to their leaves and checked before a transform reads one (transitionRecorded.ts), which changes which carriers are refused and no answer over a transition MetaKit built; a write taken from a loaded transition keeps what it must find when it is assembled again, and the executable hash covers that where a state is recorded, so such a definition is keyed anew: no answer stored under an unchanged key changes",
      },
      {
        version: '+prove@9 1',
        hash: '5d09878f14ea232478d6bba888d28d4facaa9ba3c80450612387ecc048b33212',
        unchanged:
          'policy audit fixes (W12 item 80 (d): A1, A3, C1): a policy and the terms and Schemas it holds are frozen when it is made (`schemaFreeze.ts` also freezes the type side of every node it reaches), and its tables hold own names only; freezing changes no node, key or answer, and a policy that lost a restriction named `__proto__` now conjoins it, which gives its rules other keys',
      },
      {
        version: '+prove@9 1',
        hash: 'e6ba39fc5db575546e80b21a8198bcdc31b6635ebd3e7db919d755f1fbca9ec3',
        unchanged:
          'temporal audit fix (W12 item 80 (d): B4): an exploration reads each option once; nothing stored under this version is decided by it',
      },
      {
        version: '+prove@9 1',
        hash: '1ec7b6d03b78b23dfe0d13ef8ae62ad6b8875e9f5cdc2d5d6cefd5dad2b14e3e',
        unchanged:
          'history audit fixes (W12 item 80 (d): A2, B2, B5): a recording takes its arm from the dispatch that ran, `crossSegment` requires every pin the segment needs, and tables define own keys, so a name `__proto__` is kept where it was dropped; a history or carried value without that name is written as before',
      },
      {
        version: '+prove@9 1',
        hash: '7252cdf0900ff5d0c98c2099eb443677a94959ef2c22ec70c767fa6aa13841a9',
        unchanged:
          "Compile Round 2 confirm fixes (R2-1..R2-4): a keyed table rebuilt from rows reads their keys (`loweredKey.ts`), and the compiled step calls captured built-ins; the prover reaches these only through a keyed list's copy, and no solver encoding or checker rule changed",
      },
      {
        version: '+prove@9 1',
        hash: '714d714f5bcfe7e42142b53fc17ac133c723fb612256fd28f28c0715638823ab',
        unchanged:
          'a compiled `Machine.each` checks the row it starts from (`machineEachRow.ts` holds the one description the reference folds and `Compile` read): the folds evaluate and judge as they did, so no encoding or kept proof changed',
      },
      {
        version: '+prove@9 1',
        hash: '2cfccc29b2b9378f48e21270c3343c052cd8ad0e9a376c2445577b113921346c',
        unchanged:
          'the callers of evaluation run an Opaque through `ops/opaqueView.ts` and read a policy through `readerPolicy.ts`, split from `readerOptions.ts`; no goal, proof or checked term holds an Opaque, and the policies MetaKit makes answer as they did',
      },
      {
        version: '+prove@9 1',
        hash: 'e6506999e31ff261f9e430cbfca611988f6355a479610b30c302911ba1109ff0',
        unchanged:
          'a compiled read makes text well formed (`read`, `loweredBase.ts`), as evaluation does (#904): the prover reaches this module through a keyed list, and never calls `read`',
      },
      {
        version: '+prove@9 1',
        hash: '431cf2d86fa1e40ec9bde64cc76054a0a4249ea7f11581788be14dd2ec94187e',
        unchanged:
          "`Compile` ends each front with `Normalize.pass` (`frontOver.ts`), and its lowering no longer writes a literal `-0` or `undefined` canonically itself; the standard front holds that pass already, so it prints and answers as it did, and a front of a language's own is keyed by its passes",
      },
      {
        version: '+prove@9 1',
        hash: 'f8abe1dd4e16e76ea21f70ace45cc0365dc6d2d07eba5e88278b6d5a395edc9c',
        unchanged:
          'whether a check is only a length is asked through `isLengthCheck` (`passes/shapeSchema.ts`), the expression `ops/textChecks.ts` held itself, moved: every check answers as it did',
      },
      {
        version: '+prove@9 1',
        hash: '996f0ddc4e81f82ec84740ea990e5859c256dc095b36766e90291473f6e2a2c4',
        unchanged:
          'the encoders and decoders of a state and of one entry are functions of their own, in `historyEntryEncode.ts` and `historyEntryDecode.ts`, which a history calls (row 301): the same text moved, and test/history-pinned-encoding.test.ts pins the bytes, taken before the move',
      },
      {
        version: '+prove@9 1',
        hash: 'b349625778b27a7a44729f2f294b50209bed3fe6b48df9ec24f307a18184219e',
        unchanged:
          'EVALUATION_VERSION 9 (#926) is part of every kept proof`s key (`proofKey`), so each proof kept before is retired by it; this row`s code moved with the writers` plans, which keep the form of absence held, their Schema readings split onto a leaf (`writeHoldsShape.ts`), and the leaf a row`s field is put through (`putField.ts`)',
      },
      {
        version: '+prove@9 1',
        hash: '427cec21af33a9f97bcf649ec8ce5b5676d0a53673f128266e4282e21c641015',
        unchanged:
          'the codecs of a stored value are a module of their own, `historyValueCodec.ts`, and `absenceOf` and `readHeld` are imported from the leaves that define them (row 301): the same code, and test/history-pinned-encoding.test.ts pins the bytes',
      },
      {
        version: '+prove@9 1',
        hash: '95abba45b645b7e5213bf2203db76139dee35868835b94902469b33c29904231',
        unchanged:
          'a marker that is the whole value of a written secret is decoded where it was refused: a history that decoded before decodes alike',
      },
      {
        version: '+prove@9 1',
        hash: '1e7e0c84b5147020dd89232c605022fce7b61d92670f62913fc5fbf9225d10c5',
        unchanged:
          '#932: the code that moved is what a migration run stores (`storeTerm`), which a proof reaches only to replay a counterexample. A replay now stores a carried absence in the form its source held, one the target admits, and a proof reads every form as null, so its verdict and the counterexample it names are the ones kept',
      },
      {
        version: '+prove@9 1',
        hash: 'fab50a9a96e5d1219da328ffe2a7fc815c92f4405dfd609b640f08aec73b0011',
        unchanged:
          'an Opaque node says whether it gives a term or a stored state (row 303), and the logical domain has no arm for the deletion mark; the prover asks nothing of what an Opaque gives and refuses or widens each as before, and no kept goal or proof holds one',
      },
      {
        version: '+prove@9 1',
        hash: '2c437075a86093ae21aec6239de178ccffa9f42bea8877f25be6cf79aeb02691',
        unchanged:
          'a law`s run over sampled values counts the samples both sides answered (`comparedCases.ts`): a check of an operation, which no kept answer reads; the pairs reader`s version moved with it, in this closure',
      },
      {
        version: '+prove@9 1',
        hash: '09b2a5556017be3b7612cdaef36ec876aa0f9c4c612061413fe488fe9fabdb2b',
        unchanged:
          'assembly is split in two modules: `liveParts` reads what the Schemas owe, `assemble` (`transitionReassemble.ts`) composes a carried admission beside it; every record holds what it held, so no stored answer changes',
      },
      {
        version: '+prove@9 1',
        hash: '16436eb91441dcae30eba8ab43be8879bb0ae86d57128cf278be86ada2bee658',
        unchanged:
          'only how a built-in is captured at load changed: it is read then, in a call a bundler may drop',
      },
      {
        version: '+prove@9 1',
        hash: 'b0edc75cb4067fbfaf3666e22d79bafd6abf80861524bc90709395b8a3f99155',
        unchanged:
          'a keyed list built again from its rows keeps whether it is known whole, and a part-known one of another declaration is refused where it is written; the solver and the checker sample and replay whole lists only, and EVALUATION_VERSION 13 retires every proof kept before (`proofKey`)',
      },
      {
        version: '+prove@9 1',
        hash: 'f479c31e490dcb0070b9e2cc6dbaeeb00866ba99ecf664dae5179e0d61df520a',
        unchanged:
          'the foreign operations a term runs are found by one walk in `nodeReads.ts`: the solver does not ask it, and the replay asks it only to answer Unknown where an operation has no implementation, so no True, the one answer kept, is given or lost',
      },
      {
        version: '+prove@9 1',
        hash: 'b64878eec710b9abc8a096edc6f1a17d8c861b9814e836b8d7629a2530025514',
        unchanged:
          'the check that an opaque body wrote only the places it declares reads a list row by row: it runs in the body`s own step, whose answers are not kept; the prover reads no body',
      },
      {
        version: '+prove@9 1',
        hash: '4c05774612750c709429759c5701f816bb6d9b4bd58c65a6f1b8277d96786b25',
        unchanged:
          '`isOwnHold` asked what the lines around it settle and answered as they do (`replay.ts`), so every replay names the kind it named',
      },
      {
        version: '+prove@9 1',
        hash: 'e74b7fdb7067a8c89d87cc11db15c917dde9f8be153d253cdfcf35f5d2fcd6f0',
        unchanged:
          'the check that an opaque body wrote only the places it declares takes two lists of different kinds as changed whole: it runs in the body`s own step, whose answers are not kept; the prover reads no body',
      },
      {
        version: '+prove@9 1',
        hash: 'd851aa12bffcd481afbd16797a98c23f46e72460909bbb021361df9cb4fa8ccf',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '+prove@9 1',
        hash: '25c2d2fbc70c4f5250120a14edfe72a6c3b55ac29a83a0eb55eed024d9936397',
        unchanged:
          'the plan a stored state is held by is frozen where it is made (row 301): every write is held as it was',
      },
      {
        version: '+prove@9 1',
        hash: '67e2e8cbfe3c7bb2a257970bf0a6dff6ede4913f421dd01cd206b9d017e8620d',
        unchanged: 'The text of one refusal; every answer is the same.',
      },
      {
        version: '+prove@9 1',
        hash: 'dea5efc219ef2e3347bf14967a1ad4ef529be5a442dd85d25f0f5e99457085d2',
        unchanged:
          'historyMigrate.ts refuses a migrated command whose arm is no text without its value in the reason; the module is in the closure of prove.ts and no encoding, verdict or proof key reads it',
      },
      {
        version: '+prove@9 1',
        hash: 'f62b6692fd4388c34fe1a7aa8c93777c80b5ef05cae2f413420d1d702bc43d6f',
        unchanged:
          'a claim`s cases are counted for each of its parts (`comparedCases.ts`), and evidence is issued only for a claim so counted: what a check of an operation or a write reports, which no kept answer reads; the pairs reader`s version moved with it',
      },
      {
        version: '+prove@9 1',
        hash: '1f883c3a27b05438fc67ef102906f00e9e8c379533f7057991385baff3859b18',
        unchanged:
          'the solver refuses a number that may hold a fraction in one place and names the operator: only the reason of an `Unknown`, which is never kept, changed',
      },
      {
        version: '+prove@9 1',
        hash: '46cb2c8e60850da4071ca0aba39032420eab4dfb7219a215e5ef1ea5f013e7c9',
        unchanged:
          'Outside data is copied once by takeWire before a decoder reads it, so what a decoder, the evidence store and a history runner refuse changed; no obligation, solver encoding or verdict did. A proof kept before is read as absent, since it carries no key and no hash, and is worked out again',
      },
      {
        version: '+prove@9 1',
        hash: 'c7d313ec48419bfa035a78e9337612bbe448dbe02eab47f570d54a3222476cf6',
        unchanged:
          'a value is a keyed list only where this copy of the package made it (`loweredTable.ts`): a list made here is read, stored, hashed and answered as it was, and a value that only carries the mark is refused, where it was read by what it said of itself',
      },
      {
        version: '+prove@9 1',
        hash: '953b1638b8dc97b3e7dedf8578d2372383b73ce514421bf657475f248135748f',
        unchanged:
          'What a step stores for a null follows evaluation, whose version (14) every kept proof is keyed on; the solver encodings are as they were.',
      },
      {
        version: '+prove@9 1',
        hash: 'b26da7fe6084edafbaa6dbadb100a0c60979ae3429e06613f7d6e61be1f02a68',
        unchanged:
          "no answer changes: the standard checks are rebuilt over Effect's own constructors and compared with its revivers, `Match` is a `switch`, and the rest are pure annotations, which are comments",
      },
      {
        version: '+prove@9 1',
        hash: '374d24ff4c70b102cac41e52d8d39083fe5539e5c1372aebb4b558243d5e5e55',
        unchanged:
          'which index signatures a key falls under is asked of one leaf (indexSignatures.ts, #939), by the same call of Effect the walk and the copy made before; no encoding, verdict or proof key reads it',
      },
      {
        version: '+prove@9 1',
        hash: '15a78396ca41f6e793fb808f8bc5db9bb8f95cf81e2a5e28c90ed048ec8fadf1',
        unchanged:
          'the way in refuses what JSON cannot write (undefined, NaN, a hidden field, a hole); the JSON text a kept answer is read from has none of them',
      },
      {
        version: '+prove@9 1',
        hash: 'de31ef0177230092f0efb5152899da6903cf53f183483c9996bf46498021a1a6',
        unchanged:
          'A transition no longer carries a second, keyed-only copy of its hold plan, which nothing read; what a write stores is as it was.',
      },
      {
        version: '+prove@9 1',
        hash: '11e6c622a942fe1901ef374abd67d2920619b25fbe9620592d076fccc73a4c22',
        unchanged:
          'a function a caller wrote is handed copies of what it could change (`handedOver.ts`): one that changes nothing it is given answers as it did, and one that changes its argument is one no identity names, since its answers then hung on the calls before',
      },
      {
        version: '+prove@9 1',
        hash: 'ad97218c3301195b77c3c35973986bedd6ae1c03b69ade43a22f3c9d2af7e63e',
        unchanged:
          'a reader given no implementations reads the one empty table; what it answers is unchanged',
      },
      {
        version: '+prove@9 1',
        hash: '81315400a0929033cd1b569869a70e0c68d2cb0670757612737a16f4fb226277',
        unchanged:
          'Whether a value is an Option has a function of its own; what evaluation reads of one is as it was.',
      },
      {
        version: '+prove@9 1',
        hash: '10f4bf4830417cd76f91aa80dab21bf6eaf8f50e082aa38208e48cb92a89df61',
        unchanged:
          '`heldOption` stands in a module of its own, and is no export of `./build`: the function is as it was.',
      },
      {
        version: '+prove@9 1',
        hash: '92dae4d68f36815f955f5e7886b60706a3f8009d08bc49690b3ab46b1f1b6818',
        unchanged:
          'the leaf that names the signatures of a key (indexSignatures.ts) gives the declared field beside them as well, and no module asks it for that yet; signaturesOf answers as it did',
      },
      {
        version: '+prove@10 1',
        hash: 'e06bf2bbd939e18c6d70fa2b472a1ae734c68c478b1bc695c8bd98a5754681b8',
      },
      {
        version: '+prove@10 1',
        hash: '406b2eda787723c76667036760cf960ce3668735095ff92ca3a36df4901e442c',
        unchanged:
          'every reader asks a list of checks for a value where it asked one (`transition.accepts`): a transition made from Schemas alone holds the one check it held, lowered and asked as before, and one made from a loaded definition is keyed anew by its hash (`transition@7`)',
      },
      {
        version: '+prove@10 1',
        hash: '31a54e8bbbce6019460d29e0b21a1e5aa433f6e7e501a8f8aa781691a8ec2c4f',
        unchanged:
          'the domain leaves out a value its Schema refuses once a step has read it (covers); no checker decides otherwise, so a True kept under this version is claimed of fewer values and a False still names a step that is refused',
      },
      {
        version: '+prove@10 1',
        hash: '09a5eaf0cee5d55507c99dfe6324c6fcc72825011229a9b5e393f23ba5fbe9af',
        unchanged:
          '`wireRefused` is exported for `Artifact.decodeValue`; no artifact is written or read otherwise',
      },
      {
        version: '+prove@10 1',
        hash: '94b74afcc23f4a725786b5cf6ee369025839e2f78092c31ed5ebb16f376178d9',
        unchanged:
          'a table is walked by a loop and not a recursion; the order, the keys and the hashes it gives are the same',
      },
      {
        version: '+prove@10 1',
        hash: '6a244daacf3e4e84a92144c406b8aeedafadd0766af8dec8fc0e01f99f5a3dab',
        unchanged:
          'how a place is named moved to a leaf of its own (loweredStoredPlace.ts), which loweredPlaces gives on; the code is the same, so no kept proof changes',
      },
      {
        version: '+prove@10 1',
        hash: '088f1b7bdb56e7277efb30a75f404973609f6430e05acc935ccde97878356678',
        unchanged:
          'a tag of a definition or of a listed check is looked up among the names this version knows and refused otherwise: what MetaKit writes loads and answers as before',
      },
      {
        version: '+prove@10 1',
        hash: '6b4cf598c09aafe625e46a44d8841664af5b234600ea978693947273348dc839',
        unchanged:
          'a throw while a state is read is refused, and a carried place is found by one walk; both only where no Schema binds the root, which no stored or printed step has',
      },
      {
        version: '+prove@10 1',
        hash: 'f26ab7b6dc59b93af3929f6990cbb2e39503f077ce3ac45f982f7b9aa75b7b7d',
        unchanged:
          'a timeout and the limits a caller gives are asked whether they bound anything; a proof under a finite timeout is keyed and found as before, and only a finished proof is kept',
      },
      {
        version: '+prove@10 1',
        hash: 'cbdf12fcbf61b3ee0495e890990517e2e7ec5cc65357b880454e485bdb8c8b21',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. Only the answer for a record that spells Effect`s key moves, and every key that holds this version holds the evaluation version too (`proofKey`, `Target.identity`), which this commit raises',
      },
      {
        version: '+prove@10 1',
        hash: '817282e4e539a09ff7e7fc0e523130d11a9a8e0bc1eef64dba4ebf7b9101a9b0',
        unchanged:
          "a keyed list's row is written by its type side at every depth, so inside a keyed list in a keyed list a secret is written as its marker where it was in the clear, a value decoded from another form by its own value, and a number that is not finite as its token; an older text of the first two is refused; every other text is as it was",
      },
      {
        version: '+prove@10 1',
        hash: 'ab715f67428bd5cadc2845abdd08a051073455dd40ceae6acf358f749ecd4c16',
        unchanged:
          '`./build` exports three functions more, and `effectValue.ts` says what a `Cause` is: nothing this version stands for reads either',
      },
      {
        version: '+prove@10 1',
        hash: 'd767c6f74d48e0ffabab32c6c95f6ea2afd77bd111f7ab78e4fdf41e67affc87',
        unchanged:
          '`Keyed.fromTable` throws for a table a page keyed by a selector, and a reader of such a table says so (`bySelector`); the text of a selector is the same, with a narrower type: no other list or table is built, read, stored or answered otherwise',
      },
      {
        version: '+prove@10 1',
        hash: '4c775732f836812d4d33c7241aaa31670af236f0da9b3fc75e4a98bc1b4f1ea7',
        unchanged:
          'The rules and facts of one slice are put under it by `Node.inSlice`, with the forms `Node.prefix` gave them by default; a sum over patched rows reads its list as the patch does; `checkForms` takes the receiver`s form alone; a place a Suspend gives is read as what it gives. No encoding changed, and a lifted term, or one over a suspended Schema, has another hash',
      },
      {
        version: '+prove@10 1',
        hash: 'de5b0656eb3ec920c2d15cf7c479636d49931a8debd22b23180b724dbf594d54',
        unchanged:
          'a reader that was given a term reads its node only where this copy made the term (`nodeOf`), and throws for any other value: a term made here is read, prepared and answered as it was',
      },
      {
        version: '+prove@10 1',
        hash: 'c486384d7bf86bafdd5d47a6c9ec34d4ede115f36e919bec0bdb12b2d6e98569',
        unchanged:
          'what a journal gives out is read back first, and a step whose recorded command says otherwise than the decoded one is skipped: every text that was written is written and read as it was, and one that is refused now was refused when it was read',
      },
      {
        version: '+prove@10 1',
        hash: 'e4e1b6832237553d05d6aaf1b1bf18cea1db931fa1cfb5f22a1547c4f832beea',
        unchanged:
          'the state folded from the entry goes forward where the one the step gave can change, and a step runs on copies the record does not hold: a function that keeps nothing it was handed gives the answer it gave',
      },
      {
        version: '+prove@10 1',
        hash: '04494a51e6844ad5b4a3d900f1344ec2902e24a45f9063cbf21cdb9c2c1032f3',
        unchanged:
          'what a caller gives a journal is copied once (journalTake.ts): a value that answers the same at every reading is written, run and compared as it was',
      },
      {
        version: '+prove@10 1',
        hash: '3f719134c0bce5aaee494abcd7814d231cc85f66fd916698cda21c5d700e2455',
        unchanged: 'the type `ResolvedBudget` is exported: a word of the types, and no code',
      },
      {
        version: '+prove@11 1',
        hash: '62069e968b4792bd88713fedc845fdf6a7e6e678f8d35828b51a412d98ecf0b3',
      },
      {
        version: '+prove@11 1',
        hash: '7e571b6d254ef7664dcf6bfdfbc8aafb12b38a5287b334126d3a107362248b51',
        unchanged:
          'a step answer is compared by looking into it, never by a text; no lowering, printed text or hash changes',
      },
      {
        version: '+prove@12 1',
        hash: '13b58e16025c3f3860d563d339f6a64331e2eb9ac7b08a53d3be63746ba3f1a0',
      },
      {
        version: '+prove@12 1',
        hash: '344213f2f10cd751f0a8e05bc5884332860646c08a3862bb4b3a711c52648d8d',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: '+prove@12 1',
        hash: '0ff6ae857affb08d298c619ccfa3b94db220cc1ca3cfcc093b8a9132b2e096ed',
        unchanged:
          'the members of a set are sorted by one order (`nodeOrder.ts`) that also places times, zones, decimals, durations and bigints: the scalars, lists and records a literal or a solver model can hold sort as they did, so what this reader answers is unchanged, and evaluation has a version of its own for the rest; the question whether a Schema declares a set has another name, and the order of text a module of its own',
      },
      {
        version: '+prove@12 1',
        hash: '014b06c39da23d4492eaebfd2cec77aca82db4369ba8edf7247f6fb1ba1f270f',
        unchanged:
          'No encoding or check changed. The artifact decoder and the slots of a bundle ask whether the way to a field may find nothing apart from what the field holds; terms the decoder gives have the hashes they were sent with. A match by tags over a union that may be absent writes its tag with the literals alone, and `Rec.pick`, `Rec.omit` and `Rec.with` of a record that a step or a fold reads beneath a place that may hold none ask whether it is there, and of one in a case on its variant ask no longer: each such term has another hash, so an old key matches nothing. No other term changed',
      },
      {
        version: '+prove@12 1',
        hash: 'f9936aed06cccfb722377773b26324f5e84ca8946a5a25aeeb0397fc77df4621',
        unchanged:
          'the prover asks for the node of a term, which refuses one of another copy; a term of this copy gives the goals it gave',
      },
      {
        version: '+prove@12 1',
        hash: '8f5134cbf82b6bfea9ba53efde1e884ea4c8ae23393c6bb054ecea9083222cf4',
        unchanged:
          'a table of implementations and a rewrite policy are read only where MetaKit made them; under a made one a goal is settled as before',
      },
      {
        version: '+prove@12 1',
        hash: 'eea7ed3f9bda5d06781ff669da0b863028dac30609b5b8c67e33b6c0740a60a1',
        unchanged:
          '#948: a False names a record that holds nothing where its Schema requires one; only the witness a False reports changes, and only a True is kept, so no stored answer changes.',
      },
      {
        version: '+prove@12 1',
        hash: '466862980d5d7dbfb8faa40b54f8073dee648093177b38ac1f4504355bd785e9',
        unchanged:
          "a recorded set or map is written in the order of its members' own texts; what was recorded in another order is still read, verified and appended to",
      },
      {
        version: '+prove@13 1',
        hash: 'a91027496f33f89a0036a47257b2a60c419cbaa4f987b191f797bbb8f5ad7ddd',
      },
      {
        version: '+prove@13 1',
        hash: '966f43b523e59797e0e1259589f149a7366419142eaa9fac1ee8fd464cf3cc67',
        unchanged:
          '`sameCheck` knows a check again on a node with more checks; no reader this version stands for asks it. `sameValues` answers Same for Schemas that differ in words or in what their JSON Schema says, where it said Unknown: only a proof is kept, so every kept answer stands',
      },
      {
        version: '+prove@13 1',
        hash: 'e5f0b56bed3596815513a85472e3d9ee5a97e12bd732ff6e9c8a9459c8ac1d60',
        unchanged:
          "the answers of a check of a history's identity: `Unknown` names what has no hash on either side, and a state Schema with no hash is `Drifted`; no recorded text changes",
      },
      {
        version: '+prove@13 1',
        hash: '4e8c849fe93adcc19262642c6e8a640b6266a13988c9fabb896f0f4469848680',
        unchanged:
          'that this copy made a part is kept in a private field of the part and no longer in a map beside it, and a list of one member or a rewrite with nothing to change is no longer built twice: each answer is the same',
      },
      {
        version: '+prove@13 1',
        hash: '75e8abafe6877cdd3c9d896ab8d620b5433310fd429f861090af93f29dde7923',
        unchanged:
          'no answer changes: a list the platform module makes has a type of its own, and a step that threw on a set whose member is stored in another form now stores it, which no kept answer was made from',
      },
      {
        version: '+prove@13 1',
        hash: '95f07af2522b76976ad55f1af581e7b55e3c6cd8607dbc455fe038a766c8ea5e',
        unchanged:
          'no encoding or check changed: the test for a missing place moved from `ops/rec.ts` to `readsNone.ts`, and `readMayMiss` answers "may miss" where no Schema is known above a read, which the artifact decoder never meets; a combination of `For` over a tuple beneath a place that may hold none asks whether the tuple is there, so its term has another hash and an old key matches nothing; no other term changed',
      },
      {
        version: '+prove@13 1',
        hash: 'e5bb1376a27a8f12d508f7cd116dddd69ccb228b9bc36ad775ad69da96a452a1',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      {
        version: '+prove@13 1',
        hash: '9b1c86eb808e204dcac0e1ba616c1b4993af2783e92c94fb7d4599e2df91ff99',
        unchanged:
          'a history and a journal come in through `takeWire` (`historyTake.ts`), which bounds and copies what is read before its Schema; no solver encoding reads a history',
      },
      // whether an operand fits its operation’s argument was yes for a check of payload Infinity beside
      // -Infinity, for 0 beside -0, and for one filter with no representation on two Schemas whose
      // annotations differ; it is no. A definition loaded and assembled beside a wider Schema is
      // refused, where it was answered from the wider one alone. That a kept proof rests on either is by
      // reading: none was built
      {
        version: '+prove@14 1',
        hash: 'a341a25dfd8ecc4ce616975091afd7e6106f25d1a9165b703e8a920dbf83aa7e',
      },
      {
        version: '+prove@14 1',
        hash: 'b2026b2982110558c2443936a0d40836efa0cebc3ec2e20d811e962b8f471de8',
        unchanged:
          'a Schema whose suspend names a domain of its own has another hash, and so another key; every other key is as it was, and no release has kept a proof under +prove@13',
      },
      {
        version: '+prove@15 1',
        hash: '84a865495381de927353a328e86acdc8c7dbe28d7ba45b28bb47992c1318413c',
      },
      {
        version: '+prove@15 1',
        hash: '04076ad94291b021a9e53b8ee1dc247fb40a883834f6fdaf57da1f7e47586b9b',
        unchanged:
          'nothing here evaluates an expression: the change is in how a history and a journal write a value as JSON and read it back',
      },
      {
        version: '+prove@15 1',
        hash: 'd28d79e401cb10df3d59b7ec8d917aad8872fa199c5db6e76a4f588873fdeccf',
        unchanged:
          'concrete write checks now distinguish a literal star from its siblings. Opaque bodies have no stored lowering or proof, and the literal prefix tests for narrowing and change plans retain their answers.',
      },
      {
        version: '+prove@15 1',
        hash: '06563d70dca98f1c678c58bf1cc97a9ef91237d4b354dc8c20c65c5a22c4321c',
        unchanged:
          'a fold reads related rows under the symbol of its relation, not under a text key made of the name: the solver is given the same problem, the facts kept for a relation are kept by its digest or not at all, and the evaluation version is part of every kept key',
      },
      {
        version: '+prove@15 1',
        hash: '3db8105c399198e25145c665afc1eacd12ea3054857dfde16ac6ee92cbaa6b56',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: '09334a806db3511ea6595d8fcbb79cfe5411e408600f13f99df7c2b0711a7ab2',
        unchanged:
          'Machine construction shares the ancestor walk. Preservation and entry select the same list checks as before, and no solver encoding or checker changed.',
      },
      {
        version: '+prove@15 1',
        hash: '4c396c3e85904b6ed7fad026f4ed9d19130e6f37dbcc149f939d456375b943bd',
        unchanged:
          'History and Journal now own runner answers at verification. The prover imports history code but does not call either verifier to compute or check a proof.',
      },
      {
        version: '+prove@15 1',
        hash: 'a3b9d2d7317b54a56ebd8d23540e77bfc9f7942aee42923154cbb208ce244da2',
        unchanged:
          'The proof checker does not compare histories or take runner lists. Only verification now projects each item as it is read and ranks differences ahead of unread values.',
      },
      {
        version: '+prove@15 1',
        hash: 'b1188077098fe4e8894acf6e0e5a698fcc679179c993724d4f1b3a9b51b1cda4',
        unchanged:
          'The prover still treats opaque bodies as unknown. The result descriptor preserves the kind used in node keys.',
      },
      {
        version: '+prove@15 1',
        hash: 'c2e8c67220b2dbd7e6410d16ed7b540543a78c73c1b8ba38d2e78edae1f9b962',
        unchanged:
          'History lends independent state and command snapshots to a prepared runner. Proof checking does not invoke a history runner or change the commands a proof names.',
      },
      {
        version: '+prove@15 1',
        hash: 'f4fdad2f412f793de56584b4e6f256eca34a682df50909585565d2ece6f9627c',
        unchanged:
          'Scale and rounding checks apply before a numeric term exists. The solver still receives the same operands, modes and scale factors.',
      },
      {
        version: '+prove@15 1',
        hash: 'b030f7758ec2e5b761be9838287a3cf19970aa1f38bc2c792e5fd11672c718c8',
        unchanged:
          'Temporal now propagates a host failure from bounded exploration or witness replay. Proof search and the interpretation of its solver answers are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: '3eaaf8c89291dc394450c3d8aa8dd4cb4f5423f950d9d6fbf230f8397b083aa2',
        unchanged:
          'Decoder option keys and a typed overload leave the prover and its answers unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: 'da94781b7edc86b306854cc7c24d79f05b122eab8a7fb3ab75977661425a9742',
        unchanged:
          'A made goal has one frozen node. Using it for both checking and replay leaves proofs of those terms unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: '1cf0517ab1fbd60d20daf0c49a33bd4e2ce8c1f2c98071f669e9b2d12377a7e0',
        unchanged:
          'Artifact decoders validate captured counts inside their Effect again. No proof rule or valid proof input changes.',
      },
      {
        version: '+prove@15 1',
        hash: 'd9029aa488eaf7f26f6d9b1d61f4653cce8a9d0e4c64725f719f36ae32168114',
        unchanged:
          'Bundle requests capture profile fields before execution. The proof language and rules are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: 'a42c219d56ae9c74171bf7dea3002a16e1b525da2f3d4c6751b968340f4c0011',
        unchanged: 'Artifact request capture changes no proof inputs, rules or verdicts.',
      },
      {
        version: '+prove@15 1',
        hash: 'bcf18faa033b807a43815551990eb49ceb082317e3c50b7bf9539c557153b4da',
        unchanged:
          'The four key readers share scalarKey. The prover and the equality classes of admissible keys stay the same.',
      },
      {
        version: '+prove@15 1',
        hash: '970ed4ed9997e922747463b50a142a49e97bd63de78b84b917fa440ed57fa6d1',
        unchanged:
          'The prover emits the same obligations. The evaluation version separates proofs about the old reader.',
      },
      {
        version: '+prove@15 1',
        hash: 'd21ad9e66d6d58880c593550e2add5c86237c087f2c74066be58fb0379d05f26',
        unchanged: 'The scalar key code moved without changing equality or its proof obligations.',
      },
      {
        version: '+prove@15 1',
        hash: '527908e901ff5ec6e995080ba4d370cae6b5e7df9b42a74ae13ec381fe5fc9c8',
        unchanged: 'The scalar key reader moved without changing equality or proof obligations.',
      },
      {
        version: '+prove@15 1',
        hash: '324bd527ecd6ab192780b8d8820232c6a762da003c5cbb2911d0263a519177c8',
        unchanged:
          'The list constructor now requires the existing completeness bit. Indexing and proof premises stay the same.',
      },
      {
        version: '+prove@15 1',
        hash: '4703efe1af76c6f51597accfb0c08d1e0443ad6a962c2e05e93b3093cea4ab6c',
        unchanged:
          'Journal option names are type-only additions to the shared reader. Proof inputs are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: '21b42011376a4c6f7c9064974eb7581dfc95fa882a0981d75020ac76f5eda32b',
        unchanged:
          'Temporal execution reads only the same authenticated implementation table. The proof and search semantics for a supplied table are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: '965ab61393bd5b787e8eaffb6d70ea8c23b87b8cab9c29e07d481c4ec8ba6cab',
        unchanged:
          'The same page selectors and held lists are distinguished by the reader kind. No proof or finite-domain rule changes.',
      },
      {
        version: '+prove@15 1',
        hash: '982f9556323c144fcf44829b3a6b3c7e85b6aa1fd0ff189e4a3b605c68ae1029',
        unchanged:
          'The proof closure includes command migration. Capturing commands before running their upcasts changes no solver input or verdict.',
      },
      {
        version: '+prove@15 1',
        hash: 'f3a2a45e7401f317b1802f62b9e620e01f92eeae6d76a442d1a0821b6b4f4dd7',
        unchanged:
          'Capturing journal requests and sharing signature types changes no proof obligation or solver input.',
      },
      {
        version: '+prove@15 1',
        hash: '7a730ca92d080b220810bb338da26e96d8fd33a062b2615745fbb27e6f6bb376',
        unchanged:
          'Table makers only control the trust of constructed values. No proof rule or admitted key changes.',
      },
      {
        version: '+prove@15 1',
        hash: '6fae43158a00eebee8be12af3577bf8ae1b4eb6fbb506315d872e616dc2417a1',
        unchanged:
          'The table builder captures row positions at JavaScript ingress. The prover reads the same list and proof terms.',
      },
      {
        version: '+prove@15 1',
        hash: '74cb5df77f32f67e1d4c7e48a72fba54d72fd0478cb9803c34365dfd045568f1',
        unchanged:
          'Evaluation version 22 retires proofs made before selector matching distinguished field names from shapes. No solver rule changes.',
      },
      {
        version: '+prove@15 1',
        hash: 'd19ed0bc8f588cc40c31daed73a2004271c0300dc41c40725e97e4e12e8792b5',
        unchanged:
          'The same declared key parts in the same order reach proofs. Capturing the page selector changes no solver input.',
      },
      {
        version: '+prove@15 1',
        hash: '546fbe6a8366ae19407ed5ec84798c45476da3d4a85b3436d0a99d0bc930f25f',
        unchanged:
          'The solver receives the same obligations. Evaluation version 23 separates cached proofs about list reads.',
      },
      {
        version: '+prove@15 1',
        hash: '7523b9759bca8f5b69e52d824444cee61457fdc60a2dc4f084d42d7399160d98',
        unchanged:
          'The solver still tests membership against the same literal candidates. Evaluation version 24 separates cached proofs.',
      },
      {
        version: '+prove@15 1',
        hash: 'df729ebce2c3115032ed15a4ce5348a6b43c6a1bd5b9a7a3645eda57511373c4',
        unchanged:
          'The set rules still apply to the same scalar domain. Evaluation version 25 distinguishes the new in-memory list inputs.',
      },
      {
        version: '+prove@15 1',
        hash: '6cfdf19e8f170040a37d06c53a2afe6db442d492102a8d029e2ece7361792337',
        unchanged:
          'Only the dependency on the page refusal class moved. Solver obligations are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: 'ed9a2a0af683d239beaa5a8bab68fe600a81f5ec1adfdb7096d4baca5e9f00de',
        unchanged:
          'Only the runtime reads field lists from tables. The solver still receives the same declared fields and the evaluation key separates earlier answers.',
      },
      {
        version: '+prove@15 1',
        hash: '7514e4f861fd75a6a5805969d80545a3452f578aa25bd6bb206b19ca253a303f',
        unchanged:
          'The solver has no entry indexes. The evaluation key separates answers for inputs with explicit keys.',
      },
      {
        version: '+prove@15 1',
        hash: 'e1dd7dc9a808a6d970d53d0a629dc657c1f977535f807a2c65f2de4265b23b26',
        unchanged:
          'Only lowered page holds and observed writes consult the index predicate. Neither participates in a proof.',
      },
      {
        version: '+prove@15 1',
        hash: 'b2ae917e4793b48f42148322568210b6461e957f48f6b9cbe25afc5b7bfa0649',
        unchanged:
          'Append still refuses repeated keys at the operation. The premise that a successful append preserves distinct keys stays valid.',
      },
      {
        version: '+prove@15 1',
        hash: '3c76bfc013f3e393fc870353a0be1c46cad830762913fa5b330ccfafceaf64e0',
        unchanged:
          'Replacement still refuses a duplicate key at the operator, so proofs use the same distinctness premise.',
      },
      {
        version: '+prove@15 1',
        hash: '3aecd1a7028153eac3462181e94a9e63eda310a4928836ec8513dac4f4f638a7',
        unchanged:
          'The move fallback preserves all rows and their keys. The prover still reasons over the same row permutation.',
      },
      {
        version: '+prove@15 1',
        hash: '61fae3e74e8c779b490f6868fe2479b7bf4493faab60bef0b922e42b911189eb',
        unchanged:
          'The shared list check changes only the handling of unrecognized table marks by a page runtime. The prover uses the same field meanings.',
      },
      {
        version: '+prove@15 1',
        hash: '4d5426f8f8e328fd8bb7a5c8e6fbefdd7f4fce2e2287290dffabbb6b4a149078',
        unchanged:
          'A literal still supplies the same node and value to the solver. Only the route to the constructor changed.',
      },
      {
        version: '+prove@15 1',
        hash: '96b50668b0326260cd355f76c544c53d3582cb4bd9cfc11f737cf1f86e915f85',
        unchanged:
          'The shared fold result preserves the existing evaluation rules. No formula or admission changed.',
      },
      {
        version: '+prove@15 1',
        hash: '79c1c5b1295f3c3ea8478ba0991f2b321be66fb87241b257499f5b8f2f581963',
        unchanged:
          'The partial-list guard moved between page runtime modules. No proof rule or model changed.',
      },
      {
        version: '+prove@15 1',
        hash: 'a76614593d6f2ba219144e6fedfde416c4320eeb9d6c6df2c4c75998944fad58',
        unchanged:
          'The partial-list predicate is unchanged. A pinned lookup judges the same supplied row, and absent keys remain unknown.',
      },
      {
        version: '+prove@15 1',
        hash: '3a029321feb37f067e893b4800c89e338306c5dcf0d8f73777db0843a5427243',
        unchanged:
          'The evaluator now tracks the fold implementations called through nodes. Its version invalidates dependent proofs. The solver has the same rules.',
      },
      {
        version: '+prove@15 1',
        hash: 'c6c613fefd9b60c107fa12e3b021a417400997fac8342f70c0b4c73ed41691fa',
        unchanged:
          'Literal list lowering already distinguishes lists from records. The evaluation key covers the shared record classifier. No solver encoding changed.',
      },
      {
        version: '+prove@15 1',
        hash: 'c2301a565d5fe21fc1167af56d4d4a73072a39e63c01275d1bde5153e30668de',
        unchanged:
          'A literal and a general wrapper keep the same term key. The proof encoding and evaluation of terms are unchanged.',
      },
      {
        version: '+prove@15 1',
        hash: '63abfc461cf0f14243842b6ff947c3b41b682d3ec3e64db33bab2a2e0f6eb7c8',
        unchanged:
          'Fixed-scale codecs call the BigDecimal arm directly with the same normalized scale. They produce the same units and refusals. No solver rule changed.',
      },
      {
        version: '+prove@16 1',
        hash: 'c4551b33843d01dce9daaf83729bf28146f8815b47b97926103e493485473681',
      },
      {
        version: '+prove@17 1',
        hash: 'da0c3b56924484405922e00bb331482397191f5e579ef3f25dcca24c02c71eda',
      },
      {
        version: '+prove@17 1',
        hash: '72609430b5d98880919d600dda45d91fce3b14b224638c1b398ee41a09558b09',
        unchanged:
          'Only history decoding moved. Proof goals, their ordering and the replay checks on a verdict are unchanged.',
      },
      {
        version: '+prove@17 1',
        hash: '4863f548b73e9b9cb0ffa4a5200976ee432b9b2b3f4c118a58df5291fd62988a',
        unchanged:
          'The proof rules and goal ordering are unchanged. Literal checks consult the same writer as evaluation, whose version covers destination conversion.',
      },
      {
        version: '+prove@18 1',
        hash: '5b0a35ac1f233e9e54bd862e21835bcd0421efa592b908112e065e32558ec83f',
      },
      {
        version: '+prove@18 1',
        hash: 'aa58e82cb0c383b34f3938b6092fc257a272afc0f25f37e1a9d40ac29d54aa76',
        unchanged:
          'The lift precomputes the previous outer Option fallback. No stage, destination plan or proof goal changes.',
      },
      {
        version: '+prove@18 1',
        hash: 'e8f3f6b7ce08cd08a28a4dee31c9fa882430477a7c9e00e05b6d3caa12792c91',
        unchanged:
          'The changed replay of a list term is keyed by evaluation 35. No assumption, proof rule or solver encoding changes.',
      },
      {
        version: '+prove@18 1',
        hash: 'a5b312c30254ba0dd5f864b04e43614120c7be2d9c3efc70e8c14070e330ed9e',
        unchanged:
          'The projection affects the replay of a write under evaluation 36. Solver clauses and checked proof obligations are unchanged.',
      },
      {
        version: '+prove@18 1',
        hash: 'bdd0e1192ad7ab966fe22230bd6e7771ceeed729f5badd777a05da57f9d113ea',
        unchanged:
          'Evaluation 37 keys the replay of nested lists. No solver clauses or proof obligations changed.',
      },
      {
        version: '+prove@18 1',
        hash: '0f9e6f0c67f9f4aef66e28fb1a27d86d897245bb6877e53e14f6d2291f61435b',
        unchanged:
          'Evaluation 38 invalidates prior outcomes for record writes and variant checks. No solver rule changed.',
      },
      {
        version: '+prove@18 1',
        hash: '0c67b07c72461c6380da20c19a95296dda87781a812274c44a054ff2b747d830',
        unchanged:
          'Evaluation 39 keys the new path binding and Option observation. No rule for deriving a proof changed.',
      },
      {
        version: '+prove@18 1',
        hash: '51cd5dfd680327d36fc2de7a9737e59c623301fe6ffbd747b8467cde0aa6dea7',
        unchanged:
          'Evaluation 41 keys the newly described places. No entailment or replay rule changed.',
      },
      {
        version: '+prove@19 1',
        hash: 'd84e2690161ef710d05da161bc2cc401673987bb43f83ccf4c9bc4c50dd25448',
      },
      {
        version: '+prove@20 1',
        hash: '76bfce622f9d858e26ed7ac274c55c96e75c438a5dd35ebd744a81325ae22d75',
      },
      {
        version: '+prove@21 1',
        hash: 'dc7756e08dd63bd53ea53949621c636ab80bbe0fe8853de27bb2302a7315de9c',
      },
      {
        version: '+prove@21 1',
        hash: '18a1b7b25ed3b1deffb1eccd97aadcb86157dd05aea654f83972be02c71a2b17',
        unchanged:
          'The solver representation is unchanged. Evaluation 45 covers the changed replay of a list edit.',
      },
      {
        version: '+prove@21 1',
        hash: 'efcfa32638ebecec4ccfd8d03deb731bdc6d8d80869bbf224a8b7a725bd3becb',
        unchanged:
          'The solver representation is unchanged. Evaluation 46 covers the changed replay of a child row edit.',
      },
      {
        version: '+prove@21 1',
        hash: '080364781422bdc2f573c52d69ee3a4f5ed5c4f03b0ea33d39b0bd6a2a524c12',
        unchanged:
          'No solver rule changes. Evaluation 48 keys the shared declaration checks used in replay.',
      },
      {
        version: '+prove@22 1',
        hash: '2daf9127bd5c7bcf77b41e4333fec7445777b0a0e8a4bf5864d09672caad6b50',
      },
      {
        version: '+prove@23 1',
        hash: '5df48cfaea5f76b95e0cfbed49f8ba57a90a904eb428e34d04742dfa5c1bc9fb',
      },
      {
        version: '+prove@23 1',
        hash: '26c731a1428bd4b2832442f77ec1955a135c5f1f7440dce5f2c74505362ca87e',
        unchanged:
          'Each nonempty table supplies the same snapshot frame as before. The empty table has no implementation that could observe a frame. Only the module retaining its constructor changes.',
      },
      {
        version: '+prove@23 1',
        hash: '16871004462278d5e163e19da645174a3d6ebfbadb9fbebed589dfb7f32b0dac',
        unchanged:
          'a loadable definition writes the scalars JSON does not carry as tagged records and reads them back (writtenCheck.ts, listedChecks.ts), so the check that is loaded is the check that was written; a recorded check is hashed as the same records',
      },
      {
        version: '+prove@23 1',
        hash: 'ffc2f20d825a9d351588921f257b2479d85aaadbc3f994306e82bfa8573d3a59',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: the change is in what a history and a journal hold in the place of a secret, and in which values and Schemas they refuse to write',
      },
      {
        version: '+prove@24 1',
        hash: '94c3522c9eba07c2ccc6f3b3b12fb46771d5a58c5dac40d9c7e3ad474e5290a4',
      },
      {
        version: '+prove@25 1',
        hash: '5acecea39ac5c09f5218fdfed5f9deb6da655f4387a98a485eeaf9f497b63198',
      },
      {
        version: '+prove@26 1',
        hash: '32a74b4c826ec148d3cae8c030170d024ac9360a6233a39e64bd8e1494da700b',
      },
      {
        version: '+prove@26 1',
        hash: '021cb0cbf32c24efa42a54cf5cccfe5b2736ef4f6caaf87e88180a77bbe91896',
        unchanged:
          'a machine and a lifted child are recorded as made with their placements (machineMade.ts), and a copy of one is refused where it is placed: a term, a step and a proof of what is taken read as they did',
      },
      {
        version: '+prove@27 1',
        hash: '681a7a6f5fb5bf135c5aa4dd603d6b5216a4a29846454d439813b5bf84c38319',
      },
      {
        version: '+prove@27 1',
        hash: 'aea4043d6ce5c841631fd6711c6f5d0293d06907ef775d329cfdf1dc10e4bc66',
        unchanged:
          'what For, Kit and Machine.states made is asked of the record and not of a mark (#958), and For.table holds a copy of its list: what is taken reads as it did',
      },
      {
        version: '+prove@27 1',
        hash: '4c56052ff524088f6bc71fe3aad255513297f093bc8a1e05d2c6c97e43c89596',
        unchanged:
          '`arr.at`, `arr.count` and `arr.isEmpty` read a list by its positions, and the judge no longer refuses a fold for a row it does not read. Those answers move only over a value holding a row no reader converts, which `covers` excludes from every claim. The encodings are unchanged, and `proofKey` carries evaluation 52.',
      },
      {
        version: '+prove@27 1',
        hash: 'dfdb347ef45fd1b6c6607e4387832661234ecaff2c4c626bf25535a3347d9866',
        unchanged:
          'a kept pipeline prepares a mapped row for its receiver (metakit/kept@2, in hash.ts and the kept modules): the solver encodings and the checker read none of it',
      },
      {
        version: '+prove@27 1',
        hash: '816c4ca6d19ab939610de96bdb5ee738381ed900e7b33050baa24db3efbae470',
        unchanged:
          'a fingerprint takes a collection`s identity from its factory (collectionOrigin.ts, schemaInterface.ts): the solver encodings and the checker decide as they did',
      },
      {
        version: '+prove@27 1',
        hash: 'e061159168b95243e38257f4ebcc5315c7699af68e500bf0b95b0e1401b7bfb0',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: `stepObserved` answers as it did, and a history or a page takes the result of the one run it made',
      },
      {
        version: '+prove@27 1',
        hash: 'c79d6999dad05ec9f68c9eeeeb04327bcfcdc47310c4cbb88df990ae09f42d6f',
        unchanged: 'what an exploration may be narrowed by is typed by its arm: no answer moves',
      },
      {
        version: '+prove@27 1',
        hash: 'a5cefb82699fed369795d5b9052ee4d87bacc003c6b83242d7dcd916064f06e1',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a verification also asks which definitions its runner was made from',
      },
      {
        version: '+prove@28 1',
        hash: '623fff698e8f2bde1987614917d8364cf7d1a6c8f47702326b047f43f7d4b694',
      },
      {
        version: '+prove@28 1',
        hash: '01f9e24f19cfffc8b10d08f9ab64a67aeeeabbc97e9f7c164384ce1ce0283607',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a replay and a verification apply the writes of a history that name a secret in another way',
      },
      {
        version: '+prove@28 1',
        hash: '6bcd89d8b82bdcffba8b342aec4f1a591497585668ce7f62ab7c054c069541c5',
        unchanged:
          'Machine.make refuses one more definition; a machine that is made is proved as before',
      },
      {
        version: '+prove@29 1',
        hash: 'aafa12800e886d34b59c64d21bcc28e126912fed9a5c700990b46f6966a505c5',
      },
      {
        version: '+prove@29 1',
        hash: '083f68bac8442b65a080f7264b476c73df86a949c441cdce4d36eb0aa5e22e92',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: the change is in the text of a null and an undefined under a Schema that takes both',
      },
      {
        version: '+prove@29 1',
        hash: '6eba7b1e5a313a76b58ac5267bba9b4d6b3e93c8e3e778a1f634935ae1369524',
        unchanged:
          'no operator evaluates otherwise; each says as data which operands it refuses, and the readers take the operators they listed',
      },
      {
        version: '+prove@29 1',
        hash: 'f8fce989eeb7ce6d626e8b83fa7d292cf05c68961a71ef0ef4df1d4f5e054742',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: the change is in how a verification compares a recorded secret with an answered one',
      },
      {
        version: '+prove@29 1',
        hash: '63b6138638d0e56ac5eb1c0aeadf4f3b16e78cbc0470b98fa02d6a058828f44c',
        unchanged: 'the step it replays gained an exported function and answers as before',
      },
      {
        version: '+prove@30 1',
        hash: '5144a239dc2859b37c306783191a04af159bfb7110517a4b6fc1e95fd120ef11',
      },
      {
        version: '+prove@30 1',
        hash: 'd96400d76cb51817489e3a1c3a94a0bcfd223900d6db551774eb728be856527f',
        unchanged:
          "a name of a path's own is refused where a term is built, and `Path.at` builds the path the accessor builds: every term that was right is the same term, with the same answers",
      },
      {
        version: '+prove@30 1',
        hash: 'bafb62f0f6e4704d2d6f131bd8d9a194bae6cd662bd2843cf8cbef1935a1befd',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a verification says why its history cannot be stored',
      },
      {
        version: '+prove@30 1',
        hash: '8a87cf2b65819fd7248f990d0b974f34f984023d124c61aa565ecbe7088c9a66',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a write read back from a text says where its secret was, and what builds a state still leaves it absent',
      },
      {
        version: '+prove@30 1',
        hash: 'fa596c188aec5474dbb337982bdae4975b4ec5e4a99b51db0065a6a848c9e011',
        unchanged:
          'a write of a record with an index signature is answered Unknown where its keys can be ones the place does not declare, before and after: no answer is read from which keys the write leaves out',
      },
      {
        version: '+prove@30 1',
        hash: 'a171a8741fa044e2ce4df93818e2b54c05bfce0902e2fb35bd9be2318833f13d',
        unchanged:
          'The path read moved whole from `ops/eval.ts` to a leaf, `pathRead.ts`, so that a definition reads a value it is given as evaluation does (#963); each read gives what it gave.',
      },
      {
        version: '+prove@30 1',
        hash: '6221cc98e67a5782d51be2ff17340e2d91f56f941e59082220bf498b0e837fbe',
        unchanged:
          'only what an explanation shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '+prove@30 1',
        hash: '5ade543d690ec7831d6c118dc14e3c0ba6785ab959ae468abd3180c6cded7c77',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a text now says when it may hold a null or an undefined as an envelope, and one of the format before is read as it was',
      },
      {
        version: '+prove@31 1',
        hash: 'ffad87379cf2d561659b7d59a913b308fbb468d8169010bc90260c5c8f53023b',
      },
      {
        version: '+prove@31 1',
        hash: '081e2da2aea1e1edc6afd2a54149c981845b943eeead1804d93506eed34445df',
        unchanged:
          'two copies of the forms of wholeCheckForms.ts became reads of it, and no answer changed',
      },
      {
        version: '+prove@31 1',
        hash: '7788fba64348c83fbb38e3fc8c1cedfb8128de62b224035d3eb5f61159d8ca1d',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a replay asks once, and not twice, whether a write holds a secret that has no content',
      },
      {
        version: '+prove@31 1',
        hash: '5eca49d091096bc14c63e43f5907637f4dbf7764d954f0bbee02384d34fbdb40',
        unchanged: 'no proof asks the codec of a history',
      },
      {
        version: '+prove@31 1',
        hash: 'c2083f19c3a2d1f8ac06b4aafddf1c53caea448a524518182e91f85c40f56109',
        unchanged:
          'a predicate over terms that only SQL lowering asked is deleted from ops/integerTerm.ts; the prover reads isIntegerTerm and isAlwaysInteger, which stay as they were',
      },
      {
        version: '+prove@31 1',
        hash: 'c6ff27a9af7569a4f7d09053c51c5fa669d2928af20b5e4863d355ce15145a14',
        unchanged:
          'nothing here evaluates an expression or encodes one for the solver: a text of an older format is refused where it holds what that format cannot write',
      },
      {
        version: '+prove@31 1',
        hash: '601a1650e25e5fdceb0cea1c2d322eefdc7464bcf139dcee578fca63d4d9601f',
        unchanged:
          'the reference runner of a history names the version of evaluation in its target; a proof names that version itself and does not ask the target',
      },
      {
        version: '+prove@31 1',
        hash: '3486b0866083f6aaaaabc391f2e10f5c35fbac6fdcbcb884fa03d6f5665bf22b',
        unchanged:
          'only what an explanation or a printer shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '+prove@31 1',
        hash: 'b3c7f8aa0b4888c5e6f9a63364ae612f6cf142b1292d2df3676e93e16e1d7bfe',
        unchanged:
          'the reasons a step refuses for are written once, in stepWhy.ts: each is given where it was, with what it carried',
      },
      {
        version: '+prove@31 1',
        hash: '98d0ed2cb61a1b9de2449b87f939bb10c848d236ae6c111f0e3af1e73da04a5b',
        unchanged:
          'types alone change: what is placed under a path is compared with what the path reads, and the code that runs is the same',
      },
      {
        version: '+prove@32 1',
        hash: '214cbe90b446d34067ce2c54ff13865e46bc4eabf0253b41bc453f24691971ff',
      },
      {
        version: '+prove@32 1',
        hash: '9acf338d019c0a283fbc50f271854eb65a6271ff39eddc2d84c161dd1d8007cc',
        unchanged:
          'a literal is made of a copy with the same own properties as the value given, so a value that holds still gives the same literal, term and hash; only one that answers otherwise when read again is told apart',
      },
      {
        version: '+prove@32 1',
        hash: 'b6e6e6015a2b623c5f1d75310375af3551cdc901c1991bd34a0e44bcb3d8f553',
        unchanged:
          'A source of facts asks who made the node it is given where it takes it, and the state it builds no longer asks. Every node the prover gives is one this copy made.',
      },
      {
        version: '+prove@32 1',
        hash: '535319d51fee103cc05e52ebdc4f976c7ad910887b3dee0bcfb7c88480e3bd3f',
        unchanged:
          'one function moves from ops/arrIndex to ops/core with its text as it was, and its callers import it from there: every term, statement and hash is made as before',
      },
      {
        version: '+prove@33 1',
        hash: 'de301b36375edbb47601b6be50fe427200f8bd77664f2c4695baf6c4a093ef12',
      },
      {
        version: '+prove@33 1',
        hash: '85e1172ea41814f843b35e5bdb398750ff7d86410a1af858710912758919f80b',
        unchanged:
          'No encoding moves: a kept proof is keyed by evaluation 58 too, and what the prover asks of the reads of a term (readsOfTerm) is answered as it was, by functions the judge now shares.',
      },
      {
        version: '+prove@33 1',
        hash: 'f0c1e428e29a2beba3f561da96f05f396fc863deb23f9a74165d851a542f1be7',
        unchanged:
          'Which refusal shows that a step does not begin where its contract says is read from the claims table, where `implements.ts` listed the same four. No encoding and no answer changes.',
      },
      {
        version: '+prove@33 1',
        hash: '37f9886bda0779209dd94599b037369051a9eabec681034728d914e89dbcdeb6',
        unchanged:
          'a key that holds still has the text it had: its copy has the same parts, asked the same question. Only a key that answers otherwise when read again, which now has the text it was admitted as, and one that holds itself, which was followed for ever or refused by its Schema, are told apart',
      },
      {
        version: '+prove@33 1',
        hash: 'd0137a9b72b57bcd00c33c4a62c2097de52a968dc032574c5c9d3784aa8b6c2e',
        unchanged:
          'No encoding moves: a kept proof is keyed by evaluation 59 too, and no fold with a custom operation is encoded.',
      },
      {
        version: '+prove@33 1',
        hash: '2b379406d2f73be34bcfc85b52a726169d77496c308d3500dc32bb36a795256f',
        unchanged:
          'types alone change: the place a child machine is lifted to is inferred from its path alone, and the code that runs is the same',
      },
      {
        version: '+prove@34 1',
        hash: 'e1db34eb667d0640cb433baa285c62f2d5c2788f28cec79ba60b8e16990a3678',
      },
      {
        version: '+prove@35 1',
        hash: 'bf4a46762322d1b9c1ec74b00a8cc0704504e4d13c2444a3b88fe690d410e6a3',
      },
      {
        version: '+prove@35 1',
        hash: 'e5af178b008cf60704423915b80bf7179aeddcc3e6485e31a6f73ecebadec5b7',
        unchanged:
          'The same list edits preserve an element type in ops/arr.ts. loweredScreen.ts traverses array items through listRows in the same order, under the same screens.',
      },
      {
        version: '+prove@35 1',
        hash: 'a668d3b64af5fc3ab0b73f0850e6ae50f199bc280f075f668039c2e4555dd1b8',
        unchanged:
          'Only artifactDecode.ts imports artifactResult.ts. The receiver now checks result claims with mayGiveNull. Neither the checker nor the solver decodes artifacts to prove a term.',
      },
      {
        version: '+prove@35 1',
        hash: '0495ae125b3af13b46201c885eb289590ab3840e6ca261ef22dae62c6dc7f3f0',
        unchanged:
          'The page copier checks table provenance and completeness. No solver encoding changes. Evaluation 62 retires earlier proofs.',
      },
      {
        version: '+prove@35 1',
        hash: '96558c78255259bea85f9434f0a64dfe0b3c67fe64056b5378e9efef5bb13dd1',
        unchanged:
          'The solver encoding is unchanged. Equality replays against a snapshot of caller data and evaluation 63 invalidates prior proofs.',
      },
      {
        version: '+prove@35 1',
        hash: '5c53a4262a9fcc7e361cdc8d807e0e007a2dfc4fe77e693f9bd5fece00a453b8',
        unchanged:
          'Replaying a dropped assumption can change Unknown to a witnessed False. Only True proofs are stored and their encoding is unchanged.',
      },
      {
        version: '+prove@35 1',
        hash: '6689ad40c27d2c6e9ce74b0ea3f53b76ba5e367451ded66b4f98a551e960019d',
        unchanged:
          'Only the direct PortableLiteral codec changes how it takes caller data. The prover reads admitted terms and the same version 6 wire values.',
      },
      {
        version: '+prove@35 1',
        hash: 'b82ff3ca54e2e48b0a676cdcb7d8038379b7cfd6bb2ef847be68769de688dc5f',
        unchanged:
          'Only opaque expression callbacks change their view. A proof containing one cannot be kept, and the solver encoding is unchanged.',
      },
      {
        version: '+prove@35 1',
        hash: '8608022c0ed0a223e0cc24a6c60a4f0eceb5008a0a18e97b15e14085845316c8',
        unchanged:
          'Alias preservation changes no proof over plain values. Opaque identity tests have no stored proof and every distinct guide still checks its input.',
      },
      {
        version: '+prove@35 1',
        hash: 'b38abf939ffd4ed3c132edcb138f23ddca7fb57f1d60b325b91c91f170349c50',
        unchanged:
          'The proof domain compares logical values. Cross-root identity is observable in opaque callbacks, which have no reusable proofs. Making readOwn private in loweredObservedTable changes no call.',
      },
      {
        version: '+prove@35 1',
        hash: 'fea8d6882cee29386416ca0f9a54b99e60ed81f0b5c7b0e5e5f7d42bd561e364',
        unchanged:
          'The partial reader reuses the tag descriptor at a path step. The solver encodes no proxy traps, and proof keys include evaluation version 65.',
      },
      {
        version: '+prove@35 1',
        hash: '242eb768f6f1b9e6b248b3bc18d24796cac8d3ba8e1da62f669413d413be8c4a',
        unchanged:
          'Construction checks the same snapshot a transition stores. No encoding, proof or replay of an existing transition changed.',
      },
      {
        version: '+prove@35 1',
        hash: '5e158a4d32df7799b38fec8f15e7f4c37266a245c4351b83049c83255bf884a3',
        unchanged:
          'The emit rewriter visits the same fields and condition. The shared target snapshot still freezes an Array.from copy. Neither changes the terms proved.',
      },
      {
        version: '+prove@35 1',
        hash: '9b0ffa2086f9f5ec832a0e84154b6413c61e7a506044050863cb4875891eddec',
        unchanged:
          'Contract Schemas are captured before checking. Proofs still read the same ASTs and clauses for an existing definition.',
      },
      {
        version: '+prove@35 1',
        hash: '2bfb4322e93ec73a9f60e74edb85671f16db7c5dca1b04f31fed85f0f83822b1',
        unchanged:
          'The extra field check and original emit inputs are types only. The prover reads the same declarations, terms and constraints.',
      },
      {
        version: '+prove@36 1',
        hash: '58a5cd9a0ee4abb3dc5ae33b39f0241b8d66308b011573332789ec21bed937f5',
      },
      {
        version: '+prove@37 1',
        hash: '8a7a8fada27ff5d72188f2faf0fd3452a3cbf2ae2d04a1f70f5f77e2248d86e0',
      },
      {
        version: '+prove@37 1',
        hash: 'b6ec0c374bb0cb0624f094afcb378b7f84719e908ff5797f698ad2816555ef6b',
        unchanged:
          'Placement now consumes the evaluated record inside placeEmit. The same fresh hold and whole check run in the same order. Neither executable inputs nor wire records change.',
      },
      {
        version: '+prove@37 1',
        hash: 'd9c2e298a0222b0e0f5a452d67171a6a6d6ecf70c7abead51368f915110f503e',
        unchanged:
          'The replay of a write requests alternatives by index in the same order. No proof formula or model decoding changed.',
      },
      {
        version: '+prove@37 1',
        hash: '6d838189ef438c876e8f9d31480895ea0c9889d61fd2ce2d3e47943221465adc',
        unchanged:
          'The portable whole check still chooses the first admitting union member. Its form check also rejects a union with no admitting member. No proof formula or model decoding changed.',
      },
      {
        version: '+prove@37 1',
        hash: '840c876771c8d0fd6db0b274f17c01cc3fb5d02c75b6b2ef32b58cd551b87dab',
        unchanged:
          'sameRead is a new build export used by mutant replay. The prover reads neither that comparison nor the checks on live write fields when deciding a claim.',
      },
      {
        version: '+prove@37 1',
        hash: 'c8423fe9c6dc21796c6259910e0f6311f211217c385890cad619482324b19b2a',
        unchanged:
          'the common reader now tracks unordered set lists under evaluation 68. The prover keeps its encoding and rules',
      },
      {
        version: '+prove@37 1',
        hash: 'c85970d7b3113017591ba0af5857d3a6ab033f889ba48050002cf39248ef5519',
        unchanged:
          'only the agreement referee changed in this dependency. Its answer comparisons do not participate in proof encoding',
      },
      {
        version: '+prove@37 1',
        hash: '80afabf0349cd39b5d01a97ba75c34709d128fb41c13b8a97d89d46ac436bc21',
        unchanged:
          'Evaluation 70 separates proofs that replay a conditional append with its stored rows intact. The solver encoding is unchanged.',
      },
      {
        version: '+prove@37 1',
        hash: '8b40a01488503dfeb2f7981b273f1f73ca6e4c38b18a8a935a0518e9818920b9',
        unchanged:
          'Only page placement in loweredHold changed here. The solver encodings and checker are unchanged. Evaluation 71 separates proofs that depend on the new evaluation.',
      },
      {
        version: '+prove@37 1',
        hash: '3f1d6221f98d6816adec7692645aa7d2a53b30acb81ebcedfaa62538870f85d7',
        unchanged:
          'An empty path checks the same literal, branches and matches as the former literal check. The list traversal and field placement refactors do not alter solver rules or encodings.',
      },
      {
        version: '+prove@37 1',
        hash: '4471efa90e6da21e35f8ebfdda9205c0c2b5d8b5bcde33745e74cd929f0133ea',
        unchanged:
          'Division, remainder and day arithmetic share the same safe integer checks. Kept checks the same stage terms and extracts the same folds. Neither change alters the solver rules.',
      },
      {
        version: '+prove@37 1',
        hash: '4f38cc446a4c26c201982bbf419c4f637bd932034a8c68539a3f5faee9fd38d5',
        unchanged:
          'The hold plan still describes the same declared fields and rest conversions. No solver rule or proof domain changed. Evaluation 74 separates answers for throwing selectors.',
      },
      {
        version: '+prove@37 1',
        hash: '415e59abef55e5b977eb25fd11a6bcf2d4942489f7e561e3d2a94479bf767ffe',
        unchanged:
          'Only the import of the stored key order moved in the check reader. Solver obligations are unchanged. Evaluation 78 retires proofs before the placement change.',
      },
      {
        version: '+prove@37 1',
        hash: 'e3c39b4ce5bf8809c00e17dcd3acb9d3680bd8f37af8ebaf056d537032eaa81f',
        unchanged:
          'Live field traversal changes neither the solver rules nor the obligations. Evaluation 79 retires earlier proofs.',
      },
      {
        version: '+prove@37 1',
        hash: 'fd65c25c81b9d947860183a1e53bc668f840858a897b0b79b0c5aaa41ce97766',
        unchanged:
          'The prover still tests the write site for invalid placement. Renaming the predicate changes no obligation. Evaluation 80 retires earlier proofs.',
      },
      {
        version: '+prove@37 1',
        hash: '3302a87932781fe4df26b12d1b3e3ba11c5aac93705360aef542a47ec24d3d5b',
        unchanged:
          'Only the live step rebuilds class fields. Proof obligations and solver rules stay the same. Evaluation 81 retires earlier outcomes.',
      },
      {
        version: '+prove@37 1',
        hash: 'c1325cc9ce7981e39294c1f5983fda47a2fc11c1e3b81b63b063704e543fbe98',
        unchanged:
          'The prover and abstract checker take the existing nodes of guards, clauses and writes through the checked reader. The same nodes supply the solver goals and witness replay.',
      },
      {
        version: '+prove@37 1',
        hash: 'c041eb36414dce771173f6e978243cdf24b0088fb6d73b0cc933581e98244027',
        unchanged:
          'Min and max reuse the scalar nodes in the comparison and branches. The solver sees the same operators and operands. The artifact identity check only rejects foreign terms, and the recorded checks retain their labels and order.',
      },
      {
        version: '+prove@37 1',
        hash: 'd20df172dd68507ea046101d5117730d7d036e152f098e20cddf9d9460edc832',
        unchanged:
          'The array operand edit is type-only. Front passes put the same rewritten node in the new term slot with the original reader metadata. Solver goals and witness replay read that node.',
      },
      {
        version: '+prove@37 1',
        hash: '15df1af2091fca2b49d45c501cf09e2d53cd4513ad81a932c3728f7c69e95410',
        unchanged:
          'Arr.find and Arr.keep build the fold from the list they checked. This prevents a second snapshot at construction. The solver reads the same source and body from every stored fold.',
      },
      {
        version: '+prove@37 1',
        hash: 'd348facccec326e7e69f67c1d59c1d5ef0f3045acc193c4674217eb322f4ee88',
        unchanged:
          'Evaluation 82 retires previous proofs. The solver still encodes the same node and replays witnesses against the keyed evaluator.',
      },
      {
        version: '+prove@37 1',
        hash: 'de62fb08e66510df10486e256e1416d005ca79ddcc00aac91dcacea75e013d35',
        unchanged:
          'Only the time of the lowered environment read changed in this group. No solver encoding or proof check changed. Evaluation 84 retires the stored proofs.',
      },
      {
        version: '+prove@37 1',
        hash: 'e81729949a340afe64694440891976ce397501d6e951809f764938aec14776fa',
        unchanged:
          'The path guard moved inside the shared walk. The proof encoding and checker do not change.',
      },
      {
        version: '+prove@37 1',
        hash: '76be9160c887a0428c0af2adc793a60c13437f0e87f430fccdae2efd049bbf88',
        unchanged:
          'The proof encoding and checks are unchanged. Evaluation 86 retires evidence that depends on the corrected values.',
      },
      {
        version: '+prove@37 1',
        hash: '19e32d124697ca9e2a4cacf9d6774d2492dc1f2954a53c2a4555e32d4ed2d636',
        unchanged:
          'Evaluation 87 retires evidence relying on earlier reads. Preserving witness names changes False counterexamples only. Stored proofs and solver encoding are unchanged.',
      },
      {
        version: '+prove@38 1',
        hash: 'a5379aa9482f3416d8148e8af3a903e4d7be0a9c66d889169f810b23e880d72c',
      },
      {
        version: '+prove@38 1',
        hash: 'ad5b602b33393eb0f01158675235559081472845f4046b6e6c6e7cb0cd7360fb',
        unchanged:
          'The artifact decoder retains the receiving root for lowering. Neither the solver nor the proof checker decodes artifacts to prove a term.',
      },
      {
        version: '+prove@38 1',
        hash: '0dfb85b8f771c83c11034f1f547929ce6bf592df5b9992abb19413fee72ed88b',
        unchanged:
          'Bundle writers check path declarations after hashing. Proof obligations, solver encodings and proof checks are unchanged.',
      },
      {
        version: '+prove@38 1',
        hash: '3efd36137f30e22ed22cc294900d8fb51f9392c2446eaf5bc8c926638f248e55',
        unchanged:
          'The prover reaches heldAsts through listElementAsts. Only walkAstOptions changed, which no proof uses.',
      },
      {
        version: '+prove@38 1',
        hash: '5b1b975f983a0beac8a8c9fe8952f942e373136b9bb009e3728fb77fb4ba94ca',
        unchanged:
          'Evaluation 88 retires earlier proof keys. The judge tracks the source of a chosen list, while the solver encoding and proof checks stay the same.',
      },
      {
        version: '+prove@38 1',
        hash: 'ede3708b15d29acb8178baaf5ea5f2335121aecf8991e332168cfab9829aa9a0',
        unchanged:
          'Only counterexample construction and reasons for Unknown changed. The prover keeps only True proofs, whose obligations and checks are unchanged.',
      },
      {
        version: '+prove@38 1',
        hash: 'beb638a0836a09b8bf2bd97446ef4954264359a1d253df9646a6a2b9acbf0d2f',
        unchanged:
          'Tuple counts determine position presence during counterexample replay. No proof obligation or stored True verdict changed.',
      },
      {
        version: '+prove@38 1',
        hash: '9ac1c8e2915275b2a48ae5813b87134eb494cd4fd27d245ecb98364be1ba3212',
        unchanged:
          'Hold, key checks and Written reuse the same destination lookup. The goals and their order are unchanged.',
      },
      {
        version: '+prove@38 1',
        hash: '34676b0fe91ce31e0f8056425acadd3ad7e341bb1d43448be9d60ecb99e2cd7f',
        unchanged:
          'The shared source walk affects eligibility for incremental maintenance. Proof goals, translation and replay do not use that decision.',
      },
      {
        version: '+prove@38 1',
        hash: '613081285ad39e311148e5275a1dd7e6a2b664355541becffdfcb7c9983314e2',
        unchanged:
          'Kept row authenticity and execution affect neither proof goals nor the implementations used in replay.',
      },
      {
        version: '+prove@38 1',
        hash: '329531b19c3ecb37d0517cb3a890b5670f08e3fbf6770f6b19523292dd2ef247',
        unchanged:
          'Literal option positions and storage guides are used by JavaScript emission. Neither symbolic obligations nor evaluator replay use those emitted helpers.',
      },
      {
        version: '+prove@39 1',
        hash: 'd1b8681e983431a8cf447c37738e99ee0a472fff375ded88e567403c7af211a3',
      },
      {
        version: '+prove@39 1',
        hash: 'fe4f5b8c8fc02daa06b1df7ff15be77172f7114fa14dd0ee8c5cc7612d2de031',
        unchanged:
          'The prover uses no Kept selections. Replay follows the evaluation version separately from symbolic lowering.',
      },
      {
        version: '+prove@39 1',
        hash: 'bd9e2109155c9f85ec97ba9506d55d0c2ebe4390ccf32dc25ddb1004dbed368c',
        unchanged:
          'Freezing the shared unreplayed verdict preserves its cause and result. Solver inputs, replay and the evidence format are unchanged.',
      },
      {
        version: '+prove@39 1',
        hash: '07abdfa3c3baafa8202544eb015258290a93af23b753d01522715e72348f83bd',
        unchanged:
          'Eligibility for reusing a plan depends on the original Schema slices. It does not change solver queries, proof results or replay.',
      },
    ],
  },
  {
    id: 'pairs',
    keys: 'the evidence key of a pair`s `declare` or `settle` answer',
    roots: ['pairs.ts', 'pairsWalk.ts', 'pairsEvidence.ts'],
    through: ['evaluation', 'prover'],
    sites: ['pairsEvidence.ts#+pairs@'],
    history: [
      {
        version: '+pairs@1',
        hash: '572b21d15ba6183896f2bcaafe212b3ddec6b1b20518d7b4b9bd85fd064e9f45',
      },
      {
        version: '+pairs@1',
        hash: '88fdaf52d35010a7c18378c5fb5c64d6c494b7f6ae37bbca651ccf33a0490c4c',
        unchanged:
          'pairs.ts changed with #891 (a drawn replacement is kept by covers, not Schema.is), which can change the inputs a walk samples and so a stored answer: +pairs@2 follows this record',
      },
      {
        version: '+pairs@2',
        hash: '88fdaf52d35010a7c18378c5fb5c64d6c494b7f6ae37bbca651ccf33a0490c4c',
      },
      {
        version: '+pairs@2',
        hash: '86ecd0df9732ad19bb66a0f093b118a825eb3e71c0d6813120f45c1c336af478',
        unchanged:
          'key identity reads one kernel (`keyRow.ts`, #900): evaluation`s scalar key, key text and duplicate refusal are what they were (the refusal`s words were already the kernel`s), Machine.each`s duplicate refusal now names the key as a keyed list reads it, a path no Keyed or admitted start reaches, and Arr.keyed`s decode issue reads in the kernel`s words, a Schema message no key stores',
      },
      {
        version: '+pairs@2',
        hash: '2a62c532a8bf5daf8e830595085157a19811ca316caab27df43722c542978fbf',
        unchanged:
          '#896: the builders that made a path node by hand now give it the read forms Path.make or Path.compose would (readForms, joinedReadForms, Node.formsInserted); a node that gains forms carries them in its key and hash, so a definition whose reads change is keyed anew and no answer stored under an unchanged key changes',
      },
      {
        version: '+pairs@3',
        hash: '69a34725753b893dd7020dcae10f253e5cd09417729179d2582b84ef6115fa7e',
      },
      {
        version: '+pairs@3',
        hash: 'e8b4db1e98a713728c40e7d1ae617fb7a2228450559147d2ce61e43183a51666',
        unchanged:
          'Wave 1 confirm fixes: `transitionStep.ts` unwraps starting-row `Why.State` refusals from `eachGuardFold` before `Guard` on invalid keyed starting rows; `Pairs` only samples `covers`-admitted start states so no stored pair verdict changes',
      },
      {
        version: '+pairs@3',
        hash: '14ad917e7cd0637b55107e11f721c7a9648d39f6d18ab23cfdb5de6e42d987d8',
        unchanged:
          'W12 item 80 (a) closed transition algebra & Wave 1 Round 2 closure: sealing `RecordedAdmission` and consolidating `Machine.each` starting-row admission only change invalid-row/forged-carrier refusal paths outside `covers`-admitted start states; stored pair verdicts are unchanged',
      },
      {
        version: '+pairs@4',
        hash: '8614680c2c821ac19a115d58566d0ccfed5fbe115a8597473e189b2262af2c30',
      },
      {
        version: '+pairs@4',
        hash: 'd490da22b0aaec0560ce6aee9e2eccc64ddcc103ae25d42a7f98b6877383db83',
        unchanged:
          'a compiled `Machine.each` checks the row it starts from (`machineEachRow.ts` holds the one description the reference folds and `Compile` read): the pair judge gets the answers it got',
      },
      {
        version: '+pairs@4',
        hash: '4734e6ad9e72516f91c38f7e63b95f1194090fc45e29ecefa09aedfc0eeee8e6',
        unchanged:
          'EVALUATION_VERSION 9 (#926) is part of the evidence key of a pair`s answer, so each answer kept before is retired by it; this row`s code moved with the writers` plans, which keep the form of absence held, their Schema readings split onto a leaf (`writeHoldsShape.ts`), and the leaf a row`s field is put through (`putField.ts`)',
      },
      {
        version: '+pairs@5',
        hash: '11d1546a96f121f90b96e404513c502de5a26399add726dea83122304c7d7be8',
      },
      {
        version: '+pairs@6',
        hash: 'd97a43d3a1daef179a25cd5778e371d5776faa96a9510b8d826011bb345acc31',
      },
      {
        version: '+pairs@6',
        hash: '91e7ff275990ddf9f2b008c54875711b8ef6fce19336c29a8f5a25ea0c56ab89',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. Only the answer for a record that spells Effect`s key moves, and every key that holds this version holds the evaluation version too (`proofKey`, `Target.identity`), which this commit raises',
      },
      {
        version: '+pairs@6',
        hash: 'c3a02a369d1ebc627f9caff6e5ac988cab14d1358d9fada13ceae471f2852ff3',
        unchanged:
          'the options are read once and a table or a policy MetaKit did not make is Unknown; under made ones two transitions are compared as before',
      },
      {
        version: '+pairs@7',
        hash: '1170df8035b2bdd932598f6efa921da995942800f52ddbd4d7039cf59b0e483a',
      },
      {
        version: '+pairs@7',
        hash: '81942a12106629d7048be69a471270124879fa49f489cc7250ee731ad5bb0d6e',
        unchanged:
          'a transition is recorded where it is built and asked for where it is read; an arm loaded beside its own Schemas has the key of the arm it was written from, and one that keeps checks beyond them has no key, as before, so no kept answer is of either',
      },
      {
        version: '+pairs@7',
        hash: 'f8da962c2149770f62aff50c07c03a93973e8575f4f02ca9b7fca8a388b734ce',
        unchanged:
          "a null, or an undefined, the Schema of a value takes itself without declaring it is one a state may hold there: a step stores it, and the checker, the prover, a migration's SQL and an artifact's reader allow for it, so a True that rested on such a place holding a value, and a module that deletes the key, are not served",
      },
      {
        version: '+pairs@7',
        hash: 'e3d88dd7700a1c54ff38c2e2f324961e42096abaea122e8e900884406a050140',
        unchanged:
          'The fold dependencies now belong to evaluation, whose version the pair check uses. Pair generation has not changed.',
      },
      {
        version: '+pairs@7',
        hash: '04a4df0ffae1bcf3d81c91c99b8ba0cd97aa15837b8b2d1c2a2163c7aec6cef2',
        unchanged:
          'The shared record test moved to platform. Pair evidence already includes the evaluation version, and the pairing rules are unchanged.',
      },
      {
        version: '+pairs@7',
        hash: '022d12795797054d0b66a91d01ab4dc4a7eb511b8df0c8dba776889f156b2c03',
        unchanged:
          'The pair walk and its questions are unchanged. Each answer already includes evaluation 50, which keys variant selection.',
      },
      {
        version: '+pairs@7',
        hash: 'ba8573bd4907b52885a2f3bb897dacf4a002c6aa9725611381e55a6ddc5692d5',
        unchanged: 'the step it runs gained an exported function and answers as before',
      },
      {
        version: '+pairs@7',
        hash: '6f20260ff5d2554021ff767caca47175fab9fd1fb6dbcc074a2b4f0e154425c4',
        unchanged:
          'Each answer already includes evaluation 60 and the version of the prover. The pair walk and its questions did not change.',
      },
      {
        version: '+pairs@7',
        hash: '1f02ae71ef39a6e78bb9e3601b6618c12d9ee5868263c4419cbfb5ef576525bd',
        unchanged:
          'Commutation and write analysis take the same write values and targets through the checked readers. The paths tested for overlap and the obligations on each pair are unchanged.',
      },
    ],
  },
  {
    id: 'loadable',
    keys: 'the evidence of a lowered module the Vite plugin writes',
    // The text, and the bundle written into it: `loadableStore.ts` alone let the writer change unseen.
    files: [
      'loadableStore.ts',
      'loadableWrite.ts',
      'bundle.ts',
      'bundleLoadable.ts',
      'bundleReads.ts',
      'bundleSlots.ts',
      'artifactClaims.ts',
      'caseNarrowing.ts',
      'unionDiscriminant.ts',
      'wireRead.ts',
      'artifactKinds.ts',
      'artifactOpRef.ts',
      'checkOf.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaAt.ts',
      'schemaInterface.ts',
      'schemaRebuild.ts',
      'writtenCheck.ts',
    ],
    through: ['evaluation'],
    sites: ['loadableStore.ts#+loadable@'],
    history: [
      {
        version: "'metakit/vite-loadable@1' metakit/vite-loadable@1",
        hash: 'f7ebbda41f922d0c8c4f151625e39961e412ee1800f70b99f885116fe86b3979',
      },
      {
        version: "'metakit/vite-loadable@2' metakit/vite-loadable@2",
        hash: 'ad4729ea7c63f4766ba2ede1b0807b947e8e2bef7eb3f2cee08069d6625c10cb',
      },
      {
        version: '+loadable@3',
        hash: 'b9a18beec51ab7ec9e742a8ce9158a0e04cf2d7e2827081bd51f1d3d2007f166',
      },
      {
        version: '+loadable@3',
        hash: '2b375e7a9f00d4fcb3d10d48a8ee43c9de3423d99b40ba583713486a4f18a6e4',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: '+loadable@4',
        hash: 'b155f6d0f11709878d33652dd3fd31c2626257e7b3bd51332594f84e905c8d51',
      },
      // a write to a field two variants of a union hold in different forms was written with one form for
      // both, and is refused. The text of any other definition is the same (the 50 of
      // `support/smallMachines.ts` and the goldens)
      {
        version: '+loadable@5',
        hash: 'de7c7c0cae803c60df7e91edb010701a6f824d523c2e964674ecdbad35df8ca3',
      },
      {
        version: '+loadable@6',
        hash: '3b010aef61182701406ba0f9d0191b1555af8c2d9d2a93c1ca4b98d2c3394c30',
      },
      {
        version: '+loadable@6',
        hash: '2a5301f01d01fd37f4e07965cda558c654432a527d1a3750a400eb0b149d7ad3',
        unchanged:
          'Each request uses one profile and environment throughout. The loadable data and checks for a fixed profile are identical.',
      },
      {
        version: '+loadable@6',
        hash: '0b13df498d55a321e8e897263a53222449ea9771617dfe8e6f96fd2c7a5d71de',
        unchanged:
          'The bundle reader imports the shared record test. The emitted loadable format and evidence fields are unchanged.',
      },
      // #945: undefined, a bigint, -0, NaN and the infinities are tagged records in a written check,
      // where the raw value was
      {
        version: '+loadable@7',
        hash: '751aeb0ff40abfdb636a252bb526bc09f5203ff2434b42c8efe5c27b75dfa0d9',
      },
      {
        version: '+loadable@7',
        hash: '955c5ff9ac7ba251124e56e6cb5cf3b1f0c42b7da8c18f957952139132f40399',
        unchanged: 'the module a page loads imports Result by its path: the same Result',
      },
      {
        version: '+loadable@7',
        hash: 'bb03cdc839cc34061153d38eb19a2ab77451439054539f1cfb54ca5aad57aa66',
        unchanged:
          'the key in the store now names the version of evaluation, whose modules read what a slot may hold and how a write stores an absence, so nothing kept before is read. The row also holds the other modules that decide what is written. What is written did not change.',
      },
      {
        version: '+loadable@7',
        hash: '07132f6ca6ceb009665620128cc376b6604c9e7874521c847358630babff8156',
        unchanged:
          'The key holds the version of evaluation, which moves to 57 in the same commit, so no module written before it is served.',
      },
      {
        version: '+loadable@7',
        hash: 'd4817175c64ca78d4af2729d7726ada67e9956aaf154e8a3f97f3e93a8290a0e',
        unchanged:
          'The key holds the version of evaluation, which moves to 60 in the same commit, so no module written before it is served.',
      },
      {
        version: '+loadable@7',
        hash: '91ed3fa9b295c4421d353fb30d8a8d6396d832204bbfa23a40e5de5b7008f929',
        unchanged:
          'A loadable already keys its evidence by the codec and evaluation versions. Codec 7 refuses declared records before writing a loadable.',
      },
      {
        version: '+loadable@7',
        hash: '883984e93d7331f381be39adc0ccc37517c6f3d48aec6346d82d1b15d1bb2aa3',
        unchanged:
          'Bundle slot checks inspect the same guard and write nodes. Slot kinds and the terms installed in a loaded module are unchanged.',
      },
      {
        version: '+loadable@8',
        hash: '22cc27bb461b799beedb521acdf079b19ae76adf31b19b518c0a8fa117e6fbed',
      },
    ],
  },
  {
    id: 'passes-js',
    keys: 'a target identity and every lowering kept under it: the JavaScript passes and the runtime contracts',
    roots: ['compileJsPipeline.ts', 'compileMigration.ts'],
    through: ['evaluation'],
    sites: [
      'compileJsPipeline.ts#version-literal',
      'compileJsPipeline.ts#metakit/lowered@',
      'compileJsPipeline.ts#metakit/lowered-structured@',
      'compileMigration.ts#version-literal',
    ],
    history: [
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '1fbf6fb5267f751b37d27f2b78fc532a2b0b79456a349720d6d7115a15ab7c0d',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '464a74ef3fcedf750cb7a23c3876af52b6f17af2571879f82c2541193becf6a5',
        unchanged:
          "the step's copy keeps a None of its own, equal to Effect's: no pass's output changes",
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '21b01e72229a296c0a9465ea17c0e9150006b67cc5021cef029c53445368e2db',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: 'c102735cb4e873132de8224b4f11a60384a859a63e72ec914f3fea8223399d2c',
        unchanged:
          '#892: Rec.make, Transition.replace and Machine.each ask absentWriteOf whether a null leaves a key out; what changes is the field spec those builders write into a definition (its omitNull), so an affected definition, and every key over it, changes with it, and no answer stored under an unchanged key changes',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '34fddae5e91090b487448e3f1e7bec397ca20469233e1b7c8eda3f3628a032a1',
        unchanged:
          'EVALUATION_VERSION 4 (#915) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan that leaves an undeclared key out (`closed`, the row-local keyed path, a migration held by that plan)',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '7332fe6bbb2e1b0aeda0d7a081f8c8fe4522fd3946c41c8c7b31c4351bfb777a',
        unchanged:
          'the lowered runtime reads keys by the kernel (`keyRow.ts`, #900): no pass prints other code, and the runtime`s contract keeps every export; at run time a key field holding an Effect Option is read by its value and a key that is no scalar is refused ill-typed, as evaluation does, answers a step computes and no store keeps',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '8dd238b8cfc81b696179d534208fa89d9d182943e7730542a2a8ee934bb33582',
        unchanged:
          'the builders of #892 read absentWriteOf through absenceOf (its absentWrite), the same answer; nodeText takes back its own copy of the plain Option rule, the same rule as plainOption: no answer changes',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '2c58a504fea9ad3e0e331488d21035364e1f2e113e6e3f49388a720a9c166573',
        unchanged:
          '#903: the plain Option rule has one home, the leaf `plainOption.ts`, read by the equality kernel, the lowered pages and the observed-write readers; the kernel and the lowered pages read it as they did, and an observed write is revived by it, so a record with a symbol key beside the form is no longer an Option, which JSON never writes: no stored answer changes',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: 'ce54111c4fd441747e960f3f08894cb3f862bd5416c44bed129dc50706ded348',
        unchanged:
          'EVALUATION_VERSION 5 (#916) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan at a union of an Option and members that hold none (`optionBeside`, `storedInside`, `holdsOption`)',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '7a0eeedf4da99925bdae8419c330e4e8ae638a57457344d1ea896555074c4844',
        unchanged:
          '#915 at `Path.set`: `Path.set` runs the writer`s plan (`writePlanOf`), and its light interpreter (`holdOptionAst`) and the resolver the keyed and set annotations carried for it (`findHoldPlanOf`, `holdPlanOf`, `SetListInfo.holdsOf`) are deleted; no evaluation, step, check or lowering runs `Path.set` on a Schema path (its callers in `src`, `prove/witness.ts` and `transitionObserve.ts`, write raw paths, which take no plan) or read that resolver, and no plan changes: no stored answer changes',
      },
      {
        version: '2,2,2,2,2 metakit/lowered@1 metakit/lowered-structured@1 2',
        hash: '36262648b7e4fd61a64cc22b9b8b74a359d188289997fb5a375fa483674167df',
        unchanged:
          '#913: the whole check`s walk (`wholeCheck.ts`) takes a `Leaf` question for the places it does not go into, which only the domain (`covers`, `outside`) asks; a step`s check passes every leaf, as before, and `unwalkable` moved unchanged to `wholeCheckWalkable.ts`: no stored answer changes',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: 'c3aae90b6ba06da4ad2a1ed44cf07ed480808b9dd54553e40e72c21e3f6e92ea',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: 'c62113a904c12fc1e0868dd29f5b4784ab1b5384798ea5ab7b9f35d049f2840c',
        unchanged:
          '`takesExactly` moved from `variantWrite.ts` to `writeHoldsOf.ts`, beside the new `storesExactly`; only the checker and the prover call either, so no pass lowers differently: no stored answer changes',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: 'cc178e7955ebd5d13ae06575ba233a7e80c0a6e60bc308321020c5da532df0bb',
        unchanged:
          'the runtime`s `hold` leaves out an own symbol key a closed plan does not declare, as the writer`s plan does; a page imports the runtime and prints the same plan (`namesOf` names the same keys), so a kept lowering`s text is unchanged and runs the new `hold`: no stored answer changes',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: 'fc0c41ecb9c2de7f0739f7ed70159a4ddf1d641489212c4c7dfdf1a9507b1854',
        unchanged:
          'the hold`s plan type is split (`PlanOf`, `Plan`, `UnkeyedPlan`, so `hold` takes no keyed plan by type) and the printer chooses `hold` by `unkeyedPlan`, which rebuilds a plan as an `UnkeyedPlan`, in place of `holdsKeyed`; both answer by the same recursion over the plan, so every lowering prints and holds as before: no stored answer changes',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: '63320064f7a7c6fbda9e75715010cb08634c2176adf346f21be04454ac9f369a',
        unchanged:
          "the lowered runtime names the same stages (`CheckingStage`, a type) and the same symbol (`ABSENT` is `Absent`, `Symbol.for('metakit/Absent')` as before), and a printed step calls `ABSENT` by the same name: no stored answer changes (#889, #887)",
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: '723f2b991c6e9e543e56e4aeb770485cc459c25e0b8d58f6f98b49e2b0d21cd7',
        unchanged:
          'the lowered `Refusal`s reason is typed by `RefusalReasons`, the reasons evaluation gives, where it took any text (#898); a type-only import, so no printed module or runtime changes: no stored answer changes',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: '086f936a695534e9287d70de932aaa862c6d786c09d4790e0fd1bb8581d690c7',
        unchanged:
          '#919: `loweredWritten.copied` refuses structural copy/spine stops at `State` as `State` instead of `Invalid(Selection)`; every printed module is byte-identical and runs the updated runtime helper: no stored lowering text changes',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: 'c97275142e15926ef3d6b3a5b95561647734c0554b251ebbb209eca5d27a0cc9',
        unchanged:
          '#920/#921/#923: `transitionAssemble` strips stale `holds`/`optionHold` on reassembly and requires an admission check, and `machineTypes` preserves recorded `accepts`/`keeps` for loaded arms; Schema-bound lowerings print identically',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: '79b914ea4ad613634687e01dbc29e9fd873c2e1d5e1afbe36c1bf7dbe5501409',
        unchanged:
          'can.ts review fixes (M1-M2): `ops/lawsForeign.ts` and `ops/rewritePolicy.ts` read foreign entries via `copyWalk.foreignEntry`; well-formed foreign tables behave identically and lowered JS output is unchanged',
      },
      {
        version: '2,3,2,3,2 metakit/lowered@2 metakit/lowered-structured@1 3',
        hash: '62bbdaffcdf793194c30c911cb02307a3746591f8c86592ac2c5375bb0ccc4bb',
        unchanged:
          'Wave 1 Codex fixes (H1-H4): `transitionAssemble` write-target enforcement and `transitionPreserve` recorded-admission preservation leave lowered JS output over Schema-backed transitions unchanged',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@1 3',
        hash: 'e390c31544ca8482aa93e5c36a37f05c5fba1d7651e1bfe31b2fbd322e92286d',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@1 3',
        hash: '01c6115805861082b272918ff08c1f64b3356199712b017bb1ccc359d49e08f1',
        unchanged:
          'Wave 1 confirm fixes: `Transition.assemble` read-once snapshot and required `Keeps.recorded` carrier do not change emitted JavaScript over Schema-backed transitions',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@1 3',
        hash: '822b44e8778fc2dd9a06456919ebbd43c0b1f8d52ae2d48510699d328ccc4f76',
        unchanged:
          'can.ts confirm fixes: moving reader-option snapshotting into `readerOptions.ts` leaves lowered JavaScript output unchanged',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@2 3',
        hash: '03450084cbbc5c8381b5d7c78b41625ae4fb85e2d5d299f9cc293d9818e2d95d',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@2 3',
        hash: '18cfc4c24d23c3e7e4ece3eff7ee3054d9e27f276d9f72a587fd783fad7cf798',
        unchanged:
          'W12 item 80 (a) closed transition algebra & Wave 1 Round 2 closure: sealing `RecordedAdmission` and routing transition transforms through `transitionPreserve.ts` leave lowered JavaScript output unchanged',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@2 3',
        hash: 'd31e17a2c5e29e1d89a8170f30cbde1f785e3f6905bcb5f9e8f61bf96ee646c3',
        unchanged:
          'EVALUATION_VERSION 8 (row 296 Step 2, #904) is part of every target identity (`Target.identity`), so every JS lowering kept before is retired by it; the JS pass modules themselves did not change',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@2 3',
        hash: 'ee206a8930ba5ae61a868d2e5c7dbbed7e120800aac6ea3839f424d0e67dc7f7',
        unchanged:
          "a transition's obligations are sealed, frozen to their leaves and checked before a transform reads one (transitionRecorded.ts), which changes which carriers are refused and no answer over a transition MetaKit built; a write taken from a loaded transition keeps what it must find when it is assembled again, and the executable hash covers that where a state is recorded, so such a definition is keyed anew: no answer stored under an unchanged key changes",
      },
      {
        version: '2,4,2,3,2 metakit/lowered@3 metakit/lowered-structured@2 3',
        hash: '0d88ba6cdd0bee5ef642d65102687ac4db7fc816400b509b45acb8a6a2243142',
        unchanged:
          'policy audit fixes (W12 item 80 (d): A1, A3, C1): a policy and the terms and Schemas it holds are frozen when it is made (`schemaFreeze.ts` also freezes the type side of every node it reaches), and its tables hold own names only; freezing changes no node, key or answer, and a policy that lost a restriction named `__proto__` now conjoins it, which gives its rules other keys',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@4 metakit/lowered-structured@2 3',
        hash: '7f1ba7af39f56812e15546998161c1f0b23883392bad53dcefa120fc066101ee',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@5 metakit/lowered-structured@2 3',
        hash: '1f751cd85893c3db5fe43f3ba65bb1f7d8df7779044eed2f5cd0b739b41c7c20',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@5 metakit/lowered-structured@2 3',
        hash: '122de19b21cb8eb9793bdae05d7e7b047b9c23b0bb494592374bb720dabaaadd',
        unchanged:
          'the callers of evaluation run an Opaque through `ops/opaqueView.ts` and read a policy through `readerPolicy.ts`, split from `readerOptions.ts`; no lowering holds an Opaque or asks a hand-written policy: no stored lowering changes',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@5 metakit/lowered-structured@2 3',
        hash: '27470504602c0316f4c50486ad63570808a6fddfb41c0c5eab34f45aff97722d',
        unchanged:
          'a compiled read makes text well formed (`read`, `loweredBase.ts`), as evaluation does (#904): the function is in the runtime a printed module imports, and every module prints as it did',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@5 metakit/lowered-structured@2 3',
        hash: 'd1b0460e8156d3f62a886828e6b382345c0f26b7f2fc80b1abc88a613cf258d7',
        unchanged:
          "`Compile` ends each front with `Normalize.pass` (`frontOver.ts`), and its lowering no longer writes a literal `-0` or `undefined` canonically itself; the standard front holds that pass already, so it prints and answers as it did, and a front of a language's own is keyed by its passes",
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 3',
        hash: 'a836068f0e15f3809d810f96253c78f2ca61fe17ee7c115c91c126dfcabeab39',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '5faa183bf599e3a4d096253c01ce0304e7804285380b7c85ff0dea7758cc3f75',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: 'c5d851f1b8cf50524451f054ebbec466584d678a25832aa4ac432e89a2a4954c',
        unchanged:
          'an Opaque node says whether it gives a term or a stored state (row 303), and the logical domain has no arm for the deletion mark; Compile refuses an Opaque by name as before, so no stored lowering changes',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '496d12cf65c40e07c28c34c3f9d346ef0e22d593ded467b409b6496fd2cb063d',
        unchanged:
          'assembly is split in two modules: `liveParts` reads what the Schemas owe, `assemble` (`transitionReassemble.ts`) composes a carried admission beside it; every record holds what it held, so no stored answer changes',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '3a37f82df4c5257e8c97d153674c619cc1e16a0c4fe1ccc32cb9e2ac98808675',
        unchanged:
          'only how a built-in is captured at load changed: it is read then, in a call a bundler may drop',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: 'd5c018a63da31f2a5276901ef7446bf07b1d00c9d0ff4c93ecb19d3acc4e9200',
        unchanged:
          'a keyed list built again from its rows keeps whether it is known whole, and a part-known one of another declaration is refused where it is written: both happen when the lowered code runs, in the runtime it calls, so the code kept is the same',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '24c2c0bc4456ff467e1c7b06d5327c5b31a68dbe1e6466d6d0d49ac9d4e27bd6',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '21f9ec13fafd1396543e666fc3532f7fcb4a86c4ca743ce8bd9364d60fbfa0e8',
        unchanged: 'The text of one refusal; every answer is the same.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '2b213183d1538bf42fe98a76b60c2a45139ef42911ecc7e5d766bb8433bb94e7',
        unchanged:
          'a value is a keyed list only where this copy of the package made it (`loweredTable.ts`): a list made here is read, stored, hashed and answered as it was, and a value that only carries the mark is refused, where it was read by what it said of itself',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: 'c4180c48506daca5876989d2ec3d47d762a5872cb4456142f5b6fc0730120126',
        unchanged:
          'A page holds a written null as the step now does, in the runtime a lowering names; the evaluation version (14) is in the identity of every target, so no lowering kept before is served.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '64d0761a2edeba0baad9ef012fcd8fd5a3d675a414ec5bd266ed8dabb3520e94',
        unchanged:
          "no answer changes: the standard checks are rebuilt over Effect's own constructors and compared with its revivers, `Match` is a `switch`, and the rest are pure annotations, which are comments",
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '2bb462b21368fe213d14ec7a5d28afbb1581d152522795b7626e15fa73c152e7',
        unchanged:
          'which index signatures a key falls under is asked of one leaf (indexSignatures.ts, #939), by the same call of Effect the walk and the copy made before; no code a lowering writes changes',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: 'f0adebefce3c5fe41532c63289969a019fdc21dca5338060a6648bacc29ba602',
        unchanged:
          'A transition no longer carries a second, keyed-only copy of its hold plan, which nothing read; what a write stores is as it was.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '70a6caed0b799373c93807720e14cad6338139a371865e3329f6adf1e188b464',
        unchanged:
          'a function a caller wrote is handed copies of what it could change (`handedOver.ts`): one that changes nothing it is given answers as it did, and one that changes its argument is one no identity names, since its answers then hung on the calls before',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '403224cb5bc81c7fac090c0079d997566f67f1518580e5df2f644dadbb05c6e2',
        unchanged:
          'a reader given no implementations reads the one empty table; what it answers is unchanged',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: '9d2daf446fc231571583ceef6db1afa4ed052d0080c44eea98bbbf975e0e1fc6',
        unchanged:
          'the leaf that names the signatures of a key (indexSignatures.ts) gives the declared field beside them as well, and no module asks it for that yet; signaturesOf answers as it did',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@6 metakit/lowered-structured@2 4',
        hash: 'b2f4870ca2010f1416d8ac711aa5239e20972bf19e9596363f3a5c049bf0d6c1',
        unchanged:
          'every reader asks a list of checks for a value where it asked one (`transition.accepts`): a transition made from Schemas alone holds the one check it held, lowered and asked as before, and one made from a loaded definition is keyed anew by its hash (`transition@7`)',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@7 metakit/lowered-structured@2 4',
        hash: '2751603271cdb2872ced7eb1bb99d87b784bcc814c4cc42ffc8642471c2cc012',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@7 metakit/lowered-structured@2 4',
        hash: 'd33b00fc4d1eefb1b27dad13d55792856989f819879b171c1f0c92d36b728352',
        unchanged:
          'a tag of a definition or of a listed check is looked up among the names this version knows and refused otherwise: what MetaKit writes loads and answers as before',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@7 metakit/lowered-structured@2 4',
        hash: '3b443ce62329ddd218bb3f90faa80947a5a2ddcdfb4830903a04477f153fb43a',
        unchanged:
          'a throw while a state is read is refused, and a carried place is found by one walk; both only where no Schema binds the root, which no stored or printed step has',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@7 metakit/lowered-structured@2 4',
        hash: '1e8a377df9661cdac5e46357f34c8a801eef0b54bbf60df4449db0d6179ce3bd',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. Only the answer for a record that spells Effect`s key moves, and every key that holds this version holds the evaluation version too (`proofKey`, `Target.identity`), which this commit raises',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@7 metakit/lowered-structured@2 4',
        hash: 'ee0d1e6f923b778b941cc823011591184d79914a3a8ca612bca46b6f00e1bd21',
        unchanged:
          '`Keyed.fromTable` throws for a table a page keyed by a selector, and a reader of such a table says so (`bySelector`); the text of a selector is the same, with a narrower type: no other list or table is built, read, stored or answered otherwise',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@7 metakit/lowered-structured@2 4',
        hash: 'd5a5858e28d46d22511db19531ae5dbf9241948f5da8fa5171e1732bebc2c5d5',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: 'e8c0b78e9d321069aa2a96850abcefe000bc284cdc3f9f8a4912bd9bfb763c76',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '6bd12d69341d311df70a0f8c254cbd14f898b2a65a5d4012c046ed3dd0004c80',
        unchanged:
          'the lowering no longer asks by itself whether a literal holds a set: the printer refuses such a literal first, wherever it stands, so every step it prints is printed as it was',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '845a113995dfd8394f5628f3c24da3c4167026ab95a8e9716ac6b14d42b02713',
        unchanged:
          'which kinds of Schema hold one scalar is asked by a match over the kinds and no longer looked up in a table: the answer for each kind is the same',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: 'b1cbc19ad1950b402da08198117fe63758ef64e9f97938a128d29b67ddfff380',
        unchanged:
          'a rewrite goes through mapNodes, mapRows and labelled in place of a copy of a node; the terms it gives are the same',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: 'd6a4cdab69dd177bb68dff90bbb57f9a150a9e6cbe64b41e2569339e51b21d63',
        unchanged:
          'a table of implementations and a rewrite policy are read only where MetaKit made them; under a made one a pass gives the same term',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '8abb17369634567e2f4d6e913812d8577533ff5d3844bf81f09492661a3639a1',
        unchanged:
          'that this copy made a part is kept in a private field of the part and no longer in a map beside it, and a list of one member or a rewrite with nothing to change is no longer built twice: each answer is the same',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '643621773efba99c3a18a949983147bd2bb69b3d14e529b2dae7073d3edde440',
        unchanged:
          'no answer changes: a list the platform module makes has a type of its own, and a step that threw on a set whose member is stored in another form now stores it, which no kept answer was made from',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: 'c2ee10284e4404cf97ff801969463375b8593b6aed9e434679d3ae1b4cc76175',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '8159d335eda7a1616d82b0a8fcc55eb9122c80bdf36170a4c679fc5cac433894',
        unchanged:
          'a transition is recorded where it is built and asked for where it is read; every module prints as it did',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '3d3e4b7589edb025df4992d0890c33ab476b13e32d41d4d434a414dd4096d84b',
        unchanged:
          "a null, or an undefined, the Schema of a value takes itself without declaring it is one a state may hold there: a step stores it, and the checker, the prover, a migration's SQL and an artifact's reader allow for it, so a True that rested on such a place holding a value, and a module that deletes the key, are not served",
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '85b0f417dd5fab8c352a09a6a29fe1b62fe1fa68aa2c2d7338e29cec26a3a682',
        unchanged:
          'concrete write checks now distinguish a literal star from its siblings. Opaque bodies have no stored lowering or proof, and the literal prefix tests for narrowing and change plans retain their answers.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: 'ba1ac0d317e1980297bb752bb9b56efd14661b82603f8d14fc3015c151c11451',
        unchanged:
          'a fold reads related rows under the symbol of its relation, not under a text key made of the name: the page folds none, a step prints as it did, and a set that would lose the related rows of a member is refused by the page and by evaluation alike',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '9a0b7f207c76c638eea841145262bb4e134bfd399408fe100e602381e9dedcd5',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '3d142e4c34cbd220950776463e6e41ef8f24fa0e9e5f2b834fee767f00bde1e5',
        unchanged:
          'Opaque functions still have no lowered representation. Their result descriptor changes neither emitted code nor refusal.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@8 metakit/lowered-structured@2 4',
        hash: '9639f87b7ee03c7a806f17838596972cd3709db1cb6120987f79cea7e4b35467',
        unchanged:
          'The evaluator now uses the key kernel shared with compiled steps. No lowered node, check or output changes.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: '4827a70c82df2c1481c88191e59e0851a9f0bc72a50d3b99fb51a68ad0179453',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: 'd3c42472daded66a14dc30cf92250b43243f5c11b0ca1f7188c1fe2aebf81a01',
        unchanged:
          'The runtime imports the same scalar key function from the portability module. Generated calls and results are unchanged.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: 'a5c5f67f9a22b2810cb0cf93c8569e84a5e6d39bc5f05e46da5aa68404091acd',
        unchanged:
          'Only the shared scalar reader moved. No generated call or runtime result changes.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: 'ee47bc3656e5088a2534953965e2ed0b39633b847b4e21b301baf3762bde37dc',
        unchanged:
          'The interpreter carries the existing whole bit through each list rebuild. The emitted JavaScript and runtime contracts are unchanged.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: '0940e27d3cc4533d4940b3f2309468b32a1c8dc42496c512b69093bd00aceaa5',
        unchanged:
          'A registered reader names its kind instead of checking a symbol on the table. All three readers handle the same tables as before.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: 'c17f4868535765eac2d2e49854c6cf47f47dc0f16aebeb3778fea6c41bb95975',
        unchanged:
          'Machine signatures moved between type declarations. No JavaScript lowering or runtime changed.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: '77b2681db2ce60e96fd48d7a1cb387f7a8b5806c081ba51b949f6adefe63da00',
        unchanged:
          'Lists and tables built by the runtime retain their reader and keys. A caller invoking their constructors directly cannot supply a trusted table. Generated code and wire data are unchanged.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: '9d1892f680a736237db52ab952004151d7d486f9438251b7cddf0cde26577b97',
        unchanged:
          'Constructing an index and its tree now shares one captured row array. Stored input, lowered instructions and results on data are unchanged.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: '28c2ff7d646077b7fe029f5e1198eb3b1097683fe37f694137e9ba0dc2a93c91',
        unchanged:
          'Structured move still emits the declaration id only for the declared shape. The compiler already refuses a scalar list here. No instruction or admitted selector changed.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@9 metakit/lowered-structured@2 4',
        hash: '4c6baae6d2df523374f22d27c1c81c489ca7de858cd49aa05a61d612b827e1b6',
        unchanged:
          'Each emitted selector still uses the same JSON and reads the same fields. Capturing the descriptor prevents later caller changes, without changing the answer for stored data.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@10 metakit/lowered-structured@2 4',
        hash: '5119525b9813adb88c8236850664d701b44e44499cbe47cd400474c91f50bd0a',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@11 metakit/lowered-structured@2 4',
        hash: '1303dc7fcd71453c3538dcb780b1da9a3dccfdb1838724b1fda8857bc85a5de5',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@11 metakit/lowered-structured@2 4',
        hash: '0ec2c47736de411e23039b81be97b036ee8f13f741545698df74c1adc0a68426',
        unchanged:
          'The same reader rebuilds each page table. Its private brand check is now available to the interpreter without importing the page runtime.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@12 metakit/lowered-structured@2 4',
        hash: '2d15df2e70f10446cf032cdbfd8a2bf5c89c30ce72d3d9d804f8264983aedab3',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@13 metakit/lowered-structured@2 4',
        hash: '2284e1d3386ecb8596d7f3c1a9d9d0db75b11306181a347e5667f0f7dfa00b5c',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@14 metakit/lowered-structured@2 4',
        hash: 'f8fede322201454c714ec9df55a2c4d2323df58fb1c5334e093d801376b3ec45',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@15 metakit/lowered-structured@2 4',
        hash: '1fb9344ff1f2e186af5c713c3891de996c65e032ac5873b9b7d0f8ccc0229329',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@16 metakit/lowered-structured@2 4',
        hash: 'd061864cfe2225b087153984068dfa8019e18b188b9c169989353549f603d3cd',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@17 metakit/lowered-structured@2 4',
        hash: '200945824b798f05cae1ea83e332306a6912a3a21897d17a47e3d3ea704aaca3',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@17 metakit/lowered-structured@2 4',
        hash: 'b173757936bdcb6c066269d22a9a9cbba6e2d3ee7c54c55012f2522cdd262d66',
        unchanged:
          'The literal node and its serialized value are unchanged. No page code is emitted for the construction check.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@18 metakit/lowered-structured@2 4',
        hash: '39ba8562d7900d8b4a1c856d07052e4030624a1b057925d3df1ed5486d386312',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@19 metakit/lowered-structured@2 4',
        hash: 'e92db52fe40a290784043b5ed04c34845709af1966a05f1d62a22db6a1e6eae6',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@19 metakit/lowered-structured@3 4',
        hash: '872ce2add6fa40c88d2f07d25fc34294932f83574e38fadafb763a59790fe781',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@19 metakit/lowered-structured@3 4',
        hash: '050edbddbc33a1574aac2715861271d1e4d19e258ca3605cb206d55b9222b43f',
        unchanged:
          'The partial-list refinement has the same runtime test. No generated code or page helper changed.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@19 metakit/lowered-structured@3 4',
        hash: '19ef483271523cb4c7d67bc254793fba311b222be7fcd9aabcebb9382c5ba232',
        unchanged:
          'The added evaluation roots account for shared fold code. Generated JavaScript still uses the same field check, scan and patch paths.',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@20 metakit/lowered-structured@3 4',
        hash: '14c3e9cc7294347bae74564da286f681ed42e7ff6420d198ac096855a0efb56c',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@21 metakit/lowered-structured@3 4',
        hash: '7a42ea752ab4f5b9a956a7d494f5f96410a09fdbe7c7fbbec700cc95529952e5',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@22 metakit/lowered-structured@4 4',
        hash: '644c3113ff8b44bdb0060664b28052760e2a7a6cebd2836548dd40dc50a65b68',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@23 metakit/lowered-structured@4 4',
        hash: '565c0beb080a0109766eed154c4478c730c4820b8cab3c05729a8e152423cce6',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@24 metakit/lowered-structured@4 4',
        hash: '8600e90ad8f9afdfc11a10efbfd0f26eb208931b4ab06ca28918536a7add35bd',
      },
      {
        version: '2,4,2,3,2 metakit/lowered@25 metakit/lowered-structured@4 4',
        hash: 'c6651fdcbccdfa398731ae41e4a39316d21b841da7fded73befed7d775e9a1dd',
      },
      {
        version: '2,5,2,4,2 metakit/lowered@25 metakit/lowered-structured@4 5',
        hash: '135b7e599fc489c5b45cdd55c97ca2ca42bcb74d86fdb546db467f762d045865',
      },
      {
        version: '2,6,2,5,2 metakit/lowered@26 metakit/lowered-structured@4 6',
        hash: 'f58f26c7a92b033cec7f8274915627c0d46733ba951ac76fe07203738a73a859',
      },
      {
        version: '2,7,2,5,2 metakit/lowered@26 metakit/lowered-structured@4 6',
        hash: '208519eabf3c25a15344212d5c8dedbe8168b049beaef6bf2c88ed194f565cfe',
      },
      {
        version: '2,8,2,5,2 metakit/lowered@26 metakit/lowered-structured@4 6',
        hash: 'a6e821c0faaf451cad06ed85a4f434ab22a1f07be3ead508766ceda897ff3a57',
      },
      {
        version: '2,8,2,5,2 metakit/lowered@26 metakit/lowered-structured@4 6',
        hash: '70e99cf1a4ab17595df0d7f2ffd7b297e10a410879e303b7df347de6737f26ac',
        unchanged:
          'The lowering and runtime representation are unchanged. Evaluation 48 covers collection admission before lowering.',
      },
      {
        version: '2,9,2,6,2 metakit/lowered@27 metakit/lowered-structured@4 7',
        hash: '74e0bfce5e19911ee195ab6870cc3515743d3082479635366294858ecc6b9bac',
      },
      {
        version: '2,9,2,6,2 metakit/lowered@27 metakit/lowered-structured@4 7',
        hash: '11716cacad3e8c53df276e50460e250870184b891e2a0ee001362f4b7a7a41d3',
        unchanged:
          'a machine and a lifted child are recorded as made with their placements (machineMade.ts), and a copy of one is refused where it is placed: a term, a step and a proof of what is taken read as they did',
      },
      {
        version: '2,9,2,6,2 metakit/lowered@27 metakit/lowered-structured@4 7',
        hash: 'e59e9eb8832f4a2ed92aeb7a7430d5498ab208e96abd6e18a5a02b426d0eddb1',
        unchanged:
          'what For, Kit and Machine.states made is asked of the record and not of a mark (#958), and For.table holds a copy of its list: what is taken reads as it did',
      },
      {
        version: '2,10,2,7,2 metakit/lowered@28 metakit/lowered-structured@4 8',
        hash: '86ffbedbc33cf6ee7c3befc5f3b20c7008b76454f83b42570c503da10d025f66',
      },
      {
        version: '2,10,2,7,2 metakit/lowered@28 metakit/lowered-structured@4 8',
        hash: 'd98dae9e3f406d4e85b4832ee4200a7a4c67dfc5fa12dcbba49c054c3e32d918',
        unchanged: 'the module a page loads imports Result by its path: the same Result',
      },
      {
        version: '2,10,2,7,2 metakit/lowered@28 metakit/lowered-structured@4 8',
        hash: '16f175ed7e1bfe1b356863255d9a5625f8d82545612c3078285606e3687d1fd7',
        unchanged:
          'It imports the held pass, whose version number changed. That number is in the identity an output is kept under, and no answer of this pass changed. `sameData` and `flatChecks` call captured built-ins and answer as they did.',
      },
      {
        version: '2,10,2,7,2 metakit/lowered@28 metakit/lowered-structured@4 8',
        hash: '2f55e9648274d0ac48743c169d6eed5e0c8d0e0513f429c0695a843604277a5e',
        unchanged:
          'no operator evaluates otherwise; each says as data which operands it refuses, and the readers take the operators they listed',
      },
      {
        version: '2,11,2,8,2 metakit/lowered@29 metakit/lowered-structured@4 9',
        hash: 'f5b806631aea1f472bcad8e601642a8e3156514dcea5a32a2f0246e54c7d475a',
      },
      {
        version: '2,11,2,8,2 metakit/lowered@29 metakit/lowered-structured@4 9',
        hash: '9fb4fc2c5d55c4ec3f00a1242d7013f29a88c004e92b6fd1ea9deb9f148f78d5',
        unchanged:
          'a step whose state holds a record with an index signature has no plain form, for its whole check, and is refused as it was: no code is written from the new plan',
      },
      {
        version: '2,11,2,8,2 metakit/lowered@30 metakit/lowered-structured@4 9',
        hash: '3fa62de06e3751e11036958543f05edd53185a5500104d6e391372b08358d963',
      },
      {
        version: '2,11,2,8,2 metakit/lowered@30 metakit/lowered-structured@4 9',
        hash: '815d290cb8102dd0028ad7d5c5e70069b66ebf7799eab947c64ffbc3319975fe',
        unchanged:
          'the reasons a step refuses for are written once, in stepWhy.ts: each is given where it was, with what it carried',
      },
      {
        version: '2,11,2,8,2 metakit/lowered@30 metakit/lowered-structured@4 9',
        hash: '3c65bf16567d0000aa9729aba13657744d4a21de53d660fc839a7e9f8d5471fe',
        unchanged:
          'No file of the JavaScript passes changed: a module they load is now one evaluation loads too, and is held by its key.',
      },
      {
        version: '2,11,2,8,2 metakit/lowered@30 metakit/lowered-structured@4 9',
        hash: 'fe9ce008ec767a5fe8af8c6db1a3a19113670d4593e89c5b7e44ba24c82f407b',
        unchanged:
          'a key that holds still has the text it had: its copy has the same parts, asked the same question. Only a key that answers otherwise when read again, which now has the text it was admitted as, and one that holds itself, which was followed for ever or refused by its Schema, are told apart',
      },
      {
        version: '2,12,2,9,2 metakit/lowered@31 metakit/lowered-structured@5 10',
        hash: '259dce3902ae1771e1d332f5986598424069fe875a235ae35a9f44ccc805b286',
      },
      {
        version: '2,13,2,10,2 metakit/lowered@31 metakit/lowered-structured@5 11',
        hash: '7528117c64fcb01b7cf99295deb946daccf4b0dc7bfe3bca3a73cb2262a324fa',
      },
      {
        version: '2,13,2,10,2 metakit/lowered@32 metakit/lowered-structured@5 11',
        hash: '5152e4cd62e846f945ae4cc6b97da54df912dce32e3c431c99f86ea8d93e13e3',
      },
      {
        version: '2,14,2,11,2 metakit/lowered@32 metakit/lowered-structured@5 11',
        hash: 'ce4bb1dfa574628bd788f1fb53b1739410f7e843e9fc480be736d2db28d214b0',
      },
      {
        version: '2,15,2,11,2 metakit/lowered@33 metakit/lowered-structured@5 11',
        hash: '828de8295300b021d568bb47624d485c9f09063c36f4871dfee184a103c8e9df',
      },
      {
        version: '2,15,2,11,2 metakit/lowered@34 metakit/lowered-structured@5 11',
        hash: 'a4eb945717115455d98e9a78cd97d7a4297b57939c52d338baadc674416525f4',
      },
      {
        version: '2,15,2,11,2 metakit/lowered@35 metakit/lowered-structured@5 11',
        hash: 'a419bdbb309cfa812fa543f0dcb6730a49b4decfd87b81f08a4c0273632a6b80',
      },
      {
        version: '2,15,2,11,2 metakit/lowered@36 metakit/lowered-structured@5 11',
        hash: '3e22355266085db2060c0eb822fad308e498b6ca215986d323246f57da9b9fee',
      },
      {
        version: '2,15,2,11,2 metakit/lowered@36 metakit/lowered-structured@5 11',
        hash: '1c1e9b9a1a7a882d6b30296f8e8e3d900e72ec239581d6e3404e7bfc3f4f7300',
        unchanged:
          'The front visits the same emit terms and keeps an unchanged entry by node identity. Field order, condition and generated JavaScript are unchanged.',
      },
      {
        version: '2,16,2,12,2 metakit/lowered@36 metakit/lowered-structured@5 11',
        hash: 'e1ab885e7340dd794e8bfca72ad4c3f410aebac2703ca3a5255730ebc770d5cb',
      },
      {
        version: '2,16,2,12,2 metakit/lowered@36 metakit/lowered-structured@5 11',
        hash: '9bc0f2fdbe2a81ebed77f42afb938dd1498e919ab4c8fc3de3a64836f8adee1d',
        unchanged:
          'An immutable copy read in full at an alike place needs no further projection when its text and zeros are canonical. Writes still check each alternative and use the same refusal on disagreement.',
      },
      {
        version: '2,16,2,12,2 metakit/lowered@36 metakit/lowered-structured@5 11',
        hash: '66dbf1713a2e1f9f5ff023709d2930985b1d373822ac12e3f38a226e48371e27',
        unchanged:
          'Flat, unopposed union moves still run the receiving field plan. The direct read requires complete coverage, admission and canonical text and zeros. Ambiguity, projection and failed checks retain the same walk and refusal.',
      },
      {
        version: '2,16,2,12,2 metakit/lowered@36 metakit/lowered-structured@5 11',
        hash: '598d55c637297d82f3571558f6acd1e836de257f607865d99e8ec16ca8dd052d',
        unchanged:
          'A printed write checks its own member even when it reuses the source layout. At a union root the form check already selects the first admitting member and reports the same failure when none admits.',
      },
      {
        version: '2,16,2,12,2 metakit/lowered@37 metakit/lowered-structured@6 11',
        hash: '0e97239be1673e55a119f8b8ee4743b6623af609522bdbbc67d6994b899d7527',
      },
      {
        version: '2,16,2,12,2 metakit/lowered@38 metakit/lowered-structured@7 11',
        hash: 'fa80d4f2cb0f360b9cf3639bdbb942e643720327ac7dc4bb9aa603ff1f8d6f76',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@38 metakit/lowered-structured@7 11',
        hash: 'f4bb128bddbe160c57c273c1187f59b3ca750b5ee6d1f7909ac4900c6910b2aa',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@39 metakit/lowered-structured@7 11',
        hash: 'f0cb6309648bf04d026ded26f4bb2aa1e15fc801c2f863a8783243765bcfc16c',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@39 metakit/lowered-structured@7 11',
        hash: '35a64bcf4ef05e1079ee103e223311cb3df434c617fd4b4a3f6f25271c1da4fc',
        unchanged:
          'The page applies the same plans in the same order to tuple positions, list members, declared fields and remaining keys. Unchanged rows still reuse storage.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@39 metakit/lowered-structured@7 11',
        hash: 'ca39af1ee973a23f4151b6d6e7a44c9a222abb921e2feb6ff50f24004d088369',
        unchanged:
          'A defective key selection now refuses during lowering. Successful plans and the page runtime are unchanged. Evaluation 74 separates target identities.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@40 metakit/lowered-structured@7 11',
        hash: '79743c51d88c2863c8383292092ffd03478344ec413db4d17f9079f6a50b20d8',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@41 metakit/lowered-structured@7 11',
        hash: 'ec7a22b382fe1c9d20db214c511ebc8c266b7c31c328919ef6d21a4a6c62d6ab',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@42 metakit/lowered-structured@7 11',
        hash: '1c5d130bb4f6d1abfb6b934b421eac5fa2cb8c3d52a7b9888c95eb89677cd2bb',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@43 metakit/lowered-structured@7 11',
        hash: '3616e95ff93932e52f0f6a1e4cd81f77f720b9c23db2234ecadd166c3e805f01',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@44 metakit/lowered-structured@7 11',
        hash: '3cc93d7370fcd034446c8fd78255a9fcf538cfd54a6d24449de27cca55b72cb8',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@44 metakit/lowered-structured@7 11',
        hash: '502734dce6ea6de96ef283a4fc6af200eb6cc2d5889cd723e9b7285e52343e8b',
        unchanged:
          'Class reconstruction requires live declaration makers. No portable instruction, JavaScript rewrite or lowered write changes.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@44 metakit/lowered-structured@7 11',
        hash: 'd5f7e5f5c99f7e4bdcfb06128a3f0ddeb9c3526338e9df60542f81b1e73247b5',
        unchanged:
          'Lowering reads each guard, write and migration transform through the checked reader. It passes the same nodes to the front passes and emits the same JavaScript.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@44 metakit/lowered-structured@7 11',
        hash: '7d7ecf1ea81f035f9269f0669f42ac60588446a322a5f7d8b4ecc7351fe60d04',
        unchanged:
          'Input and supplied checks and writes are lowered before the shared state check as before. The two stages use the same hoisted plan and the generated failure returns are unchanged.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@44 metakit/lowered-structured@7 11',
        hash: '9ee46eddad6e904a6c24e423f2ff91cd432a79d77e132bd64ee9b44cdff68332',
        unchanged:
          'Front passes wrap the rewritten node on the general expression prototype and retain the original metadata. JavaScript lowering still takes that node, including the sign of a zero literal.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@45 metakit/lowered-structured@7 11',
        hash: '50a27530bfbbc06836e64cf14fb7b40f3f8421e6acd051a64a04394255b16318',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@46 metakit/lowered-structured@7 11',
        hash: '261fce9e2e83abab9573cbe0a0ea81469e412f3fadb27b2a888e0cbd12ad140f',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@47 metakit/lowered-structured@7 11',
        hash: 'a3cc606390109555b0814048bc540d3985d44b9873a3bc4037bb817653559edd',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@48 metakit/lowered-structured@7 11',
        hash: '77a1aafa9cdb0c7db64b632dffdf564ac3b44229aae834e5eefc6b043230a27c',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@49 metakit/lowered-structured@7 11',
        hash: '4eeb61cfb0408681fea6e3bb574d777c360b9932ce0ea035a543745acadfd042',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@49 metakit/lowered-structured@7 11',
        hash: 'd01941b19fc42fba4a4a1f650c1051273ccedf8d66a488a72e1a8db9f2a882c2',
        unchanged:
          'Movement between record places uses the same read and storage checks in the same order. The emitted calls are unchanged.',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@49 metakit/lowered-structured@7 12',
        hash: '5e7f5ada1ea8593fa9f24c97e86ce2b5c5d9d47832e890ef8efcc4f2982b25ee',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@50 metakit/lowered-structured@7 12',
        hash: 'f0726cf2067b9c01b0e6b283a7aa81bc8b1d5979601aaa59b39d8e86a3993ee8',
      },
      {
        version: '2,17,2,13,2 metakit/lowered@50 metakit/lowered-structured@7 12',
        hash: '3e0f75285041a2b36e6e6d9b1124da17e33bc190816a4385427c31029b194ad5',
        unchanged:
          'The Schema ownership module now records the sources a plan can reuse. JavaScript lowering reads no such records and emits the same instructions.',
      },
    ],
  },
  {
    id: 'passes-sql',
    keys: 'a target identity and every lowering kept under it: the SQL passes',
    roots: ['sqlTextPipeline.ts', 'sqlPieces.ts'],
    through: ['evaluation'],
    sites: [
      'sqlPipeline.ts#version-literal',
      'sqlTextPipeline.ts#version-literal',
      'sqlPieces.ts#version-literal',
    ],
    history: [
      {
        version: '1,1,1 1',
        hash: '31a0f28a93456b5c25d11a5286ac163bb496a30499b9953268d2c52a1413732e',
      },
      {
        version: '2,2,2 2',
        hash: 'f03db71583fc04f7b5a6009a8e6184cb7e858a566fe36f8dad63d29a2e0b7954',
      },
      {
        version: '2,2,2 2',
        hash: '05b35a8919f40aa07ae3600473348197797fbd435231e2fe59cbd2fe83244d34',
        unchanged:
          "the step's copy keeps a None of its own, equal to Effect's: no pass's output changes",
      },
      {
        version: '2,2,2 2',
        hash: '7473d22606701bfb1babdd3108eafa7df0a6fae5701ac7a7b3ae54a491f3e309',
        unchanged:
          'abstract/replay.ts gained an export (`outside`) and abstract/readers.ts a re-export of it and of `covers`, for #891; the SQL passes import readers.ts for `structsOf` alone, and can.ts changed in comments only',
      },
      {
        version: '2,2,2 2',
        hash: '98537ada1d36690848499771452bb934afaacb8a07e8c224bd527b1a12fd8b55',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: '2,2,2 2',
        hash: 'fa8d3a7046ed8fd387a82c617b311d261f6b5b0d8d66f7d61a53c3efb2573cbf',
        unchanged:
          '#892: Rec.make, Transition.replace and Machine.each ask absentWriteOf whether a null leaves a key out; what changes is the field spec those builders write into a definition (its omitNull), so an affected definition, and every key over it, changes with it, and no answer stored under an unchanged key changes',
      },
      {
        version: '2,2,2 2',
        hash: '71292f884861b673233e8dfb8b0560472188e90c9d3329d394a6b8927b08a096',
        unchanged:
          'residualize and the judge ask one rule for the list operand they keep whole (`keepsGivenOperand`, `ops/eval.ts`, #897); it answers as both copies did on every call (the judge`s "a part is open" was residualize`s caller`s "not every argument known"), so no residual, verdict or pass output changes',
      },
      {
        version: '2,2,2 2',
        hash: 'eb97e82dc897b51e4bd0bc471d48c19c309ad9aa745c16e673294d358bc87778',
        unchanged:
          'EVALUATION_VERSION 4 (#915) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan that leaves an undeclared key out (`closed`, the row-local keyed path, a migration held by that plan)',
      },
      {
        version: '2,2,2 2',
        hash: '277439c87c546f8ae5803ef97a7dda91f000457aa8b334184ad4b1caf8745607',
        unchanged: 'build.ts also exports the kernel`s same (#893); no SQL pass calls it',
      },
      {
        version: '2,2,2 2',
        hash: 'a0893082e7c9054df981ab0c9587c9000321cb9905edfd66c8aafa420b1a2f45',
        unchanged:
          'key identity reads one kernel (`keyRow.ts`, #900): evaluation`s scalar key, key text and duplicate refusal are what they were (the refusal`s words were already the kernel`s), Machine.each`s duplicate refusal now names the key as a keyed list reads it, a path no Keyed or admitted start reaches, and Arr.keyed`s decode issue reads in the kernel`s words, a Schema message no key stores',
      },
      {
        version: '2,2,2 2',
        hash: '72ec46f1f6f0964b22dc9b541f8f25886d93a5b00b3ada3498c63d6fd0ef5cd4',
        unchanged:
          'the builders of #892 read absentWriteOf through absenceOf (its absentWrite), the same answer; nodeText takes back its own copy of the plain Option rule, the same rule as plainOption: no answer changes',
      },
      {
        version: '2,2,2 2',
        hash: '8fc4308c33af2f451469a42d47961b5b7bd07ab774f69f648440dfa92d554fad',
        unchanged:
          '#896: the builders that made a path node by hand now give it the read forms Path.make or Path.compose would (readForms, joinedReadForms, Node.formsInserted); a node that gains forms carries them in its key and hash, so a definition whose reads change is keyed anew and no answer stored under an unchanged key changes',
      },
      {
        version: '2,2,2 2',
        hash: 'bdbc361a9239be4f9f6b4fbba54d5255d1603387f04d4df43df049f2b5ae140f',
        unchanged:
          'EVALUATION_VERSION 5 (#916) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan at a union of an Option and members that hold none (`optionBeside`, `storedInside`, `holdsOption`)',
      },
      {
        version: '2,2,2 2',
        hash: 'afc98525e3a57c98bf30f39c93b8d86a66f7ec565625c3f2394d60ccdd1debcc',
        unchanged:
          '#915 at `Path.set`: `Path.set` runs the writer`s plan (`writePlanOf`), and its light interpreter (`holdOptionAst`) and the resolver the keyed and set annotations carried for it (`findHoldPlanOf`, `holdPlanOf`, `SetListInfo.holdsOf`) are deleted; no evaluation, step, check or lowering runs `Path.set` on a Schema path (its callers in `src`, `prove/witness.ts` and `transitionObserve.ts`, write raw paths, which take no plan) or read that resolver, and no plan changes: no stored answer changes',
      },
      {
        version: '2,2,2 2',
        hash: 'd1909290d31ae29daf029807635e445c0dbcd8ed6fa50302fd437a924d35b8cd',
        unchanged:
          '#913: the whole check`s walk (`wholeCheck.ts`) takes a `Leaf` question for the places it does not go into, which only the domain (`covers`, `outside`) asks; a step`s check passes every leaf, as before, and `unwalkable` moved unchanged to `wholeCheckWalkable.ts`: no stored answer changes',
      },
      {
        version: '2,2,2 2',
        hash: '65b1ee71f2e5c0b23663c208e98526a4134e7e477c4a65ae2323a68fb2253cfc',
        unchanged:
          'EVALUATION_VERSION 6 is part of every key this row`s answers are kept under (`Target.identity`), so each lowering kept before is retired by it; this row`s code moved with the test a union holding an Option beside other members tries its members by (`typeAdmits`, which answers as `Schema.is` with no parser and refuses a template literal or an index signature where the plan is built)',
      },
      {
        version: '2,2,2 2',
        hash: 'ecfe05a4a27a46f4be3553425d518645776f0fe0d79595515f70d9cbbde75863',
        unchanged:
          '`takesExactly` moved from `variantWrite.ts` to `writeHoldsOf.ts`, beside the new `storesExactly`; only the checker and the prover call either, so no SQL pass lowers differently: no stored answer changes',
      },
      {
        version: '2,2,2 2',
        hash: '768bb78de7ebcea24ca5a0cd62aaee172ce35377220da12e34f1074d0aa56acd',
        unchanged:
          'EVALUATION_VERSION 7 is part of every key this row`s answers are kept under (`Target.identity`), so each lowering kept before is retired by it; this row`s code moved with a set write keeping the held set only when it stores the same set (`setHeld.ts`, `sameStored`, #893), which no SQL pass prints',
      },
      {
        version: '2,2,2 2',
        hash: '3e39e61ef59cc7d81240175ef939b8a4b596ff4f8b702ffa17cbbfdb7583910c',
        unchanged:
          '`CheckingStages` moved to `writeStepOrder.ts`, which SQL already walks, and a node`s key reads the one `Absent`, the same stages and the same symbol (#889, #887): no SQL pass lowers differently',
      },
      {
        version: '2,2,2 2',
        hash: '8688b5250127b9506720139f26b5d25213d3b52486ebb4e42a121e61d05ef15f',
        unchanged:
          '`makeSetHold` moved from `writeHolds.ts` to `setHeld.ts` and rides on `SetListInfo.hold`: no SQL pass calls it or lowers differently',
      },
      {
        version: '2,2,2 2',
        hash: '9c791bba3f8687dddbf1c8eb0ee483c8fdda6c4b2ce2f06e7656e8d7c297d291',
        unchanged:
          '#919: `writtenStage.ts` only affects the runtime `State` stage; no SQL pass has a `State` stage or lowers differently',
      },
      {
        version: '2,2,2 2',
        hash: '6f14b460964d07633237b3986498f5d311c83612c0eaad857c2a4f966db16ce9',
        unchanged:
          '#920/#921/#923: assembly admission check and loaded-arm `accepts`/`keeps` preservation do not change SQL lowering',
      },
      {
        version: '2,2,2 2',
        hash: 'eb9641f99f74cb3c982f9af17e3bb4e634e3877c57d35370103b5b57ad455996',
        unchanged:
          '#922/#924: `abstract/afterWrites`, `readers`, `replay` and `stepCheck` changed for prover write-precondition ordering and replay emits; SQL passes import `abstract/readers` for `structsOf` alone and lower identically',
      },
      {
        version: '2,2,2 2',
        hash: '8cfad95384990262ae53a38bcd01304686a3979a4676f83a465e231fc91bf374',
        unchanged:
          '#912: `abstract/refusedBranches.ts`, `replay.ts` and `stepCheck.ts` only change `Abstract.checkTransition` witness replay for `Unknown(refused)` conditional writes; SQL passes import `abstract/readers` for `structsOf` alone and lower identically',
      },
      {
        version: '2,2,2 2',
        hash: 'f986c60a701f8f100bf64fd8de8f1c3ca73a3fe872f1d57aeb4e729fd3df33b0',
        unchanged:
          'can.ts review fixes (H1-H2, M1-M4): reader-option hardening in `copyWalk.ts` and `lookupPartial` refusal propagation on hostile/unreadable inputs outside `covers` do not change SQL lowering',
      },
      {
        version: '2,2,2 2',
        hash: '4d2cd2e8d79f6b9422d9987aa9999f0641d2d9bfdab1b48b60f78058874a39d2',
        unchanged:
          'Wave 1 Codex fixes (H1-H4): `transitionAssemble` write-target enforcement and `transitionPreserve` recorded-admission preservation do not change SQL lowering',
      },
      {
        version: '2,2,2 2',
        hash: '1ac0917e525898ab3f240ae4325be6139f887daef1ce461932224ca0dcec2887',
        unchanged:
          'Artifact decoder review fixes: pure `holdCompatible` and `hasWrapperChecks` moved unchanged from `abstract/recordFits.ts` to `writeHoldsJoin.ts`; SQL lowering is unchanged',
      },
      {
        version: '2,2,2 2',
        hash: '50d4d0518578ac7cb8ee87d9205b7e27afe6f99fef40f79acb9253c854f72dc7',
        unchanged:
          'Wave 1 confirm fixes: `Transition.assemble` snapshot, `Keeps.recorded`, and `Machine.each` starting-row guard fold do not change SQL lowering',
      },
      {
        version: '2,2,2 2',
        hash: 'b1f584c560401a9b1836376435bc65ec15417525c4d835321c1b0d7277241f2b',
        unchanged:
          'can.ts confirm fixes: extracting `readerOptions.ts` and explicit traversal threading do not change SQL lowering',
      },
      {
        version: '2,2,2 2',
        hash: '80b7fb7c501fc53fd8beaf5998417ee2d1c9c5a8e313ce361084b260a67d22db',
        unchanged:
          'Artifact decoder confirm fixes: `hasWrapperChecks` in `writeHoldsJoin.ts` is not called by SQL passes; SQL lowering is unchanged',
      },
      {
        version: '2,2,2 2',
        hash: '9c81eaa11239f8ff3c7fdd6ca460e7ff9518b82fd8766edaaa4ec6dc6039c0f4',
        unchanged:
          'W12 item 80 (a) closed transition algebra & Wave 1 Round 2 closure: sealed `RecordedAdmission` and `transitionPreserve.ts` transforms do not change SQL lowering',
      },
      {
        version: '2,2,2 2',
        hash: 'c89b3491dc75d0d833f9cf5af1fb8d8ec458fa2309727eee2245f69ea3ba03fd',
        unchanged:
          'EVALUATION_VERSION 8 (row 296 Step 2, #904) is part of every target identity (`Target.identity`), so every SQL lowering kept before is retired by it; the SQL pass modules themselves did not change',
      },
      {
        version: '2,2,2 2',
        hash: '4da58bc0a713d6facc3dd2d7c2b7b75885532e85bd62a825a47d5d1b13643dff',
        unchanged:
          'Prove/Abstract/Mutant audit fixes (H1-H2, M1-M3): `abstract/readers.ts` re-exports `observeTransitionStep` for `Prove` witness replay; SQL passes import `abstract/readers` for `structsOf` alone and lower identically',
      },
      {
        version: '2,2,2 2',
        hash: 'bf628e7d974650e0c567afb22621c37fd9616ccd892f46b90a34817709e43bb5',
        unchanged:
          'Pairs/Change/Footprint/Kept audit fixes (H1-H6, M1-M5, L1): `build.ts` exports `canonicalDistinctKey` and footprint reads/writes are frozen; SQL passes lower identically',
      },
      {
        version: '2,2,2 3',
        hash: 'a92ae8a3577b32fc7a642e6b1c15352a4ef4babb54d591782b964f82431fc021',
      },
      {
        version: '2,2,2 3',
        hash: '81e026af66b8e16ce9148dfedbea5d498c94e7bc1b8b32464963e2e7bb2f0826',
        unchanged:
          "a transition's obligations are sealed, frozen to their leaves and checked before a transform reads one (transitionRecorded.ts), which changes which carriers are refused and no answer over a transition MetaKit built; a write taken from a loaded transition keeps what it must find when it is assembled again, and the executable hash covers that where a state is recorded, so such a definition is keyed anew: no answer stored under an unchanged key changes",
      },
      {
        version: '2,2,2 3',
        hash: 'f20b3a388c4a174d26df0608e9c6f1c7ee1b030a9ee5bb2b7d76b56bbad74b4e',
        unchanged:
          'policy audit fixes (W12 item 80 (d): A1, A3, C1): a policy and the terms and Schemas it holds are frozen when it is made (`schemaFreeze.ts` also freezes the type side of every node it reaches), and its tables hold own names only; freezing changes no node, key or answer, and a policy that lost a restriction named `__proto__` now conjoins it, which gives its rules other keys',
      },
      {
        version: '2,2,2 3',
        hash: '2a2657a229370b6313d7ebd7e11d66dd908bac853066f4cc83b7e45db11d2c30',
        unchanged:
          "Compile Round 2 confirm fixes: the SQL passes reach only the keyed table, whose rebuild now reads its rows' keys; no pass builds one",
      },
      {
        version: '2,2,2 3',
        hash: '5d63b1f0ca1fe3dde13b141c17ebc8f944afa78ac12ac9526342eda83bf94efc',
        unchanged:
          'the callers of evaluation run an Opaque through `ops/opaqueView.ts` and read a policy through `readerPolicy.ts`, split from `readerOptions.ts`; SQL refuses an Opaque by name, and the policies MetaKit makes answer as they did: no stored lowering changes',
      },
      {
        version: '2,2,2 3',
        hash: '601af5ab3509fc9808c5f269fb2fd12004205597d6ce5242931f8d5756677582',
        unchanged:
          "`Compile` ends each front with `Normalize.pass` (`frontOver.ts`), and its lowering no longer writes a literal `-0` or `undefined` canonically itself; the standard front holds that pass already, so it prints and answers as it did, and a front of a language's own is keyed by its passes",
      },
      {
        version: '2,2,2 3',
        hash: 'c8ad29107463b0b5eb613bc71066cc11d01e04ef93b7986a154c70793a9d1416',
        unchanged:
          'whether a check is only a length is asked through `isLengthCheck` (`passes/shapeSchema.ts`), the expression `ops/textChecks.ts` held itself, moved: every check answers as it did',
      },
      {
        version: '2,2,2 3',
        hash: 'f1b700c93e19e10bd81e446ada2aacbbd43b0342dffbf87b2f90cc76d42c166e',
        unchanged:
          'EVALUATION_VERSION 9 (#926) is part of every target identity (`Target.identity`), so each lowering kept before is retired by it; this row`s code moved with the writers` plans, which keep the form of absence held, their Schema readings split onto a leaf (`writeHoldsShape.ts`), and the leaf a row`s field is put through (`putField.ts`)',
      },
      {
        version: '2,2,2 3',
        hash: 'ff7b65335547b44ca6f8c4d88bcc7e220a6af1f9c80af4cbbbb9cf1c0a3fe57b',
        unchanged:
          'an Opaque node says whether it gives a term or a stored state (row 303), and the logical domain has no arm for the deletion mark; SQL refuses an Opaque by name as before, so no stored lowering changes',
      },
      {
        version: '2,2,2 3',
        hash: '2feaccc8c3e078ea6ef795135d827c136d99e791c2740bad108a9c5c7bcb20df',
        unchanged:
          'a law`s run over sampled values counts the samples both sides answered (`comparedCases.ts`): a check of an operation, which no kept answer reads; SQL is lowered as before',
      },
      {
        version: '2,2,2 3',
        hash: '351dcabaee497ca5f7d660e6dec422fd95c487d3620a09e65c289c24e8614590',
        unchanged:
          'assembly is split in two modules: `liveParts` reads what the Schemas owe, `assemble` (`transitionReassemble.ts`) composes a carried admission beside it; every record holds what it held, so no stored answer changes',
      },
      {
        version: '2,2,2 4',
        hash: '624402152aeca817a6d8cc8d926328a557bb8b92fa26504ffc53984b2a9980ff',
      },
      {
        version: '2,2,2 4',
        hash: 'a89caa3e61fe0247e2c5487dd3ea30a045721f7dc05b5f0b56017e760a070be2',
        unchanged:
          'only how a built-in is captured at load changed: it is read then, in a call a bundler may drop',
      },
      {
        version: '2,2,2 4',
        hash: '3a6647b29be4cb1561cc40f85c2a3866470699de007bc5815a1274c8d2345b99',
        unchanged:
          'a keyed list built again from its rows keeps whether it is known whole, and a part-known one of another declaration is refused where it is written: both happen when a write runs in memory, and the statement kept is the same',
      },
      {
        version: '2,2,2 4',
        hash: '7663c66d9f1de930e91f3779576d32eab8da2e1ef4a5bc9f84a9b4154ff09933',
        unchanged:
          'the foreign operations a term runs are found by one walk in `nodeReads.ts`: no SQL pass asks it, so every lowering is the same',
      },
      {
        version: '2,2,2 4',
        hash: '149c523218dcc1ecbd81bef7af4d41b1dcaaae89bf11220d8eef361cad375f2c',
        unchanged:
          'the check that an opaque body wrote only the places it declares reads a list row by row: it runs in the body`s own step, whose answers are not kept; SQL refuses an Opaque by name, so no stored lowering changes',
      },
      {
        version: '2,2,2 4',
        hash: '7405adc8342f689d32ff6c3df4950dad9ee442357522374485329002ebaeb41b',
        unchanged:
          '`isOwnHold` asked what the lines around it settle and answered as they do (`replay.ts`), so every replay names the kind it named; no lowering reads one',
      },
      {
        version: '2,2,2 4',
        hash: 'eaa6bb1c4eed4a39d48b995ef8070e6670a43a70c7ba425fc8a496a3600fd28c',
        unchanged:
          'the check that an opaque body wrote only the places it declares takes two lists of different kinds as changed whole: it runs in the body`s own step, whose answers are not kept; SQL refuses an Opaque by name, so no stored lowering changes',
      },
      {
        version: '2,2,2 4',
        hash: '37dc206c84a9249d1b34331ec955d6c50d1a8b47c11df09079eeece10ae12d7e',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '2,2,2 4',
        hash: '88e23390b139f2a089f4efc5f37a21e1eb8c1764bc159a0b3c3f56e4342c8345',
        unchanged: 'The text of one refusal; every answer is the same.',
      },
      {
        version: '2,2,2 4',
        hash: '239259585ef7e9f2c7e80985cc448df48d11943e3392e9de06aff833adfeae00',
        unchanged:
          'a claim`s cases are counted for each of its parts (`comparedCases.ts`), and evidence is issued only for a claim so counted: what a check of an operation or a write reports, which no kept answer reads; the pairs reader`s version moved with it',
      },
      {
        version: '2,2,2 4',
        hash: '95dc0ddd2465d3f64eaea9a5c402afdf5021110dfb06acbe86c75fe5861cf039',
        unchanged:
          'a literal written into DDL (`inlineLiteral`) is read as a bound one is, a lone surrogate as U+FFFD: no kept statement holds one, since a `CHECK` is written from a Schema whose text SQL already reads so',
      },
      {
        version: '2,2,2 4',
        hash: '1e9799fb7ea807f6ead5b25dff9aa7f7f223a5e40aa3fcd3753a19c15fa44f56',
        unchanged:
          'a value is a keyed list only where this copy of the package made it (`loweredTable.ts`): a list made here is read, stored, hashed and answered as it was, and a value that only carries the mark is refused, where it was read by what it said of itself',
      },
      {
        version: '2,2,2 4',
        hash: 'ceb9e91a079489d5805d3b561e9b5036aae0a2452ebbd2f494c16bad5fbbed02',
        unchanged:
          'SQL stores a literal null as it did; a union of several Options is held as evaluation now holds it, whose version (14) is in the identity of every target.',
      },
      {
        version: '2,2,2 4',
        hash: '6760bc0898ec1f0e05927fc75615ec59706a008ac514a4128df6bbedd62d0432',
        unchanged:
          "no answer changes: the standard checks are rebuilt over Effect's own constructors and compared with its revivers, `Match` is a `switch`, and the rest are pure annotations, which are comments",
      },
      {
        version: '2,2,2 4',
        hash: 'db97444392faa2a1147b7aa34504dd460b5bceb9eae546112f5e74e9c9ca00b3',
        unchanged:
          'which index signatures a key falls under is asked of one leaf (indexSignatures.ts, #939), by the same call of Effect the walk and the copy made before; no statement a pass writes changes',
      },
      {
        version: '2,2,2 4',
        hash: '39df972b335e9d7f5f7d08b54d782a090ab550114980c0e0fdc32a9dea8e63d1',
        unchanged:
          'A transition no longer carries a second, keyed-only copy of its hold plan, which nothing read; what a write stores is as it was.',
      },
      {
        version: '2,2,2 4',
        hash: 'aa2b4187fd2b93fbd3c53149eb0669ba8b1ff4dbc0170c64a229bc425c3ca31d',
        unchanged:
          'a function a caller wrote is handed copies of what it could change (`handedOver.ts`): one that changes nothing it is given answers as it did, and one that changes its argument is one no identity names, since its answers then hung on the calls before',
      },
      {
        version: '2,2,2 4',
        hash: '0a049045c18f54ef2113971e4b977718d1d6a54a42cb59a8206e2f36ce3ea605',
        unchanged:
          'a reader given no implementations reads the one empty table; what it answers is unchanged',
      },
      {
        version: '2,2,2 4',
        hash: '9edc07ffa3f4101799a010f78b7763163ad15484b0cd31c3353ec016b0c9f783',
        unchanged:
          'Whether a value is an Option has a function of its own; what evaluation reads of one is as it was.',
      },
      {
        version: '2,2,2 4',
        hash: '0a049045c18f54ef2113971e4b977718d1d6a54a42cb59a8206e2f36ce3ea605',
        unchanged:
          '`heldOption` stands in a module of its own, and is no export of `./build`: the function is as it was.',
      },
      {
        version: '2,2,2 4',
        hash: 'fb3a5ade1911393f791927709e894be94c49056a4eff4ca82d90dfc167f245c6',
        unchanged:
          'the leaf that names the signatures of a key (indexSignatures.ts) gives the declared field beside them as well, and no module asks it for that yet; signaturesOf answers as it did',
      },
      {
        version: '2,2,2 5',
        hash: '9c44e3da8d0a0bdc3c2c1f30a4ae9aa89ce6679bfd4f9ae1a33978f8ce20f11c',
      },
      {
        version: '2,2,2 5',
        hash: '44ffa60ad01dd5b3c677482dfd4e9dee5e6b82c1ff4dc5127577998dc4c0de9c',
        unchanged:
          'every reader asks a list of checks for a value where it asked one (`transition.accepts`): a transition made from Schemas alone holds the one check it held, lowered and asked as before, and one made from a loaded definition is keyed anew by its hash (`transition@7`)',
      },
      {
        version: '2,2,2 5',
        hash: '577e5899805ffca886acaca4452983d2c475bcea16b2b20f83f9771ce109c915',
        unchanged:
          'the domain leaves out a value its Schema refuses once a step has read it (covers); no checker decides otherwise, so a True kept under this version is claimed of fewer values and a False still names a step that is refused',
      },
      {
        version: '2,2,2 5',
        hash: '9496474d92f0701c3af418ed5348e2543088e9286af7b9844e7dcfb09af9a3ed',
        unchanged:
          'a tag of a definition or of a listed check is looked up among the names this version knows and refused otherwise: what MetaKit writes loads and answers as before',
      },
      {
        version: '2,2,2 5',
        hash: 'e63780ff20863e374bdf58123357586c59867b9ca01fd944b2d2a9a5c5f00496',
        unchanged:
          'a throw while a state is read is refused, and a carried place is found by one walk; both only where no Schema binds the root, which no stored or printed step has',
      },
      {
        version: '2,2,2 5',
        hash: '5d76097a4f30eb66981fa4a72c1460f1f37624f8dec9311db55c53fccd3fe713',
        unchanged:
          'the limits a caller gives are asked whether they bound anything; no pass reads one, and the SQL is as before',
      },
      {
        version: '2,2,2 5',
        hash: '8874c165592c4d37c4e7ea847e443f023b6f26b1a01dfe9a90fc1c3c5d46fa1a',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. Only the answer for a record that spells Effect`s key moves, and every key that holds this version holds the evaluation version too (`proofKey`, `Target.identity`), which this commit raises',
      },
      {
        version: '2,2,2 5',
        hash: '191013d38aaecb3a3a517b8d7966a365e051a731e4e50a0fdd2858be6d587283',
        unchanged:
          '`./build` exports three functions more, and `effectValue.ts` says what a `Cause` is: nothing this version stands for reads either',
      },
      {
        version: '2,2,2 5',
        hash: '31d6d6d32040fcc9bfb2130ee7560c8a06a2a015913cf2258c88b859147b1941',
        unchanged:
          '`Keyed.fromTable` throws for a table a page keyed by a selector, and a reader of such a table says so (`bySelector`); the text of a selector is the same, with a narrower type: no other list or table is built, read, stored or answered otherwise',
      },
      {
        version: '2,2,2 5',
        hash: '1598aba81325af98fc4bb88ea1abd08ff1729c0a812d2ec976baf488f6cb3a69',
        unchanged:
          'A rule is put under the row prefix with that prefix`s own forms, storage for the default `row`, so the statement is the same; a lifted step has another hash',
      },
      {
        version: '2,2,2 5',
        hash: 'bc2418f9a4d19a3235586aced2228f6529cca88f0e1cff274bd8a54ab2f0fcfd',
        unchanged:
          '`abstract/fits.ts` asks of a literal as written what a field stores; the SQL passes take `structsOf` alone from the checker, which reads a Schema`s members and calls no `fits`, so no literal of theirs reaches the changed line',
      },
      {
        version: '2,2,2 5',
        hash: 'cd2dd84546894500366423c03e43291467860c4f32b905e101723f7b133f788d',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: '2,2,2 5',
        hash: '49cdf9e4ad0c35715395703330fe39dee57e7daa3f0b6ab9601f06edc6ae3d34',
        unchanged:
          'the members of a set are sorted by one order (`nodeOrder.ts`) that also places times, zones, decimals, durations and bigints: the scalars, lists and records a literal or a solver model can hold sort as they did, so what this reader answers is unchanged, and evaluation has a version of its own for the rest; the question whether a Schema declares a set has another name, and the order of text a module of its own',
      },
      {
        version: '2,2,2 5',
        hash: 'dabd38aa22166ceb2fbdf04c07dc5043b10aaecc2dddbae5a3e6d91593d8ee08',
        unchanged:
          'A match by tags over a union that may be absent writes its tag with the literals alone, and `Rec.pick`, `Rec.omit` and `Rec.with` of a record that a step or a fold reads beneath a place that may hold none ask whether it is there, and of one in a case on its variant ask no longer: each such term has another hash, so an old key matches nothing. No other term changed',
      },
      {
        version: '2,2,2 5',
        hash: '55c93660566732f1118caa1ac53fc4f564c52c2d1346c5c20b25814bb010b9de',
        unchanged:
          'a rewrite goes through mapNodes, mapRows and labelled in place of a copy of a node; the terms it gives are the same',
      },
      {
        version: '2,2,2 5',
        hash: '6a71a95b975544a59d29e7be0203c047f9c6df984084046c697d9c8d9ed820af',
        unchanged:
          'a table of implementations and a rewrite policy are read only where MetaKit made them; under a made one a pass gives the same term',
      },
      {
        version: '2,2,2 5',
        hash: '14d69da1454025121ea92e252d182aaabe6d79dd96ac7cc694c7ce0a6055cdde',
        unchanged:
          'whether two Schemas admit the same values has one answer (`schemaSame.ts`), asked by the readers of artifacts and of transitions this code reaches; no SQL pass takes one Schema for another, so no lowering changes; the annotation key of a rule is defined in `pathSchemaLists.ts` and read from there; its text is the same',
      },
      {
        version: '2,2,2 5',
        hash: 'dc9ceec83b254b0f897fcc7bc1e978375a3fbee86b2be950fc89f5dbee80e431',
        unchanged:
          '`sameCheck` knows a check again on a node with more checks; no reader this version stands for asks it. `sameValues` answers Same for Schemas that differ in words or in what their JSON Schema says, where it said Unknown: only a proof is kept, so every kept answer stands',
      },
      {
        version: '2,2,2 5',
        hash: 'bee9937ac319e38e3f2f0b2cc4a51ccdda08322b5a2a2a3fb86a0e103a8a96e3',
        unchanged:
          'that this copy made a part is kept in a private field of the part and no longer in a map beside it, and a list of one member or a rewrite with nothing to change is no longer built twice: each answer is the same',
      },
      {
        version: '2,2 2 5',
        hash: '674d579a105a4510131405b47c5f564af2b99ccb95c4f80bc4b9ae72c926ff4c',
        unchanged:
          'one renderer writes the pieces (sqlRenderer.ts, sqlColumns.ts), and the text form is a writer of it: every statement of fixtures/sql-statement-text.txt is the same to the byte; the text pass kept its version and moved to sqlTextPipeline.ts, so its 2 is listed apart',
      },
      {
        version: '2,2 2 5',
        hash: 'e4d85402631cf5cfdce8c5cbc52d092548991e0d2f0d9af2dfe8de25ad400f88',
        unchanged:
          'no answer changes: a list the platform module makes has a type of its own, and a step that threw on a set whose member is stored in another form now stores it, which no kept answer was made from',
      },
      {
        version: '2,2 2 5',
        hash: '2f83830fb9511c89c2ec76fb08e6dd0803a4671002a1d83dde87eecc01feef07',
        unchanged:
          'a combination of `For` over a tuple beneath a place that may hold none asks whether the tuple is there, so its term has another hash and an old key matches nothing; no other term changed',
      },
      {
        version: '2,2 2 5',
        hash: '7fc1475028024ed65c9dfae520b56fd8e7da7910abbd109186baf0f4767a15cb',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      // whether an operand fits its operation’s argument was yes for a check of payload Infinity beside
      // -Infinity, for 0 beside -0, and for one filter with no representation on two Schemas whose
      // annotations differ; it is no, which a lowering that leaves out a refusal rests on. That a kept
      // lowering rests on it is by reading: none was built
      {
        version: '2,2 2 6',
        hash: 'c4aa45403ac49da1ea7e1da14294532f87ea3fce5b4d87506fe39f15837eefbd',
      },
      {
        version: '2,2 2 6',
        hash: '780cf03c17b12f73460f8215beb1eb1284cb67dc8f7a6f11f46fdbb37a914d28',
        unchanged:
          'four types became exports and three values say theirs (TS4023): types alone, no pass runs other code',
      },
      {
        version: '2,2 2 6',
        hash: '42ba4cdb9c3fb5b9c2f0f71c7366661354a9db4cb8bc6ae8a7b4489f1670cde8',
        unchanged:
          'the renderer and the readiness walk ask one function whether two paths name one column: the same refusal in the same words',
      },
      {
        version: '2,2 2 6',
        hash: '95939786f2c53521238c0e445a8d72d5afcff870cac8d5611c469f8d4e69e9d5',
        unchanged:
          "a null, or an undefined, the Schema of a value takes itself without declaring it is one a state may hold there: a step stores it, and the checker, the prover, a migration's SQL and an artifact's reader allow for it, so a True that rested on such a place holding a value, and a module that deletes the key, are not served",
      },
      {
        version: '2,2 2 6',
        hash: '95096cf4b2f44b5cfb50a4e8630becf2299b96458876b1295947f2f0bcb6eeb8',
        unchanged:
          'concrete write checks now distinguish a literal star from its siblings. Opaque bodies have no stored lowering or proof, and the literal prefix tests for narrowing and change plans retain their answers.',
      },
      {
        version: '2,2 2 6',
        hash: 'fa3784a7d0f6f16e919c4a6112d44f147b3093a5b36a1d8a970ed081df53162d',
        unchanged:
          'a fold reads related rows under the symbol of its relation, not under a text key made of the name: SQL finds the table given for the relation itself, and prints the same text',
      },
      {
        version: '2,2 2 6',
        hash: '63af144d01fe541939e9357f4e2a4918afed762f6dcdf731969efc8fbe31284a',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '2,2 2 6',
        hash: '596b53557aaa5c799497c83574b5148cc0fde3957f67cec46deface15d343a02',
        unchanged: 'SQL still refuses opaque bodies. No SQL expression or binding changes.',
      },
      {
        version: '2,2 2 6',
        hash: '030ed2dccdca9cad545d1e4aeec8ba4800d98fd1b8fdd1b75c004f5168bccc3b',
        unchanged:
          'The numeric constructors check options once. Division, remainder and scaled multiplication still lower from the same literal operands.',
      },
      {
        version: '2,2 2 6',
        hash: '57db0d6aaf466cd8a379fa517deba1a9056d09010268cad75998d2d032868f86',
        unchanged:
          'The shared option module now takes assumption arrays for the abstract checker. No SQL lowering or printing pass consumes that reader.',
      },
      {
        version: '2,2 2 6',
        hash: '9bf47baa6b0de0dee302af1e76e966265802e3b3a8d05fa0f4a7d6bbe141e1d2',
        unchanged:
          'Admission reads supplied values before starting stored updates. The template is independent of those values and all SQL passes still lower the same admitted inputs.',
      },
      {
        version: '2,2 2 6',
        hash: '7b243e3a3c0499be4330f218382d00403ca6f7392e9712d68e86f7fba1c7930f',
        unchanged:
          'Counted values retain their scalar tags and skip null. SQL generation is unchanged.',
      },
      {
        version: '2,2 2 6',
        hash: '3c05bc5b11ba4ec3614f9b2daaef39be1913766dec3de075ea6ce90617fb81c0',
        unchanged:
          'The SQL passes still emit the same text and slots. No SQL literal carries a partly known keyed list.',
      },
      {
        version: '2,2 2 6',
        hash: '4ed3bd89e650ed5b68c5420f6b07731e0f74f5984bb8ff4f1d81a3833dec5bb5',
        unchanged:
          'The scalar key function moved. SQL key comparisons and bound parameters are unchanged.',
      },
      {
        version: '2,2 2 6',
        hash: '5e00ade33d6126556f3adcd68a695dfb44b1894955b4935c1e9d58b19baecb4c',
        unchanged:
          'The logical domain now holds the in-memory key reader. No SQL expression changes.',
      },
      {
        version: '2,2 2 6',
        hash: 'd5519120c946c1c26e8eb53eaa6c21556328ad28cb685af00820a81fd40e77ab',
        unchanged:
          'Keyed list rebuilds preserve completeness explicitly. No SQL key or row mapping changed.',
      },
      {
        version: '2,2 2 6',
        hash: '21499692dc0394e889ef752cb9031422d670d49d19fc6bd74d59f7446354d8d5',
        unchanged:
          'Table reader classification is internal to JavaScript. No SQL or key encoding changes.',
      },
      {
        version: '2,2 2 6',
        hash: '1fe68f322b99d4eae3d186df826f366cd026349fe39b93912045796dd9115f3c',
        unchanged:
          'SQL lowering and key representation are unchanged. Only in-memory table construction changed.',
      },
      {
        version: '2,2 2 6',
        hash: 'd211c575461005d90a5d4d9c764fd7a6d97d75730542933cd9d66366b32d470d',
        unchanged:
          'Table assembly now reads each input position once. The SQL translator and key encoding are unchanged.',
      },
      {
        version: '2,2 2 6',
        hash: 'a9a48823b945e7e78faf76606e94ff678b3f7cc136daba1923d3eb261c0f114d',
        unchanged:
          'Move selector matching changed in the interpreter and JavaScript compiler. SQL has no new lowering.',
      },
      {
        version: '2,2 2 6',
        hash: '8d8e69659ca3efb1603eaf68cc795c2f269d2f49826ca97608e46c75c4436829',
        unchanged:
          'The key parts and their ordering are unchanged. The new table reader operates on in-memory values.',
      },
      {
        version: '2,2 2 6',
        hash: 'ca5dce1b39d0d94dd5ccb210246e472f484b0e5066d1f86a66b31d0ad2c13b1a',
        unchanged:
          'SQL reads columns, never in-memory page tables. Its slots and generated text are unchanged.',
      },
      {
        version: '2,2 2 6',
        hash: 'e1a339fe37272d5a35932c88ac0ce17ffc9b5e894b408332c6c26217ddd7fb20',
        unchanged:
          'The SQL emitter accepts the same literal candidate lists and binds the same values.',
      },
      {
        version: '2,2 2 6',
        hash: '45b63c9c7d6312fbf360141c93059d760f8dca55b011bd8b4049f78f46728e26',
        unchanged:
          'Set lowering to SQL still uses the same scalar operations. In-memory tables are handled during evaluation.',
      },
      {
        version: '2,2 2 6',
        hash: 'a09b14aad021a44dcbba1b99061a04cdc185615659203949aa6981f81682b698',
        unchanged: 'The table reader dependency changes no SQL expression or binding.',
      },
      {
        version: '2,2 2 6',
        hash: '46cc7c51fa9636e719354c876f8cc0aaae8b24c67b896cb9c75edc6759a1231f',
        unchanged:
          'The supported SQL fields and their order are unchanged. The field reader handles in-memory tables and malformed input.',
      },
      {
        version: '2,2 2 6',
        hash: '01327f9772b08b9c65420ebbae9eb45b4a2b2a9d679d0f42237bb1c6351531f6',
        unchanged:
          'Explicit entry indexes live in memory. SQL still uses the primary key declared on the relation.',
      },
      {
        version: '2,2 2 6',
        hash: 'a5655cd3a37c05c834baeebeb69e2d0c6cf9dbf3d0d6452645ba8c2096ad2d4c',
        unchanged:
          'Append dispatches on in-memory table readers. SQL has no table reader and its lowering is unchanged.',
      },
      {
        version: '2,2 2 6',
        hash: '3ae03d5b0a8f0766198b1363139ed7f23a8ff1e8c975e7bb7248182153108b7e',
        unchanged:
          'The change concerns in-memory replacement by key or position. The SQL writer has no page index to maintain.',
      },
      {
        version: '2,2 2 6',
        hash: 'a77a789407769a235fb49575c342124cfad6f55d3adae129fd1323c3e9d1b6bd',
        unchanged:
          'The evaluator now moves rows in page tables. SQL has no such in-memory indexes.',
      },
      {
        version: '2,2 2 6',
        hash: '83f4e152f24e7f5078b19b40c2c712b19f80bad4e94902a094e7da963714f63e',
        unchanged:
          'The field reader still captures the original tuples. SQL compilation reads the same names and flags.',
      },
      {
        version: '2,2 2 6',
        hash: '264f98d04442df0943bdbb053557e41609505394cf181d4418afbada6c4021d6',
        unchanged:
          'The SQL lowerer receives the same frozen values and labels. Public expression literals still exclude instances.',
      },
      {
        version: '2,2 2 6',
        hash: 'ff3e6ee94ff4a4bac8ed14ac07b4e8d19e0cedc89d35b5af13463f88ce2094c0',
        unchanged:
          'The fold result is unchanged in evaluation, and the page reader is outside SQL lowering.',
      },
      {
        version: '2,2 2 6',
        hash: '6585ebd598590ad3f0b5ea34c663ffc72eab1bc064e0acb901674533281cb90d',
        unchanged:
          'The structured table checks apply only to the page runtime. SQL keys and row reads have not changed.',
      },
      {
        version: '2,2 2 6',
        hash: '8fe72aaff235c1625bbc695bd35dcb069070a45c4320429ea7607241a40bb323',
        unchanged:
          'The same list completeness check precedes partial evaluation. No SQL operation or translation changed.',
      },
      {
        version: '2,2 2 6',
        hash: '0b780455f723579c994a191d6fb81874c5f829c2363b8042b8a38e97d7bcd374',
        unchanged:
          'Only the evaluator reads additional list representations. SQL still lowers the same rows and addressed predicates.',
      },
      {
        version: '2,2 2 6',
        hash: 'b01a1d93ac2f8971364273c14dbaaa0713492979574ef2477077f62d187e0e54',
        unchanged:
          'The renderer still produces the same SQL. The shared JavaScript record check changes no SQL translation.',
      },
      {
        version: '2,2 2 6',
        hash: '56f1821c83b5a60107f3f1a3da9c90645d7f0d4d7e0f8f82906d9389419e5961',
        unchanged:
          'The literal key reader and the shared operation diagnostic change no SQL translation.',
      },
      {
        version: '2,2 2 6',
        hash: '44d23409ac10385798921d313ae9d36447362a934c6948054a8dc3220a23ea1b',
        unchanged:
          'The fixed-scale encoder still uses the same exact safe integer units. No SQL operation or type changed.',
      },
      {
        version: '2,2 2 6',
        hash: '28085f0ed0f97e4fb578b8531637a2b961b82bb1d799c4ee583754da2ea8b8e8',
        unchanged:
          'SQL still reads the same field descriptors. In-memory table storage is handled by the destination outside SQL.',
      },
      {
        version: '2,2 2 6',
        hash: '91cbfaca2340a43d9f7b6e76315b2a4409b4df987a106a4bba72068463e04d09',
        unchanged:
          'No SQL lowering or binding changed. The shared list evaluation dependency has its own key at evaluation 35.',
      },
      {
        version: '2,2 2 6',
        hash: '73ce724319524aae2f6096b6183f521f559f5e47644f0fcce345f0c163319507',
        unchanged:
          'Evaluation 37 covers the read of a partial value. SQL lowering never visits a caller snapshot.',
      },
      {
        version: '2,2 2 6',
        hash: 'f8fee983bd542fe05142567e25145ee3984c4ab7c50b8acbd0f56dae0229227f',
        unchanged:
          'Evaluation 39 covers the construction of composed paths. SQL receives the resulting path and does not inspect JavaScript Option descriptors.',
      },
      {
        version: '2,2 2 7',
        hash: 'b4598af2e9c0ab16585cfe64656ba956a6984803b6847831690fc5754821ffea',
      },
      {
        version: '2,2 2 7',
        hash: '94cdbd610358eca7494bc790a414b7b37b819623f10926f084bec3b6da46bf07',
        unchanged:
          'Evaluation 42 keys the new text reads. SQL expressions and statement rendering are unchanged.',
      },
      {
        version: '2,2 2 7',
        hash: '6fafaf6325ee7d66ec7c8398c7682006912931e937a3635fc570f8b1c9e07eb5',
        unchanged:
          'Evaluation 43 separates the refused paths. SQL still uses the resolved parent only to distinguish an array index from a field name. No admitted path changed its parent kind or SQL text.',
      },
      {
        version: '2,2 2 8',
        hash: '031859fd6e5d433ae7afd6203bb13d6ab403f4aa9b85b5949438f28434d593b0',
      },
      {
        version: '2,2 2 8',
        hash: '9ec040a9f655def6debcb85efaf5e903a933c043b9106d0cb66cbb6d73d981ff',
        unchanged:
          'No SQL statement or parameter changed. Evaluation 45 keys the stored operands of a list edit.',
      },
      {
        version: '2,2 2 8',
        hash: '4b13ec5545090038a65b4cc63f52a82fa9ca73db3e31615530897c05b29c7438',
        unchanged:
          'No SQL statement or parameter changed. Evaluation 46 keys the stored operands of a child row edit.',
      },
      {
        version: '2,2 2 8',
        hash: '910bc9b9e076b960d5c828414eed3ec8e5134be68e8d0a648496955c77d54749',
        unchanged:
          'SQL generation is unchanged for genuine declarations. Evaluation 48 covers refusal of mismatched collection evidence.',
      },
      {
        version: '2,2 2 9',
        hash: 'e36a9804b4ebba060e388176b1dc76940bee72fee0382a84ec6441bfa57d4256',
      },
      {
        version: '2,2 2 10',
        hash: '954ce70f432d4cef5a72f4aeb5e56758f96ee57b76c2ed5d440a70ceaaffee6a',
      },
      {
        version: '2,2 2 10',
        hash: '9d45b90b970043676797e49ae16a8ba4e66473f6bdd784edda66beb27fb18511',
        unchanged:
          'Each nonempty table supplies the same snapshot frame as before. The empty table has no implementation that could observe a frame. Only the module retaining its constructor changes.',
      },
      {
        version: '2,2 2 10',
        hash: '3602834ffc7812d9a758d14c84e0a3e8ddf09fa89ef77dcd0f83c6e1f1ea5049',
        unchanged:
          'The SQL passes import `structsOf` from `abstract/readers.ts`, which reads the members of a Schema. The change is in which path reads the checker takes as declared, which no pass asks.',
      },
      {
        version: '2,2 2 10',
        hash: '04bea901a2f036aa70dcfcbf2f1c10508ceb0ab81be567a549471ebd9bb2c7f3',
        unchanged:
          'The SQL passes import `structsOf` from `abstract/readers.ts`, which reads the members of a Schema. The change is in which key the checker names a read by, which no pass asks.',
      },
      {
        version: '2,2 2 10',
        hash: 'd4dd3e58c762fff326096696a03a7a1493c7261e3656b7203fd7e8a9ab548814',
        unchanged:
          'a machine and a lifted child are recorded as made with their placements (machineMade.ts), and a copy of one is refused where it is placed: a term, a step and a proof of what is taken read as they did',
      },
      {
        version: '2,2 2 10',
        hash: 'f3e4a6eb29ba63676253419428f60c02e40d5e83b6aeed40950ea0a412cdcedd',
        unchanged:
          'The SQL passes import `structsOf` from `abstract/readers.ts`, which reads the members of a Schema. The change is in which values a proof covers, which no pass asks.',
      },
      {
        version: '2,2 2 10',
        hash: '2722c2cbc4c712d9a2036a27e0058710649f403938b9429c7d7ab1c8293a784c',
        unchanged:
          'what For, Kit and Machine.states made is asked of the record and not of a mark (#958), and For.table holds a copy of its list: what is taken reads as it did',
      },
      {
        version: '2,2 2 10',
        hash: '2f8a58daaa243ce49de5c43369aab1aab89aa2b9d3c59b655eec093943f99006',
        unchanged:
          'The SQL passes write the same text for every term: they read an operator by its id, not by how it evaluates. `specialize` moves under its own version.',
      },
      {
        version: '2,2 2 11',
        hash: '04a229cb7671937eafcae58186b05e4af123e136205244add85058516caeed6b',
      },
      {
        version: '2,2 2 12',
        hash: '089323a4c22981a299de846755b6ad35ccfb25e3f71a12e244e1dd86f79b4916',
      },
      {
        version: '2,2 2 13',
        hash: 'b8f2f3607ca05db170c4a2e33ea2b6727831effa7f65f310d51102541ea1663b',
      },
      {
        version: '2,2 2 13',
        hash: '0716d69959869e9f56db01e20ccadc898e35da868f7f5b63bd55426ea50734e9',
        unchanged:
          'The SQL passes import `structsOf` from `abstract/readers.ts`, which reads the members of a Schema. The change is in which reads the checker takes for the value held, which no pass asks.',
      },
      {
        version: '2,2 2 14',
        hash: '2e3d8e55e42011288a732d2e511d71710d8d1dd411ef82672ffba9ecd9c7d281',
      },
      {
        version: '2,2 2 14',
        hash: 'de580a82a15616db015b4586be6a1f379121c287b0fa884d9d075b0ff6f1a282',
        unchanged:
          'no operator evaluates otherwise; each says as data which operands it refuses, and the readers take the operators they listed',
      },
      {
        version: '2,2 2 15',
        hash: '34f60bc45bcbcad1f4853e177cab95273e4c7b2186f082b2d5ebb937bea410c5',
      },
      {
        version: '2,2 2 16',
        hash: '7a0d69b9e54f87b8eb24c8ce7c2f55569539d27f22ecd41a791e8bd6a4bc7597',
      },
      {
        version: '2,2 2 16',
        hash: 'e1a13e24129c87f115f1ebb7e8035eeeb120b239f829e6270781b428e8a15cb4',
        unchanged:
          "a name of a path's own is refused where a term is built, and `Path.at` builds the path the accessor builds: every term that was right is the same term, with the same answers",
      },
      {
        version: '2,2 2 16',
        hash: '0d0712ec0758e725afce71667077b0e30390eb70e8541781a30cc6438b967743',
        unchanged:
          'The path read moved whole from `ops/eval.ts` to a leaf, `pathRead.ts`, so that a definition reads a value it is given as evaluation does (#963); each read gives what it gave.',
      },
      {
        version: '2,2 2 16',
        hash: '89df878aada7bc4942a8e28d23f12d889e97c0ab54286ebcdc5e1f25c94c28a9',
        unchanged:
          'only what an explanation shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '2,2 2 16',
        hash: 'e913e7b69d435c5147a33469a2ee799f20639fad8709d302f77259bae3859efe',
        unchanged:
          'The SQL passes take `structsOf` alone from `abstract/readers.ts`, and it is as it was: what moved is what the checker puts in place of a read (#963), which no lowering asks.',
      },
      {
        version: '2,2 2 17',
        hash: '4450ca8a0ac876f8b84508d4a56f77a6a41a91c590dccf263b907436fbb108f3',
      },
      {
        version: '2,2 2 17',
        hash: 'b4b2b37ed06253d38077a7048b0c0b484d6aecd575dca5a6f79ad324e7cdfffb',
        unchanged:
          'only what an explanation or a printer shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '2,2 2 18',
        hash: '8e8bc521b0019ac1be402affa37ae8058c9f4263b3867b644816cec66c1dcadc',
      },
      {
        version: '2,2 2 18',
        hash: '754f4aac9e26739ebb9942b0069075bcb976e58958da8ddbe594e2fa40ab33b8',
        unchanged:
          'types alone change: what is placed under a path is compared with what the path reads, and the code that runs is the same',
      },
      {
        version: '2,2 2 18',
        hash: '96063846d7513965feab312a2ba93cb06f0a989d89a41aebde6ce1489c45bb07',
        unchanged:
          'A rule over a written row is put through `withValues`, which reads the term of a column as the rule reads the column (#963). 960 updates, over four kinds of column, eleven ways a rule reads it, four written values and both dialects, are the same text before and after.',
      },
      {
        version: '2,2 2 19',
        hash: '8526730e7e7bf3122178d9e14e665a36c3950901d0fec3b95938297946da6854',
      },
      {
        version: '2,2 2 20',
        hash: '748d2a6db8de4f7a16a1d63bc76149257219c817178b918d00db82ec329fae39',
      },
      {
        version: '2,2 2 21',
        hash: 'e08c5af85faf4df9f43b32866c5848f90851d889adce298bb2fac97cb6adfbe5',
      },
      {
        version: '2,2 2 21',
        hash: 'f5f2cbd25d29e57151984a95808d7e6828309c36fdce07b7394e1c0c286e1730',
        unchanged:
          'a literal is made of a copy with the same own properties as the value given, so a value that holds still gives the same literal, term and hash; only one that answers otherwise when read again is told apart',
      },
      {
        version: '2,2 2 21',
        hash: 'e0ce575c207ecdc9da844bb0f84da57571d363cfa527445b5a8e2a1e63c7a23c',
        unchanged:
          'The passes ask the checker of nodes this copy made, which a source of facts now asks about where it takes them. Nothing they are answered changes.',
      },
      {
        version: '2,2 2 21',
        hash: '5dcb0615efbdbf5c07bbd5a7e1162c64379090d9de54bf51728003a9d6f504af',
        unchanged:
          'one function moves from ops/arrIndex to ops/core with its text as it was, and its callers import it from there: every term, statement and hash is made as before',
      },
      {
        version: '2,2 2 21',
        hash: '997b5e4fdb4c7b0a524ab3cec6f9a9d500afc4dfcb9db7e14515208914208a51',
        unchanged:
          'The checker reads which operator refuses a NUL from the descriptor, where a table of its own said the same of each, and which refusal breaks a claim from the one table. No answer of the checker changes.',
      },
      {
        version: '2,2 2 22',
        hash: 'a1137717a0d1b2528a013320de550a5888ea26394e72e2088e726f4be1a4f340',
      },
      {
        version: '2,2 2 22',
        hash: 'f1f60f284e48b5d9d34bf4627866caa1b9605ec6785ea5234a8072134e594d3e',
        unchanged:
          'the renderer refuses a parameterLimit that is no count before it writes, where it did so at the first parameter: the SQL of every statement is as it was, and a stored one is kept without its limit',
      },
      {
        version: '2,2 2 22',
        hash: '66039e0dad79c5f3477e1032576f07c5d143b77a2e445f6fac2dffc6a676a9e8',
        unchanged:
          'The SQL is the same for every term that lowers. A fold over the related rows of a row that is not the one asked of is refused by name before and after, whether the row was written in or read.',
      },
      {
        version: '2,2 2 23',
        hash: '8e253f6822fb6600785793268594020e51aa15ced1e236944c2cd0d59577fdd3',
      },
      {
        version: '2,2 2 23',
        hash: '06503b934e2d0739f89fb6e2bea0a0b5e05ed8bee4d233e89a1ddae077e0c226',
        unchanged:
          'The claims table gains the refusals that stop a refinement, which only the prover asks for. No answer of the checker changes.',
      },
      {
        version: '2,2 2 24',
        hash: 'dc2b68f4623a0340d1e3de729aa27be61b5716b7920359912c26a9461cab5015',
      },
      {
        version: '2,2 2 24',
        hash: 'ee212dd4acafeb135edd05cd5eade8229edfd3efacc6f341b0f98fa884a9eef3',
        unchanged:
          'The SQL is the same for every fold that lowers: one whose identity its operation does not admit was refused by name before and is now, and a scalar identity is written as it was.',
      },
      {
        version: '2,2 2 25',
        hash: 'c3148694e37e5de79f7a7ac53cb0982211e7012be548c7591fe6b8ec0259aa2e',
      },
      {
        version: '2,2 2 26',
        hash: '44289bf8cb6ba8a6a49af3e12ac5b6be6cf9c6705fc3b718fedfedd846dc7a96',
      },
      {
        version: '2,2 2 27',
        hash: '1b59080aca767a25ca0911184c2238ece3b5e8d594856916c7cd1301d706e626',
      },
      {
        version: '2,2 2 27',
        hash: '8242387f1bfa775aed095ae721fbc4e918bdcca105b3c0b7694a9aabd4a945c0',
        unchanged:
          'The array element reader now asks preservesElement for the same three list edits, two membership edits and three set operations. No SQL changes.',
      },
      {
        version: '2,2 2 27',
        hash: '9d5f8b6b2b231e52d92ba8f71a57a92129298c15db87d5c26154b1a440bb5a45',
        unchanged:
          'Only Abstract.checkTransition consumes the extra replay candidates in stepCheck. SQL reads structsOf through abstract/readers and lowers the same terms.',
      },
      {
        version: '2,2 2 27',
        hash: '3aacbf8625c0935b5165530568e58d5eb97ab350143e4e2da0680b98f67a4e8e',
        unchanged:
          'SQL refuses opaque expressions before evaluation. No column, binding or SQL output changes.',
      },
      {
        version: '2,2 2 27',
        hash: 'bb13ab7c2d692272544f84d8c7939a61e6ec6af41d81602baa0b11507c1dc0cb',
        unchanged:
          'SQL lowering still describes column values. Admission copies and reference identity are outside the SQL passes.',
      },
      {
        version: '2,2 2 27',
        hash: '8098f807426bbba35288518bab832a00aae0f3b5465dae371cd765d8f5b01aac',
        unchanged:
          'The SQL passes still describe columns. Step-local snapshots do not change their predicates or bindings.',
      },
      {
        version: '2,2 2 27',
        hash: 'f0756d5a777ac639fb39aaa4e1a2d6d9e0c0503125b7d6c9e75ab737f98a6955',
        unchanged:
          'Only transition construction changed. SQL receives the same nodes for an existing transition.',
      },
      {
        version: '2,2 2 28',
        hash: '787bb8e74dc1bd41f8fb3f7d44b45b2320ec0d97a4021c96c9e4ad6380094581',
      },
      {
        version: '2,2 2 28',
        hash: '3db0b0af8d7694a5057a9c9b5be386da0a58118176a9e601f1686de94c89b927',
        unchanged:
          'The shared rewrite preserves the same named terms and predicate. Target copying uses the same frozen array. No SQL lowering changed.',
      },
      {
        version: '2,2 2 28',
        hash: 'b5d5682b4e3fb04c34be54ad3966b6a79f076b963a0f66a36e2dfb05bc72a136',
        unchanged:
          'The builders take the same AST snapshots before assembly. This changes no terms or SQL for an assembled step.',
      },
      {
        version: '2,2 2 28',
        hash: '30a955b1c5dde8d50f0aa4729f627151164478a62983ec7c450a27779d03a1b6',
        unchanged:
          'The emit constructor retains its input types without changing any node or SQL lowering.',
      },
      {
        version: '2,2 2 29',
        hash: 'a88f94ebbc923ee75f2a1a5e9e0077114ce873424f7c1b3254439c1000102514',
      },
      {
        version: '2,2 2 29',
        hash: '6332ebcdaa8bdd388e0c0fb61d5bf279156032c8ec7e9d4c1e24dfee7a97f914',
        unchanged:
          'The build entry also exports sameRead. SQL lowering does not call the new state comparison.',
      },
      {
        version: '2,2 2 29',
        hash: '68ba7cd102e9b18fe1a55aa4e444b47d1e21565b1656831fc6d1e87635baed32',
        unchanged:
          'the shared operand screen changed under evaluation 68. The SQL lowering and its supported set operands are unchanged',
      },
      {
        version: '2,2 2 29',
        hash: 'feca2a8558814b63e61c86f8facaa7aceeba1f52cf5225048ad21c47ea358218',
        unchanged:
          'the referee compares completed answers. It changes neither the SQL translation nor the execution of a translated expression',
      },
      {
        version: '2,2 2 29',
        hash: '2f3306ecccb068318bcce049b2e1d6b62af6aa0776ab754528fdd97e32b7a26f',
        unchanged:
          'Evaluation 70 covers which operands of a conditional append enter the front. SQL still lowers the resulting terms with the same statements and parameters.',
      },
      {
        version: '2,2 2 29',
        hash: 'd98cedc3313872861c52e5ed29a6b7139bd44fc7cfe54ae5c3f51eef5c6665e9',
        unchanged:
          'The list body check moved to the shared array constructor code. The accepted bodies and their SQL are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: '3ba0b5c6a6f47e50b8587bc0be0a255af1d17809df2ba14241de33af9b13deb5',
        unchanged:
          'Division, remainder and day arithmetic share the safe integer operand check. The divisor and result bounds, hence the refusal conditions, are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: 'dbd9bc5d270c3c7e2078edcba0ae551ef1d7dff98630f84fae89809d3cc13bfa',
        unchanged:
          'Field lookup now descends through class declarations. SQL planning and emitted operations are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: '520c8fdf54e943fadab2a1aa81136943b94333bde83fa5c619306046aa1579e7',
        unchanged:
          'The SQL passes take the same expression nodes and path segments into lowering. Column selection, rule order and parameter bindings are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: '262596a3738eafc9175bed9259862d1afcc36ec18201addd22aaf4f54ea7fe56',
        unchanged:
          'Min and max share literal nodes between comparison and branches. SQL still sees the same conditional, operator and operands in the same positions.',
      },
      {
        version: '2,2 2 29',
        hash: '693f3975f7b9e53873e10766c2e6a1e29a38a6ab1ee67da7249e9c409dee3705',
        unchanged:
          'The array operand edit is type-only. The replacement term carries the same front-pass node and metadata, so SQL lowering receives the same operators and operands.',
      },
      {
        version: '2,2 2 29',
        hash: 'bb961210f2014de05177c228a74d22ff185a1c7ba084f150a425521c9b2b8240',
        unchanged:
          'Arr.find and Arr.keep snapshot caller lists once at construction. SQL still lowers the same source, predicate and projection for a stored fold.',
      },
      {
        version: '2,2 2 29',
        hash: '614c1bd6b9cdce2835412ba76aea17d5cb553f2126981dc4808a1ee2b2751afa',
        unchanged:
          'Evaluation 82 separates stored target identities. The SQL passes still read the same nodes and produce the same SQL.',
      },
      {
        version: '2,2 2 29',
        hash: '1bc534822224b4b706668aab66f6af403f42590b0320a8fb9e19ad14ca46bc63',
        unchanged: 'Only runtime path reads changed. SQL generation and its inputs are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: '4571918b66e0735d04d476d1614a7e17e765fb774148bc4301b5ff298ebdb682',
        unchanged: 'Evaluation 86 covers host reads. SQL generation and its inputs are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: '14df494544d4e7d6501eab18b076df7ca216628a1bb3771602f1a590e897af7d',
        unchanged:
          'Counterexample field names affect witness replay only. SQL generation and its inputs are unchanged.',
      },
      {
        version: '2,2 2 29',
        hash: '55eb201f3dda04873583fcc439731b27d944fb9bcd10b850876b013c323b9e4b',
        unchanged:
          'Only the proof of record copies changed. SQL reads the same list of record members from structsOf.',
      },
      {
        version: '2,2 2 30',
        hash: 'da0cde8db309b65e35bf16b3af66fd95ec39142b50fa5374f9150d0c51308a02',
      },
      {
        version: '2,2 2 30',
        hash: 'b659cd9ddd9fc0dd8bbd1f1d5ed166f1c990714ddae53728abc5270aa0789074',
        unchanged:
          'SQL uses listElementAsts through replacedReads. The nested Option refusal is confined to the JavaScript path walk.',
      },
      {
        version: '2,2 2 30',
        hash: '36a26071a08318cdba90acd857bd917e2a77f309d781ecfa3246c4490b82e28c',
        unchanged:
          'Evaluation 88 retires prior target identities. The judge tracks a fold source still needed by a residual, without changing SQL generation.',
      },
      {
        version: '2,2 2 30',
        hash: 'ccd0280bb3fc62045032012dab80905bb524702fdfa12bdcdabe15e733381f48',
        unchanged:
          'The abstract equality diagnostic changes the reason for Unknown. SQL lowering receives the same facts and verdicts.',
      },
      {
        version: '2,2 2 30',
        hash: '15caa12105563a90cddd31f3408ebcc209a8cb2b33dc799af6eac0a4c2d51d15',
        unchanged:
          'Receiver callbacks and the stable selection reader run in memory. No SQL lowering or parameter encoding uses them.',
      },
      {
        version: '2,2 2 30',
        hash: 'f3cd53e7e03608615183f72c801526b8bcad9678b271ac812a3caff9259c4284',
        unchanged:
          'The new Schema source record is read by change planning alone. SQL lowering and parameter binding are unchanged.',
      },
    ],
  },
  {
    id: 'passes-rewrite',
    keys: 'a target identity: the rewrite passes (normalize, shape, specialize, held)',
    roots: ['passes/held.ts', 'passes/normalize.ts', 'passes/shape.ts', 'passes/specialize.ts'],
    through: ['evaluation'],
    sites: [
      'passes/held.ts#version-literal',
      'passes/normalize.ts#version-literal',
      'passes/shape.ts#version-literal',
      'passes/specialize.ts#version-literal',
    ],
    history: [
      {
        version: '1,1,1 1 1,1 1',
        hash: '662180648e80a7e1162054841a1b61fe5faa3f75a5258955b681ba43cc77b363',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '18d88f6d2e0975fccb6f13bd5660a946048a9d6d16650a028672903cf0f88d7b',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '7c158ab116bec9a10133369c9c1e3d22fedbe9e6cc5a5d6f0c30ab87c3c5bc77',
        unchanged:
          '#892: Rec.make, Transition.replace and Machine.each ask absentWriteOf whether a null leaves a key out; what changes is the field spec those builders write into a definition (its omitNull), so an affected definition, and every key over it, changes with it, and no answer stored under an unchanged key changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'cbb7a5c74ee85c5d2ee2dbf4766e03641e18b749b01c14abfea9b74b061ab210',
        unchanged:
          'residualize and the judge ask one rule for the list operand they keep whole (`keepsGivenOperand`, `ops/eval.ts`, #897); it answers as both copies did on every call (the judge`s "a part is open" was residualize`s caller`s "not every argument known"), so no residual, verdict or pass output changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'd32c3ce274629543f40325a14e23e9875c9aa74590a3fc461d82fa5ec4700fd5',
        unchanged:
          'EVALUATION_VERSION 4 (#915) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan that leaves an undeclared key out (`closed`, the row-local keyed path, a migration held by that plan)',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'e4dd5cbf822c5107af4c2a436ee4ef6abfdaf3468616d323e79b708ed0d1a285',
        unchanged:
          'key identity reads one kernel (`keyRow.ts`, #900): evaluation`s scalar key, key text and duplicate refusal are what they were (the refusal`s words were already the kernel`s), Machine.each`s duplicate refusal now names the key as a keyed list reads it, a path no Keyed or admitted start reaches, and Arr.keyed`s decode issue reads in the kernel`s words, a Schema message no key stores',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'd1e7e77b926c78ea5c1b664c84c7de0b400c493954c7aae32190c735bb23b36b',
        unchanged:
          'the builders of #892 read absentWriteOf through absenceOf (its absentWrite), the same answer; nodeText takes back its own copy of the plain Option rule, the same rule as plainOption: no answer changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '7a0bebe0d1fa6ff7746c9a285f22d1d3c7890cde33eab80bf69442ce7e0b7b21',
        unchanged:
          'EVALUATION_VERSION 5 (#916) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan at a union of an Option and members that hold none (`optionBeside`, `storedInside`, `holdsOption`)',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'bd404f65891903140980ca5d8eb3b3e558a9e0d0cde99a57a9575c945d089d8d',
        unchanged:
          '#915 at `Path.set`: `Path.set` runs the writer`s plan (`writePlanOf`), and its light interpreter (`holdOptionAst`) and the resolver the keyed and set annotations carried for it (`findHoldPlanOf`, `holdPlanOf`, `SetListInfo.holdsOf`) are deleted; no evaluation, step, check or lowering runs `Path.set` on a Schema path (its callers in `src`, `prove/witness.ts` and `transitionObserve.ts`, write raw paths, which take no plan) or read that resolver, and no plan changes: no stored answer changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '1331d3a281578bd2929dfd2e375367ee63feebb88cd0aa87784a12cbf76dc157',
        unchanged:
          'a `Fields` plan`s declared keys may hold a symbol, which the held pass prints through `namesOf`, the same names it printed before: no stored answer changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'cd42b436c68eb2600d6fd1e1c15d157d74b9b68ea13ed471e7a37941deb0fd5e',
        unchanged:
          'can.ts review fixes (H1-H2, M1-M4): own-data `foreignEntry` / `checkReaderOptions` and `activeReading` leave rewrite-pass output over well-formed options and `covers`-admitted environments unchanged',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '48c3b5eaf00bcbe15f2f063b692909ef8f62c4cd1437adc532a8c6ba93da5dcb',
        unchanged:
          'Wave 1 confirm fixes: `Keeps.recorded` type-only field in `transitionShape.ts` does not change rewrite-pass output',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '5bc9b1e1e0967e635bf04efc590d3ce8fbb25b229851f7d700451062aa6c9fc1',
        unchanged:
          'can.ts confirm fixes: extracting `readerOptions.ts` and explicit traversal threading leave rewrite-pass output over well-formed options unchanged',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '57c85197b3820c27e63ae629b76dc505e76a0129018ac39fb1d67761b5f45394',
        unchanged:
          'W12 item 80 (a) closed transition algebra & Wave 1 Round 2 closure: sealing `RecordedAdmission` and consolidating `transitionPreserve.ts` transforms do not change rewrite-pass output',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '7179234e8c26e5d34ceb9fe1d8b00fffe0b5d398018898af474b78249dc31c72',
        unchanged:
          'EVALUATION_VERSION 8 (row 296 Step 2, #904) is part of every target identity (`Target.identity`), so every rewrite output kept before is retired by it; the rewrite passes themselves did not change',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'b24f9dc112f7b79033a028185a367072cfa688219d5c6a5a148a64697ab64d7a',
        unchanged:
          "a transition's obligations are sealed, frozen to their leaves and checked before a transform reads one (transitionRecorded.ts), which changes which carriers are refused and no answer over a transition MetaKit built: the rewrite passes read none of them",
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '2e984de12a9d6f9cd6f9e36c3287d69cd33d1c9f1f47704a2795866049c4c21a',
        unchanged:
          "Compile Round 2 confirm fixes: the rewrite passes reach only the keyed table, whose rebuild now reads its rows' keys; no pass builds one",
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '589c55614c65dcd36041c2ea671ad047df95c151e9bdb4eee246b1f3405f0afb',
        unchanged:
          'the callers of evaluation run an Opaque through `ops/opaqueView.ts` and read a policy through `readerPolicy.ts`, split from `readerOptions.ts`; a term holding an Opaque has no hash a rewrite is kept under, and the policies MetaKit makes answer as they did',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '5376f0f82d513ae95fe40f50c08b6f57f8010deab4ac1c9e22934b7b9c8926a2',
        unchanged:
          'EVALUATION_VERSION 9 (#926) is part of every target identity (`Target.identity`), so each lowering kept before is retired by it; this row`s code moved with the writers` plans, which keep the form of absence held, their Schema readings split onto a leaf (`writeHoldsShape.ts`), and the leaf a row`s field is put through (`putField.ts`)',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'ca85811ab71f10c4fc21c38305bb67e16e4da18b5e9674118afba6aca690a180',
        unchanged:
          'an Opaque node says whether it gives a term or a stored state (row 303), and the logical domain has no arm for the deletion mark; a term holding an Opaque has no hash a rewrite is kept under',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '89e9280d8909a3fbc0125f923d6b233088a1a52b5e242dab9d36858dcaebdbb5',
        unchanged:
          'only how a built-in is captured at load changed: it is read then, in a call a bundler may drop',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '5313afdf46a876f4e34ded4b5ad31c9ecb31dd7cc02ee7104c201099f9c4d4d0',
        unchanged:
          'a keyed list built again from its rows keeps whether it is known whole; a term`s literal and a state hold only whole lists, built again as whole as before, so no rewrite gives another term',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'e9348007db01018bae9754437676f124ff44d9e64fb2789ce602998cd34a3cbf',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '6f0ad9aa1d9d2ee33b768cd7d74660ae75c3fb06b83785c309d1e08eb4fb1f5d',
        unchanged: 'The text of one refusal; every answer is the same.',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '6482957d3c2715c43d848cf0a206955eb09369a2ce1d3596b42017680e88e9ac',
        unchanged:
          'a value is a keyed list only where this copy of the package made it (`loweredTable.ts`): a list made here is read, stored, hashed and answered as it was, and a value that only carries the mark is refused, where it was read by what it said of itself',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '3669a1780f793516dac770f38ca024aac7796c01b9d7c31f423a0d11a4fd7379',
        unchanged:
          'The passes rewrite as they did; only the write holds beside the terms changed, which follow evaluation, whose version (14) is in the identity of every target.',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '1f03dc988556abe5679cbc72db281a136f9dc198d6251bd477a78da6a4f4c62c',
        unchanged:
          "no answer changes: the standard checks are rebuilt over Effect's own constructors and compared with its revivers, `Match` is a `switch`, and the rest are pure annotations, which are comments",
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '9fa7c6989a5e73ee89056e38adca730bf543c261c2ead5b1eda22e56114e7525',
        unchanged:
          'which index signatures a key falls under is asked of one leaf (indexSignatures.ts, #939), by the same call of Effect the walk and the copy made before; no term a pass writes changes',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'c3389b8be64f6306b2d5ff5c05167d8efbf72c0ff27817308868bde66d6a7c03',
        unchanged:
          'A transition no longer carries a second, keyed-only copy of its hold plan, which nothing read; what a write stores is as it was.',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '29eb41f50c059119840f93dc8c7d85f477eb81baba024f6cb79a872208110338',
        unchanged:
          'a function a caller wrote is handed copies of what it could change (`handedOver.ts`): one that changes nothing it is given answers as it did, and one that changes its argument is one no identity names, since its answers then hung on the calls before',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '5f55e62f88047a38e872225398dd969404f2cf0ed3a0421d604b1635ae43cffe',
        unchanged:
          'a reader given no implementations reads the one empty table; what it answers is unchanged',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '0c71f5a839e7e54775a7aef17d83a79b098f7005b12204d679f0a880b2a2f047',
        unchanged:
          'the leaf that names the signatures of a key (indexSignatures.ts) gives the declared field beside them as well, and no module asks it for that yet; signaturesOf answers as it did',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'a67c8d767a6a2a71a6685390d50f90291c202caaf402bcb43b768ee5dc396e40',
        unchanged:
          'every reader asks a list of checks for a value where it asked one (`transition.accepts`): a transition made from Schemas alone holds the one check it held, lowered and asked as before, and one made from a loaded definition is keyed anew by its hash (`transition@7`)',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'e64969536c78d0c41a027c537e4f8036be4f38a3a3cb6a70f67aca71a3cf09f5',
        unchanged:
          'a throw while a state is read is refused, and a carried place is found by one walk; both only where no Schema binds the root, which no stored or printed step has',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'b7a83692ae740f8becbde8eab2e4833906b3a6b80ec78824ac209c5fda2caff4',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. Only the answer for a record that spells Effect`s key moves, and every key that holds this version holds the evaluation version too (`proofKey`, `Target.identity`), which this commit raises',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '57aa137f8801455748f324def1bfcdd6de33231ead54c4468fa88af81357079f',
        unchanged:
          '`Keyed.fromTable` throws for a table a page keyed by a selector, and a reader of such a table says so (`bySelector`); the text of a selector is the same, with a narrower type: no other list or table is built, read, stored or answered otherwise',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '9988cfa3ed1f8e6de9095ab36ed7764e71e40e3d3d5533de409faa275128ea06',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'b4b9c49ef382f460a1a0beb8cbb51e3197e70e6cbc9bd595a40b552966821262',
        unchanged:
          'the members of a set are sorted by one order (`nodeOrder.ts`) that also places times, zones, decimals, durations and bigints: the scalars, lists and records a literal or a solver model can hold sort as they did, so what this reader answers is unchanged, and evaluation has a version of its own for the rest; the question whether a Schema declares a set has another name, and the order of text a module of its own',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'b700695258b83023c31db6e7e9bd498ec1c2a07abdc9e2ed2647079bfb0f3ca4',
        unchanged:
          'which kinds of Schema hold one scalar is asked by a match over the kinds and no longer looked up in a table: the answer for each kind is the same',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'af661796411f4c40d12916bc5c7a57f115b7d003c7be42255dc3a2b035638240',
        unchanged:
          'a rewrite goes through mapNodes, mapRows and labelled in place of a copy of a node; the terms it gives are the same',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '49047813c71ae209d1ae90abe96d9c67bcccbb95fbe8d888dc82435bbc6df968',
        unchanged:
          'a table of implementations and a rewrite policy are read only where MetaKit made them; under a made one a pass gives the same term',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: '1316898d4b068218f432c489d2dcd4dccd0dbac1f3b72e62d51a298e12dfb169',
        unchanged:
          'that this copy made a part is kept in a private field of the part and no longer in a map beside it, and a list of one member or a rewrite with nothing to change is no longer built twice: each answer is the same',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'c5ec7044ada6f03a2e10595872248b12081df9fee56e758060641aa11529b3f5',
        unchanged:
          'no answer changes: a list the platform module makes has a type of its own, and a step that threw on a set whose member is stored in another form now stores it, which no kept answer was made from',
      },
      {
        version: '1,1,1 1 1,1 1',
        hash: 'f0fbd11eff9a372ab291d351a0e870ae1f1769db34aaabf0f2a39453c0547d3c',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      // whether an operand fits its operation’s argument was yes for a check of payload Infinity beside
      // -Infinity, for 0 beside -0, and for one filter with no representation on two Schemas whose
      // annotations differ; it is no, which the fact `mayRefuse` rests on. That a kept rewrite rests on
      // it is by reading: none was built
      {
        version: '1,1,1 1 2,1 1',
        hash: 'ba679a7324e5be6e4ba5d2248d87c30e62f50703428a83b0fe1f7d386c8af8fa',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'a2614bfca4005e89dfdf5ed7e9dba4d6b78567df235b22032aa1d6baa9530a9a',
        unchanged:
          "a null, or an undefined, the Schema of a value takes itself without declaring it is one a state may hold there: a step stores it, and the checker, the prover, a migration's SQL and an artifact's reader allow for it, so a True that rested on such a place holding a value, and a module that deletes the key, are not served",
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '4a47d87885e8e867347d35b4f0b0ca6748811c43213f2c75c2b0188be44725b8',
        unchanged:
          'a fold reads related rows under the symbol of its relation, not under a text key made of the name: each rewrite gives the term it gave',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'a3d16ba51f7ee828a0c727477b2cab4ab144ae4ee359380f125eb260dfa2f67a',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '2585a5d7504f0d4f4c090fdc11995093bc0fa02b68686ff350839475710245dc',
        unchanged:
          'Rewrites preserve the same opaque body and result kind by carrying the descriptor through intact. Node keys still use the kind.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '086ebd8862d5efb8c29d09109c943711c93c5d94b0f73af7f8c62488eb455e52',
        unchanged:
          'Only the options of numeric constructors are read differently. Rewrite policies, facts and arithmetic laws are unchanged.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '538d1430ee776f56b032f0eac89e7b46236136bcc2f4b1463cd5a4bb05455d3f',
        unchanged:
          'Sharing key normalization leaves the countDistinct identity and every rewrite unchanged.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'c8275228dae1035cfca849c2286ae0666f2e09270e5abf087db39fd57b118fb9',
        unchanged:
          'The rewrite rules are unchanged. Partial evaluation still reads known rows explicitly and the evaluation version keys its answers.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '82fac1a5ce932750b7e9868cbb984e76b67e954babdbcaee7c22d9bc62e909a8',
        unchanged: 'Only the location of the scalar comparison changed. No rule or key changes.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'a0cfd4678f2a13aed06f74711dad88743e51e88d8f30339041bad81798a713ff',
        unchanged: 'Moving the scalar key reader changes no rule or literal value.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '7dc4b2bef02fac61e73f238bcec339692ee772fdc0758d55fdc2f6d6ca74e939',
        unchanged:
          'Known rows stay partial and complete rows stay complete. The residual and rewrite rules did not move.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'c4bcc37fdd4ca70ed2f31686dab0afac6b299ef86f1b887a56f296b2789770e9',
        unchanged:
          'The same held lists are recognized without looking up their symbol. The set of literals and rewrites is unchanged.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '20d62ba73e282af7a5535e0d3aa1b9b54cdf4d9bfc9681360023f33739ef617b',
        unchanged:
          'Rebuilt lists keep the same selector and completeness. No rewrite or equality law changed.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '9606f22af9c3376e56f6f87d9a024843531b6de5aeca507493f0319a18813218',
        unchanged: 'Sharing the captured rows changes no rewriting rule or term.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '1f8ed0f3f1050617baeb137b33f97ef8cd3b8236fa94e7cad2205a526d098e8d',
        unchanged: 'The shared comparison selects the move index. No rewrite rule changed.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'cfa28850a5fe5d0a3fc5b80f5975f02b915d9ad5695e583b5329d93ecbef3106',
        unchanged:
          'The selector comparison and the field order of stored terms are unchanged. No rewrite rule changed.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'b88902d574bc8200360d46cc704d64f0826ce0ad104fa2130cda342d6d8c58e0',
        unchanged:
          'The rules are unchanged. The evaluation version separates answers that read a page table.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '899e44e3c30d8cc1b9435fa5d6240734d47db14b0836be0de8cebb5b889b0165',
        unchanged:
          'The singleton and empty candidate rewrites still require an array literal. Runtime comparisons use the evaluation version.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '9781365b966e22489cc392c821cbade3f4ee7c328f32c1469dcf9c96d474bb30',
        unchanged: 'The same fold results and refusals reach the rewriter.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '125eae1396531192fd50ce6979545789f8959d85afaa7c87ae3e328245656a95',
        unchanged:
          'No rule for a record or append changed. Evaluation version 26 covers the shared field reader.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'ce517ffcdf2da92a7c69eb1241516a1f2dba56930981705e61d93e975fbf0b9c',
        unchanged:
          'No rewrite reads an entry index. Evaluation version 27 covers filters over these tables.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '9b43913c4e3a6a1da3c860bf80c1d739f266694c97a5904f605d3a8a682c63e5',
        unchanged:
          'The operation and its arguments have the same shape. Evaluation version 28 separates results over page tables.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '597befd7b87c2bf05fa51e3aa8ad895b0ccad50d72b633558a461f57ab4090e0',
        unchanged:
          'The same position and replacement are evaluated. Evaluation version 29 covers updates to the table index.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '8c690b78a81e761c19f5dca20e998ab353ecfcb0166d424973ccdf43c1640df5',
        unchanged:
          'The list check moves to the table reader. Record arguments and their rewrite rules are unchanged.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'b618074e852e46bf102aa736e465b7f324269e3909195b5357af88793b08db91',
        unchanged:
          'Rewrites receive the same literal nodes. A hand-built literal still preserves the identity of a field carrying a hold.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '04262b085c945b4a2c2ff7ee77d3fa82d9350899ba0f8cb9d64836ce1ff4dfe1',
        unchanged:
          'The page reader changes no term, traversal or rewrite. The evaluator still returns rows for filtered entries.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '208a949d6543cf6aebac9464928e5f0a5f63eb8c74408a320a7fa73e18075f29',
        unchanged:
          'The existing partial-list refusal now has one throwing helper. The new checks run after lowering, outside rewrites.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '933b1f2b183de86336dde547c11c31d8362b256fb77989d2f7831af8a15adb7f',
        unchanged:
          'The judge uses the same pin and preserves open terms. Only the timing of reading the remaining rows changed.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'e2fb2da66dec506e7212221f98c417794d2d419eb75e75133fff44a1eacfa58f',
        unchanged:
          'The newly tracked fold implementations now belong to evaluation. Rewrites preserve the same fold terms and binder structure.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: '6e8e6be651d77f3c09340a929a12317c7117ad9409aa1ac36dd6c9362db8033f',
        unchanged:
          'The held facts still describe the same places. Only printing those facts into a page changed, covered by the JS target contracts. Residual list answers use evaluation 35.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'ca1481642df4da92a0a190575785a793dd0d84662dc7c4258fc5a526a170c601',
        unchanged:
          'The held facts are unchanged. Printing a structured hold adds its admission check under lowered@23. Evaluation 36 keys residual evaluation.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'd9a577a4e7053a5055c30117d5adf7489b8e276d0b4daaa35ac2624bf62062f9',
        unchanged:
          'The residual reads the same input snapshot as the judge under evaluation 37. No rewrite rule changed.',
      },
      {
        version: '1,1,1 1 2,1 1',
        hash: 'd587cd7d7546669b3580a7f2d4368bd9bd48711949ebbc54ff80c0fe6ea84802',
        unchanged:
          'Evaluation 38 keys storage at a dynamic key. The JavaScript target refuses a key-dependent conversion at lowering. No rewrite rule changed.',
      },
      {
        version: '2,2,2 1 2,1 1',
        hash: '914dc7fd6bffb24e29d348aabb9881bfe3ca2327bbe89e148f4e7c24bcbe9d64',
      },
      {
        version: '2,2,2 1 2,1 1',
        hash: '4b47e8b6780ac3acdf038eff07d1e14e965fd404fc41b8348dd41f55ffe2e61d',
        unchanged: 'The terminal read runs after the held analysis. No fact or rewrite changes.',
      },
      {
        version: '2,2,2 1 2,1 2',
        hash: '2744aa0504704b2ede9cd9e089bb3f206bcac27fb217c2dacf0f24e5c0f9ca45',
      },
      {
        version: '2,2,2 1 2,1 2',
        hash: '050fb34e48b7d293c4e83af03102b4b811f833af02edc7045c391d5271cfa217',
        unchanged:
          'The individual term passes are unchanged. Evaluation 45 covers which operands of a list edit enter a front.',
      },
      {
        version: '2,2,2 1 2,1 2',
        hash: '6105b07f500c8978312e2171853afc27332627502803cb465ada0894327c9330',
        unchanged:
          'The individual term passes are unchanged. Evaluation 46 covers which operands of a child row edit enter a front.',
      },
      {
        version: '2,2,2 1 2,1 2',
        hash: 'eecab9acbdf67cb5b4a65852ad83b149335a538dab7044b742417980653a2c8d',
        unchanged:
          'Key field discovery now shares the declaration check. No rewrite changes for genuine inputs. Evaluation 48 covers admission.',
      },
      {
        version: '3,3,3 1 2,1 2',
        hash: '279ec382b783ee00d87a799f7fd889435002354661ba443b7f2cf8544ef12658',
      },
      {
        version: '3,3,3 1 3,1 3',
        hash: '3b00dfbe9cdc2bf2dd167836d04e00000747b59cfd977b6399cbb7465696267b',
      },
      {
        version: '3,3,3 1 3,1 3',
        hash: '0a713d044ebf92873c42a634a9f515dfa77a1f680d4b17ffdee1fa690abd87a7',
        unchanged:
          'Each nonempty table supplies the same snapshot frame as before. The empty table has no implementation that could observe a frame. Only the module retaining its constructor changes.',
      },
      {
        version: '3,3,3 1 3,1 4',
        hash: '13292ade83e5ed4232d7f8662e02a510b6300e1f4da834e7fd5fffaf6d8a5bfa',
      },
      {
        version: '4,4,4 1 3,1 4',
        hash: 'afc50c050cbaf924d8589b57dec094cf2f052c5ac5a8bb6e4b9412d4a7c85992',
      },
      {
        version: '4,4,4 1 3,1 4',
        hash: '7eaa269197faf9f0b6af7549a6123b64ae06ac31226b28d20c06042deb69bd73',
        unchanged:
          'no operator evaluates otherwise; each says as data which operands it refuses, and the readers take the operators they listed',
      },
      {
        version: '4,4,4 1 3,1 4',
        hash: 'a2604ee839b38d016308e83e14bef81ce828d279b54ff95dac004185b4ab57ae',
        unchanged:
          'the walk for a set inside a place is bounded and passes a set Effect declares by, where it threw: no Schema the pass gave an answer for gets another',
      },
      {
        version: '5,5,4 1 3,1 4',
        hash: '299c9b76a9b7cefbcf2ace1268df134b3caa9259d73a31eed40d400a5067ebb9',
      },
      // metakit.specialize leaves a read where it wrote in a row whose related rows were not told.
      {
        version: '5,5,4 1 3,1 5',
        hash: '383cb7099f9c3541e48ecb07d95acbbd7bfd995d6678ccf3712afdf1f01568ec',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: '3c91e9eaef0e5c8b3083441225eb5cd0092ade11186545ec7c6c402dbff8a054',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: 'f1f0c090e8f257f991fcc6cee16e7a28855ccf640d110140ae36d20777b8dab1',
        unchanged:
          'An expression with an opaque callback has no hash for a kept rewrite. Rewrites still carry the same opaque descriptor.',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: '51b84c6d692fae49be6c7eb155b6ad4ee4710f4219c7cc637e8dd2886b20c9b7',
        unchanged:
          'Sharing is preserved when a step takes its inputs. Neither the rewrite rules nor their treatment of opaque terms change.',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: '784d7d5900d797748c354917c06a0a3058f752717e8baac41a0d4792572007d8',
        unchanged:
          'Specialization takes the node of the same residual or specialized expression. No rewrite rule or assumption changed.',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: 'fa7a2b38c27ed11d78dd816ea67d50747012f66dad5250a5050fd933c6c5fabd',
        unchanged:
          'The min and max builders reuse operands and clamp returns the existing minimum. Their term keys and the forms matched by rewrites are unchanged.',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: 'b48ce238db22e23512544782d34a154b75695f12bc53fd258ddb5d159801fb3a',
        unchanged:
          'The front still returns unchanged terms by identity and installs each replacement node over the original metadata. Only its in-memory slot and wrapper prototype changed.',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: 'e7376b35b5edf24225374224b5d1d921dcd0ffb8fb61672bffe3e7748a286ce5',
        unchanged:
          'Evaluation 82 now covers the position guide shared by residualization and judgment. That version retires old specialized results. The passes still invoke the same specializer.',
      },
      {
        version: '6,6,5 1 3,1 5',
        hash: '2102120525825615cde99d45e61eab98b3099d6201457bb228f717a97640bfeb',
        unchanged:
          'The passes still invoke the same specializer. Evaluation 86 retires answers that lost a declared field or opened a set member twice.',
      },
      {
        version: '7,7,6 1 3,1 5',
        hash: '01b96807f1add8f93a5a86a448f67970f6cd9cca34c27aab417f148c8c6e4754',
      },
      {
        version: '7,7,6 1 3,1 5',
        hash: '6419198e57cfa83fafc311d6c47e4473e63f25292cd867c6820d17c81ba1397c',
        unchanged:
          'The passes still call the same specializer. Evaluation 88 retires earlier results that added or lost a row read when a branch chose a list.',
      },
    ],
  },
  {
    id: 'passes-write-checks',
    keys: 'a target identity: the write-check pass',
    roots: ['writeChecks.ts'],
    through: ['evaluation'],
    sites: ['writeChecks.ts#version-literal'],
    history: [
      { version: '1', hash: 'db8632f8f5f769e88f964ea8922cc8343690b38df43f346041b560a400dd933d' },
      { version: '2', hash: '57cfb6f346eeff9016e27fea44dbb8550dcf8bfd4513de8c137c0cc9314682f3' },
      {
        version: '2',
        hash: '5e25adeb2a300d06ff2df7ee893f401adeff0e5dac5c4d8d4961c465e5656e82',
        unchanged:
          "the step's copy keeps a None of its own, equal to Effect's: no pass's output changes",
      },
      {
        version: '2',
        hash: '1168de0870468a6891e9fc49e79fa88c3f15b5be685e0896164ac3d620a32697',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: '2',
        hash: '4fd8f48528399737eb78e2a0d4f71e7a65854d740b1aa44d4e1beea4c33ced79',
        unchanged:
          '#892: Rec.make, Transition.replace and Machine.each ask absentWriteOf whether a null leaves a key out; what changes is the field spec those builders write into a definition (its omitNull), so an affected definition, and every key over it, changes with it, and no answer stored under an unchanged key changes',
      },
      {
        version: '2',
        hash: 'fecb69da59d137faba98f953358278e5966b41b96b75ab47ebf185450aaa6b2e',
        unchanged:
          'residualize and the judge ask one rule for the list operand they keep whole (`keepsGivenOperand`, `ops/eval.ts`, #897); it answers as both copies did on every call (the judge`s "a part is open" was residualize`s caller`s "not every argument known"), so no residual, verdict or pass output changes',
      },
      {
        version: '2',
        hash: 'a9b090e057aa0087d444918b5a295d8d9acebf064ecc4cc81a165c0b34d71df4',
        unchanged:
          'EVALUATION_VERSION 4 (#915) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan that leaves an undeclared key out (`closed`, the row-local keyed path, a migration held by that plan)',
      },
      {
        version: '2',
        hash: 'e19df7d1adf70b9e58f991cf517b6a29200f73fc3ab58cfcced15272d37f4bbb',
        unchanged:
          'build.ts also exports the kernel`s same (#893); the write-check pass does not call it',
      },
      {
        version: '2',
        hash: 'ea9944bca7dbbf33a7c742f39383f9025864445b2c7d033c7c469842d1dc86b5',
        unchanged:
          'key identity reads one kernel (`keyRow.ts`, #900): evaluation`s scalar key, key text and duplicate refusal are what they were (the refusal`s words were already the kernel`s), Machine.each`s duplicate refusal now names the key as a keyed list reads it, a path no Keyed or admitted start reaches, and Arr.keyed`s decode issue reads in the kernel`s words, a Schema message no key stores',
      },
      {
        version: '2',
        hash: '466bd6ac0e5151aec7ce4f4446442214119db34518015634cb7da267c7292742',
        unchanged:
          'the builders of #892 read absentWriteOf through absenceOf (its absentWrite), the same answer; nodeText takes back its own copy of the plain Option rule, the same rule as plainOption: no answer changes',
      },
      {
        version: '2',
        hash: 'bf25153e1a02f12ae4310ccce001158877df49ef92e265f667e8746c7fd29122',
        unchanged:
          '#896: the builders that made a path node by hand now give it the read forms Path.make or Path.compose would (readForms, joinedReadForms, Node.formsInserted); a node that gains forms carries them in its key and hash, so a definition whose reads change is keyed anew and no answer stored under an unchanged key changes',
      },
      {
        version: '2',
        hash: 'a5dbf9d31a6fe2cdb465478ddadf7be78431d3a5932b42c15277982cb7092f66',
        unchanged:
          'EVALUATION_VERSION 5 (#916) is part of every key this row`s answers are kept under (`proofKey` for a kept proof, `Target.identity` for a lowering), so each answer kept before is retired by it; this row`s code moved with the writer`s plan at a union of an Option and members that hold none (`optionBeside`, `storedInside`, `holdsOption`)',
      },
      {
        version: '2',
        hash: '8b0b3f58aa581c31871a09d2dd82c55d53f95c291c2ebfa120d9ef9ec6c7f2d5',
        unchanged:
          '#915 at `Path.set`: `Path.set` runs the writer`s plan (`writePlanOf`), and its light interpreter (`holdOptionAst`) and the resolver the keyed and set annotations carried for it (`findHoldPlanOf`, `holdPlanOf`, `SetListInfo.holdsOf`) are deleted; no evaluation, step, check or lowering runs `Path.set` on a Schema path (its callers in `src`, `prove/witness.ts` and `transitionObserve.ts`, write raw paths, which take no plan) or read that resolver, and no plan changes: no stored answer changes',
      },
      {
        version: '2',
        hash: '23b25aabaf4c4c62ad7d710414d9712133e481d77e75d6372386d95e41969497',
        unchanged:
          '#913: the whole check`s walk (`wholeCheck.ts`) takes a `Leaf` question for the places it does not go into, which only the domain (`covers`, `outside`) asks; a step`s check passes every leaf, as before, and `unwalkable` moved unchanged to `wholeCheckWalkable.ts`: no stored answer changes',
      },
      {
        version: '2',
        hash: '8692b7d6c434123d57b177694b40cddf635db8be0f60484129e1638d666fe9db',
        unchanged:
          '`takesExactly` moved from `variantWrite.ts` to `writeHoldsOf.ts`, beside the new `storesExactly`; only the checker and the prover call either, so the write-check pass lowers as before: no stored answer changes',
      },
      {
        version: '2',
        hash: '78398786800a38e58a92fd09333034917b5db06cb126f40a509ed7328915cf78',
        unchanged:
          'EVALUATION_VERSION 7 is part of every key this row`s answers are kept under (`Target.identity`), so each lowering kept before is retired by it; this row`s code moved with a set write keeping the held set only when it stores the same set (`setHeld.ts`, `sameStored`, #893), which the write-check pass does not print',
      },
      {
        version: '2',
        hash: 'b29b77b24dbe13dc8fe4b22f0b94766b19de9b63c1381b27c0ad59a2efb6a787',
        unchanged:
          '`CheckingStages` moved to `writeStepOrder.ts` and a node`s key reads the one `Absent`, the same stages and the same symbol (#889, #887): the write-check pass lowers as before',
      },
      {
        version: '2',
        hash: 'bae2e7f983413bba7f47f8535946db3604b143310598354d5c72defb106aa434',
        unchanged:
          '`makeSetHold` moved from `writeHolds.ts` to `setHeld.ts` and rides on `SetListInfo.hold`: the write-check pass lowers as before',
      },
      {
        version: '2',
        hash: '9279710eb570d934096985ccaada7b940e9548c1f0f1f1eb076c899a1264a7c8',
        unchanged:
          '#919: `writtenStage.ts` only affects the runtime `State` stage; the write-check pass lowers as before',
      },
      {
        version: '2',
        hash: '81e1e5f005be7ee55215087492e04823afcf1eff3e91168c432b89d28e2209c9',
        unchanged:
          '#920/#921/#923: assembly admission check and loaded-arm `accepts`/`keeps` preservation do not change the write-check pass',
      },
      {
        version: '2',
        hash: 'afb04f07b5306d0ffad9802582131f2edf19c31224edda8775b00a63390bd382',
        unchanged:
          'can.ts review fixes (H1-H2, M1-M4): reader-option hardening in `copyWalk.ts` and `lookupPartial` refusal propagation on hostile/unreadable inputs outside `covers` do not change the write-check pass',
      },
      {
        version: '2',
        hash: 'd7ce810183438cff5ff7ae2566546c6f1540bceddc7c912d0e8c4683f63d3112',
        unchanged:
          'Wave 1 Codex fixes (H1-H4): `transitionAssemble` write-target enforcement and `transitionPreserve` recorded-admission preservation do not change the write-check pass',
      },
      {
        version: '2',
        hash: '2fb9ba3bc1d11c98b1796691522a062024cf8f04c82e49caa732e5d61b85f6e1',
        unchanged:
          'Artifact decoder review fixes: `holdCompatible` and `hasWrapperChecks` added to `writeHoldsJoin.ts` for decoder/abstract sharing; the write-check pass does not call them and lowers identically',
      },
      {
        version: '2',
        hash: '73b7398c7d6dc7b146ad5cfc07b3c9ffde71484e2eb2ea4e5adaafc5908c98ef',
        unchanged:
          'Wave 1 confirm fixes: `Transition.assemble` snapshot, `Keeps.recorded`, and `Machine.each` starting-row guard fold do not change the write-check pass',
      },
      {
        version: '2',
        hash: '8274b387d401ea1c45a81ed7e69d7fccb1400e29d7866508d4b9653f2a2c8584',
        unchanged:
          'can.ts confirm fixes: extracting `readerOptions.ts` and explicit traversal threading do not change the write-check pass',
      },
      {
        version: '2',
        hash: '27ff6a74b20ba1d4a26595867184e7fcde3c11301dcc95d47cd867e0da163514',
        unchanged:
          'Artifact decoder confirm fixes: `hasWrapperChecks` in `writeHoldsJoin.ts` is not called by the write-check pass; write-check lowering is unchanged',
      },
      {
        version: '2',
        hash: 'e0a62a451edb70727c6da96eb4af35bdea085ff87de579e40ef3ef4313f05c50',
        unchanged:
          'W12 item 80 (a) closed transition algebra & Wave 1 Round 2 closure: sealing `RecordedAdmission` and routing transition transforms through `transitionPreserve.ts` do not change the write-check pass',
      },
      {
        version: '2',
        hash: '9d51aa7b272ac44472f9cf3d19aa5815ccd967e4069bebdf6132f15c27e16905',
        unchanged:
          'EVALUATION_VERSION 8 (row 296 Step 2, #904) is part of every target identity (`Target.identity`), so every write-check lowering kept before is retired by it; the write-check pass itself did not change',
      },
      {
        version: '2',
        hash: '8e7ba1fc6d28ddbcc90faec358e9e9074e06e99fbc6cd1eb7ed42c96beb25e41',
        unchanged:
          'Pairs/Change/Footprint/Kept audit fixes (H1-H6, M1-M5, L1): `build.ts` exports `canonicalDistinctKey` and cached footprints are frozen; the write-check pass lowers identically',
      },
      {
        version: '2',
        hash: '0c612e1b4fd1a3e9902d5de12363a0ea85526f130a72af57cdf082b45f0690f3',
        unchanged:
          "a transition's obligations are sealed, frozen to their leaves and checked before a transform reads one (transitionRecorded.ts), which changes which carriers are refused and no answer over a transition MetaKit built; a write taken from a loaded transition keeps what it must find when it is assembled again, and the executable hash covers that where a state is recorded, so such a definition is keyed anew: no answer stored under an unchanged key changes",
      },
      {
        version: '2',
        hash: 'ba98f7621fca401d2e321d793738a9f0c45570ca70690d2d4070495425ed766e',
        unchanged:
          'policy audit fixes (W12 item 80 (d): A1, A3, C1): a policy and the terms and Schemas it holds are frozen when it is made (`schemaFreeze.ts` also freezes the type side of every node it reaches), and its tables hold own names only; freezing changes no node, key or answer, and a policy that lost a restriction named `__proto__` now conjoins it, which gives its rules other keys',
      },
      {
        version: '2',
        hash: '882c28b767cb380827ee51ea05e9f833418ff2ab318a7d18fa5aa579f3cd8ff6',
        unchanged:
          "Compile Round 2 confirm fixes: the write-check pass reaches only the keyed table, whose rebuild now reads its rows' keys; the pass builds none",
      },
      {
        version: '2',
        hash: '3edfb171229df00fc03eb25a7ae991365dc33286b20ac0c61254158d76711e2a',
        unchanged:
          'the callers of evaluation run an Opaque through `ops/opaqueView.ts` and read a policy through `readerPolicy.ts`, split from `readerOptions.ts`; the write-check pass runs neither: no stored check changes',
      },
      {
        version: '2',
        hash: 'e201ebba4ebc629fe7567c9ef98ebdaf944f39c7b5dbfee3fe7ef1c3a74e16da',
        unchanged:
          'whether a check is only a length is asked through `isLengthCheck` (`passes/shapeSchema.ts`), the expression `ops/textChecks.ts` held itself, moved: every check answers as it did',
      },
      {
        version: '2',
        hash: '8ee078904ae1fcf45da0c2b2dcf3a5e4a1b7b6ba47614a7c9a6326c2a832a399',
        unchanged:
          'EVALUATION_VERSION 9 (#926) is part of every target identity (`Target.identity`), so each lowering kept before is retired by it; this row`s code moved with the writers` plans, which keep the form of absence held, their Schema readings split onto a leaf (`writeHoldsShape.ts`), and the leaf a row`s field is put through (`putField.ts`)',
      },
      {
        version: '2',
        hash: '1ef2551ff59b4d6c9043b2ec8431ce50053b94b28a1bd33a93cf68a6fee369e3',
        unchanged:
          'an Opaque node says whether it gives a term or a stored state (row 303), and the logical domain has no arm for the deletion mark; the write-check pass reads no Opaque`s answer: no stored check changes',
      },
      {
        version: '2',
        hash: '3df5c2bbd16ae0e8fefcd30aa0eb55e579853c677d28568d55e72207e3c2d929',
        unchanged:
          'a law`s run over sampled values counts the samples both sides answered (`comparedCases.ts`): a check of an operation, which no kept answer reads; `checkWriteProperties` names a claim no case compared, and the write-check pass is as it was',
      },
      {
        version: '2',
        hash: 'ae020a82e93397a82c13d038b7dc3abae166f364414e794177a29354e92d95f0',
        unchanged:
          'assembly is split in two modules: `liveParts` reads what the Schemas owe, `assemble` (`transitionReassemble.ts`) composes a carried admission beside it; every record holds what it held, so no stored answer changes',
      },
      {
        version: '2',
        hash: '4ea2049718dc76c30547b3cddd4bc11c2d7aa6aeab2d1840b0e4f71c40483d64',
        unchanged:
          'only how a built-in is captured at load changed: it is read then, in a call a bundler may drop',
      },
      {
        version: '2',
        hash: 'd1994aa501a2b6395c6b101993e4dcc3e3e90b954650544ddf4250cc66ebaacd',
        unchanged:
          'a keyed list built again from its rows keeps whether it is known whole; the write-check pass reads terms and Schemas, which hold no list known in part',
      },
      {
        version: '2',
        hash: '38e12384712319a8845ceea70c95ad199f87e28ae90d3a70b996e6a6c3ebcb5b',
        unchanged:
          'the foreign operations a term runs are found by one walk in `nodeReads.ts`: the write-check pass does not ask it, so its output is the same',
      },
      {
        version: '2',
        hash: '46f074d34c3b14b7dc7c70935c72e0235842fa99f88498cd51a165834c7dfaa9',
        unchanged:
          'the check that an opaque body wrote only the places it declares reads a list row by row: it runs in the body`s own step, whose answers are not kept; the write-check pass reads no body',
      },
      {
        version: '2',
        hash: 'f5984e95932891a028275f45f5b8ef31acc56ec6a938290b56280e615b35c1dc',
        unchanged:
          'the check that an opaque body wrote only the places it declares takes two lists of different kinds as changed whole: it runs in the body`s own step, whose answers are not kept; the write-check pass reads no body',
      },
      {
        version: '2',
        hash: '66538cdbe414255c0de6a55f3d189d63673f246e2e4e60fadb1e175c34c6525a',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '2',
        hash: '3f5abbc16ab6d899bd81b9dc3970f5a28ce636f49203f675eda5de8f635c5277',
        unchanged: 'The text of one refusal; every answer is the same.',
      },
      {
        version: '2',
        hash: '33509b5a792b28b12acc1a7f050065528ab4ff65e7219196f6f5b6a531b5040a',
        unchanged:
          'a claim`s cases are counted for each of its parts (`comparedCases.ts`), and evidence is issued only for a claim so counted: what a check of an operation or a write reports, which no kept answer reads; the pairs reader`s version moved with it',
      },
      {
        version: '2',
        hash: '917577d11e5e4f1988fe41686b7737bf460732510b8dfea52796feeb978f524b',
        unchanged:
          'a value is a keyed list only where this copy of the package made it (`loweredTable.ts`): a list made here is read, stored, hashed and answered as it was, and a value that only carries the mark is refused, where it was read by what it said of itself',
      },
      {
        version: '2',
        hash: 'a91ab8c69e35abaaf05bdc66d7a432c579a1f4e89bd3e76d5f12c92c5f57f671',
        unchanged:
          'The write checks are as they were; only the write holds beside them changed, which follow evaluation, whose version (14) is in the identity of every target.',
      },
      {
        version: '2',
        hash: '73e4292eac787fc14af440d98adbc1bf3cc18fa19fba6cea3cce148cee5f999c',
        unchanged:
          "no answer changes: the standard checks are rebuilt over Effect's own constructors and compared with its revivers, `Match` is a `switch`, and the rest are pure annotations, which are comments",
      },
      {
        version: '2',
        hash: '6381d8e39217f0b212d090433175c8aa627366c25b536eed260023f365bf36d6',
        unchanged:
          'which index signatures a key falls under is asked of one leaf (indexSignatures.ts, #939), by the same call of Effect the walk and the copy made before; no check the pass writes changes',
      },
      {
        version: '2',
        hash: '65324ed75e76c66a7f3fec6760c83c6d8fb23f5473bf95c3c81dbed65663c54d',
        unchanged:
          'A transition no longer carries a second, keyed-only copy of its hold plan, which nothing read; what a write stores is as it was.',
      },
      {
        version: '2',
        hash: 'a8d70cfde16db58cc66ca4196c5450c9c40d9a50ffa6a539919e205c0e03080f',
        unchanged:
          'a function a caller wrote is handed copies of what it could change (`handedOver.ts`): one that changes nothing it is given answers as it did, and one that changes its argument is one no identity names, since its answers then hung on the calls before',
      },
      {
        version: '2',
        hash: '641da123c654ea61e9e33cd51b0aa0dfa4a0c35d429c4b5f05557a67ff2c1293',
        unchanged:
          'a reader given no implementations reads the one empty table; what it answers is unchanged',
      },
      {
        version: '2',
        hash: '7da22d8cf6ccd62d397ecb8c8c479e84700c35a64436bfbecc42ef02023db5ce',
        unchanged:
          'Whether a value is an Option has a function of its own; what evaluation reads of one is as it was.',
      },
      {
        version: '2',
        hash: '641da123c654ea61e9e33cd51b0aa0dfa4a0c35d429c4b5f05557a67ff2c1293',
        unchanged:
          '`heldOption` stands in a module of its own, and is no export of `./build`: the function is as it was.',
      },
      {
        version: '2',
        hash: 'ad77c35a608fb2144a744dda81cc2b29a11621f2a50690a3c9e37774ac992080',
        unchanged:
          'the leaf that names the signatures of a key (indexSignatures.ts) gives the declared field beside them as well, and no module asks it for that yet; signaturesOf answers as it did',
      },
      {
        version: '2',
        hash: '9d6d9b71baf4ce2af29a4e7130acbed2176a76cab5ccf9e637eca6b8c931f8f0',
        unchanged:
          'every reader asks a list of checks for a value where it asked one (`transition.accepts`): a transition made from Schemas alone holds the one check it held, lowered and asked as before, and one made from a loaded definition is keyed anew by its hash (`transition@7`)',
      },
      {
        version: '2',
        hash: '18a6a4f5e5d485f83fd3d33c6ef1acbe46a1f00efc7e2a8f2ad8ddc6e37ac7e4',
        unchanged:
          'a tag of a definition or of a listed check is looked up among the names this version knows and refused otherwise: what MetaKit writes loads and answers as before',
      },
      {
        version: '2',
        hash: '41836ad5fe42000e39ee50d3feacd6438854ac871bed4df04dc14dcb943c84e5',
        unchanged:
          'a throw while a state is read is refused, and a carried place is found by one walk; both only where no Schema binds the root, which no stored or printed step has',
      },
      {
        version: '2',
        hash: '0a5b384a1a677af870834ad613f6bdcaa59068335d2a3df6cb7e7cf66d0ff897',
        unchanged:
          'the limits a caller gives are asked whether they bound anything; the checks written are as before',
      },
      {
        version: '2',
        hash: '9c50fef76ad8f39724cac0782e3ec5c63dcb7a375e47fa5f27bcc0d25d4521d6',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. Only the answer for a record that spells Effect`s key moves, and every key that holds this version holds the evaluation version too (`proofKey`, `Target.identity`), which this commit raises',
      },
      {
        version: '2',
        hash: 'b01f727531630a31dad1370c14be3ea4f23498a3c5689b6b66c40ea816263d33',
        unchanged:
          '`./build` exports three functions more, and `effectValue.ts` says what a `Cause` is: nothing this version stands for reads either',
      },
      {
        version: '2',
        hash: '8bf558d0e657b95894cd5559ba992235aaf3ac640a2116e170baf103edbc7aa3',
        unchanged:
          '`Keyed.fromTable` throws for a table a page keyed by a selector, and a reader of such a table says so (`bySelector`); the text of a selector is the same, with a narrower type: no other list or table is built, read, stored or answered otherwise',
      },
      {
        version: '2',
        hash: 'bbe0c5f0d872ff7d281bfe74b29f77b020601b5ef58498ee64684ca98a61c818',
        unchanged:
          'A slice`s forms are the constant `SLICE_FORMS` where `formsInserted` wrote the same words; a lifted step has another hash',
      },
      {
        version: '2',
        hash: 'fff5cde05101577b14e4ed7f95eb3205e0172242470368dab42400edc73891be',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: '2',
        hash: '371e04806475db73fea9826a45a21a7e521719df36f04cb083e683f1438748fc',
        unchanged:
          'the members of a set are sorted by one order (`nodeOrder.ts`) that also places times, zones, decimals, durations and bigints: the scalars, lists and records a literal or a solver model can hold sort as they did, so what this reader answers is unchanged, and evaluation has a version of its own for the rest; the question whether a Schema declares a set has another name, and the order of text a module of its own',
      },
      {
        version: '2',
        hash: '6ac3be17f86190f95eac3fa3329d9354464b4f3396bac4921210483b8cf26316',
        unchanged:
          'A match by tags over a union that may be absent writes its tag with the literals alone, and `Rec.pick`, `Rec.omit` and `Rec.with` of a record that a step or a fold reads beneath a place that may hold none ask whether it is there, and of one in a case on its variant ask no longer: each such term has another hash, so an old key matches nothing. No other term changed',
      },
      {
        version: '2',
        hash: '1ef39ee9125d2065b02126575d9cbf2dc1a2c8a860634decefcf9bf83023ecfe',
        unchanged:
          'a rewrite goes through mapNodes, mapRows and labelled in place of a copy of a node; the terms it gives are the same',
      },
      {
        version: '2',
        hash: '7c946a7b731edd35ea9f3af709f98d3f2ce7557d3c30fa54974d7cad89d36705',
        unchanged:
          'a table of implementations and a rewrite policy are read only where MetaKit made them; under a made one a pass gives the same term',
      },
      {
        version: '2',
        hash: 'a8e0daf79cac84f277497003208c46897710b55fae4052804f63deb6b0b3df14',
        unchanged:
          'that this copy made a part is kept in a private field of the part and no longer in a map beside it, and a list of one member or a rewrite with nothing to change is no longer built twice: each answer is the same',
      },
      {
        version: '2',
        hash: '0f0e5b12cd18cfe06b5114c24840d735b2fb3ca1fda1225cea877c368406f5a9',
        unchanged:
          'no answer changes: a list the platform module makes has a type of its own, and a step that threw on a set whose member is stored in another form now stores it, which no kept answer was made from',
      },
      {
        version: '2',
        hash: '83ad653f87a484185470b81873455917083cb408a416e2e3163da55d766cec1e',
        unchanged:
          'a combination of `For` over a tuple beneath a place that may hold none asks whether the tuple is there, so its term has another hash and an old key matches nothing; no other term changed',
      },
      {
        version: '2',
        hash: 'f06c2f354ec3963a7dd9ac70caada98be815f0cfe2308fd73d6cc78b2d523481',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      {
        version: '2',
        hash: 'c0b1fedb8e2746d8c716e0dfc995e79b4ba19b00996618bcf0b64d53877e71bc',
        unchanged:
          'its one operation takes `SmallInt`, whose checks are compared as before; each pair of writes answers as it did',
      },
      {
        version: '2',
        hash: '52edaff95080070fdb747966ddce37830b3f26d115581e0e08558cba78a98c0a',
        unchanged:
          "a null, or an undefined, the Schema of a value takes itself without declaring it is one a state may hold there: a step stores it, and the checker, the prover, a migration's SQL and an artifact's reader allow for it, so a True that rested on such a place holding a value, and a module that deletes the key, are not served",
      },
      {
        version: '2',
        hash: 'd1e26e7f2d0f3b0185bbd4195baf98c43219317eeb8966bae9858350a950ecc7',
        unchanged:
          'concrete write checks now distinguish a literal star from its siblings. Opaque bodies have no stored lowering or proof, and the literal prefix tests for narrowing and change plans retain their answers.',
      },
      {
        version: '2',
        hash: '6dc4167a8fcc8e0c67f2c0c11aee03d51069f3102d16e0a88d113a2266fb720d',
        unchanged:
          'a fold reads related rows under the symbol of its relation, not under a text key made of the name: no write check folds any',
      },
      {
        version: '2',
        hash: '8633f3096023d73450ee71e9e7af901ba434d68509ed5b542e67bacf14caf05c',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '2',
        hash: '8f8bf3a9fd547c7fe64d3779214e1b2287528407658027dab8ad7bfa612fcbfb',
        unchanged:
          'A stored result still requires a whole write. The check reads the same kind from the authenticated descriptor.',
      },
      {
        version: '2',
        hash: '51d4157e035e56013825dfa8dc9d96d8d0073ca891c75d9581a5988c09577502',
        unchanged:
          'Numeric options are validated when building a term. The write checker sees the same call arguments and holds.',
      },
      {
        version: '2',
        hash: 'a44502db40bd4bfd99e0e5bc5cebc1182fe40bdd9b275720c8d8b89de4ea861d',
        unchanged:
          'Value keys use the existing scalar kernel. Writes still check the same row keys and constraints.',
      },
      {
        version: '2',
        hash: '79a5126fe8d048182759ceb72d76da0c107351e18d3b111d7877cb98ba5d6084',
        unchanged:
          'Write checks already refuse a partial keyed list. Only the readers of expressions change.',
      },
      {
        version: '2',
        hash: 'b40c22bfaf0568ea06c36beb4679d9ea677cf7c7fc54c68adf71716eef7e5dba',
        unchanged: 'The same scalar normalizer and key refusals run during a write.',
      },
      {
        version: '2',
        hash: '19caf4024affbd564a071e40d57aefa0b039059b8e9ea7e3c61394a3b565889e',
        unchanged: 'The moved scalar key function does not change the checks on writes.',
      },
      {
        version: '2',
        hash: '1ccb0f1e5c93c58a8310db86214708ceb83177b68d0d11a15de2ff3eabaa5f64',
        unchanged:
          'Constructors now require the same completeness bit that checks already inspect. Each write has the same outcome.',
      },
      {
        version: '2',
        hash: '0892672583e2a1732497db86a4fe839f539694600a2c255c2cbabe260a03af5c',
        unchanged:
          'The frozen reader now names its kind. The same tables are vouched for and no row or key check changes.',
      },
      {
        version: '2',
        hash: 'bf06558ebd7a115c8933bda34f0e5d8fc7e9e032a180ae8f5258a4799ba636cf',
        unchanged:
          'The shared signature projection changes no write check or lowered representation.',
      },
      {
        version: '2',
        hash: '06ec1fa651890ec946d21f6d84cffaeb09238baf7ac9707b6d0eb1e9a7323c18',
        unchanged:
          'The table maker registers the reader after freezing the table. The lowered checks and their answers on stored rows stay the same.',
      },
      {
        version: '2',
        hash: '7c6fdcb550c15705089648f96cb668aec5ef8fea4193552a950057755856ad14',
        unchanged:
          'The same rows reach index and storage. The checks and their answers on data are unchanged.',
      },
      {
        version: '2',
        hash: '8bc4226b8501572df97210c4d8c8d5427528d59d38a2b0d483d033bb7292bdae',
        unchanged: 'Selector matching changes no lowered write check or held representation.',
      },
      {
        version: '2',
        hash: '9d56f75e722020e69da59e70520774f12c26824810c689abae31bc6eb04c670e',
        unchanged:
          'Selector ownership changes how the table remembers its declaration. The write checks on data use the same key parts and encoding.',
      },
      {
        version: '2',
        hash: '7a93f3ec984c22212e9b864094e074706c05a3522c19850ccf885ad73f4cdd6c',
        unchanged:
          'The row checks and key validation are unchanged. Fold evaluation now preserves the source index.',
      },
      {
        version: '2',
        hash: '923d9c2b008e1b379d76d0473b61614a888bbd92956d78de7f2463f88435327b',
        unchanged:
          'This changes candidate comparisons at evaluation. Row admission and write checks are unchanged.',
      },
      {
        version: '2',
        hash: '42af75675222ea166803033d559de549886115ca6a8a6df00388faca9743fee5',
        unchanged:
          'List input normalization changes operator evaluation, not the checks a write owes.',
      },
      {
        version: '2',
        hash: 'e3041343cdf02fc114db3a6ace7441c3f8ac3cc7929db7806b494fb3a4449536',
        unchanged: 'The reader identifies its own errors. No row check or hold changed.',
      },
      {
        version: '2',
        hash: '0cf5a82aff694f898df73caa6359282f15cde0e7f9f2114a8b9b72014aed6534',
        unchanged:
          'The declaration still attaches the same holds to original tuples. The new reader captures the name and flags before looking up those holds.',
      },
      {
        version: '2',
        hash: 'b2db73fe5b4cabbe76f8285e619eddcf993009a73d8314c032d0324a37ae85a9',
        unchanged:
          'Write checks still attach the declared key rule to the same paths. Entry keys are a property of the runtime table.',
      },
      {
        version: '2',
        hash: 'd114a91d8bda3d9803f3fbd88d7b8063278975f4c9926531d48f8429ec72ecea',
        unchanged:
          'No element plan or destination check changed. The table maker applies the existing key rule when appending.',
      },
      {
        version: '2',
        hash: '0144d94f2a5d000e397965c4c9069c677ef6721e8d6d6c81a1ea33a838fa7565',
        unchanged:
          'The row hold still precedes replacement and uses the previous value at that position. The write checks are unchanged.',
      },
      {
        version: '2',
        hash: '68536bfd02642e668a25d537037b5140e0741c95af75f1ea2fdf686500addd71',
        unchanged:
          'Moving an existing row changes its position only. No new row or field needs a hold.',
      },
      {
        version: '2',
        hash: '1af6c3595ee3c1cb8c72c25b2bde6cfb54660440c04fe3d5bdacff4e55271c9b',
        unchanged:
          'Field holds are looked up on the original tuple. The scratch list is consumed directly after the same validation.',
      },
      {
        version: '2',
        hash: '5687426146916fc50c06aae5a77f9302e22d8b19abdf669865c11dea49bcbce2',
        unchanged:
          'The constructor still preserves the original field tuple on internal nodes. No field hold has changed.',
      },
      {
        version: '2',
        hash: 'f031145a9c17049c57137eb821200f1ad47329a564c5e3260b885dc3020da8fb',
        unchanged:
          'Held table removals on the page now retain the declaration. No write check or interpreter transition changed.',
      },
      {
        version: '2',
        hash: '67858ff8e4518932436b2866f4fe8a01ac8603d2ef95ead81488e99e451aff69',
        unchanged:
          'The structured runtime admits only whole lists before editing. The static write checker has the same inputs and rules.',
      },
      {
        version: '2',
        hash: 'a3f644877cbdfd5634acf231529a27ab0643d321496172e8bae991bdf816fdb5',
        unchanged:
          'The shared partial-list predicate tests the same frozen reader and completeness bit. A write still refuses an incomplete input.',
      },
      {
        version: '2',
        hash: '72be4f807940b967dc98ce3dd39a33a6d0b3922f698c64eb83886893bd9bfb48',
        unchanged:
          'Evaluation now covers the fold implementations the checker shares. The write check and its admitted targets are unchanged.',
      },
      {
        version: '2',
        hash: '8fd57130a53558fd4ada34a80572bcd4617cdb536d9668e91b85170d1f542903',
        unchanged:
          'The write pass builds the same schema checks. Their interpretation is versioned by evaluation and the lowered runtime.',
      },
      {
        version: '2',
        hash: 'f809522cebd7c17a0b7f347ca3118d22783fd5928c578929c45d4f50921b968f',
        unchanged: 'The expression wrapper changes neither the write plan nor its checks.',
      },
      {
        version: '2',
        hash: 'decad0cfca176deed2970189c16d4be8ebd0e2204197180ef912c68e942780d5',
        unchanged:
          'The decimal reader was exported without changing its body. Neither the accepted held forms nor the write checks changed.',
      },
      {
        version: '2',
        hash: '771f4a2b26da1d7f11bb5672c6b011096473353d84b11535c2e56854a08fc1d8',
        unchanged:
          'The generated schema checks still validate the final stored rows. Table projection is versioned in evaluation and the lowered runtime.',
      },
      {
        version: '2',
        hash: '538e78516a84a995b0f98a5aa9dc33a0c20d8526e9e50c57b8d114c31f02f849',
        unchanged:
          'Only the lift supplies the outer-slot decision. The declared hold plan and the fields read by the write-check pass are unchanged.',
      },
      {
        version: '2',
        hash: 'd4128e2cae36b1119b677b9bba0557809583a2b47d6bc08fb3dcb512992cc0ed',
        unchanged:
          'The same checks are requested at the same destinations. Term evaluation and the page implementation carry separate version bumps.',
      },
      {
        version: '2',
        hash: 'aa24b5dd3db0f1a0c06594026e64dae0c1d382eeae156380d9a06f4a0ce80c06',
        unchanged:
          'The snapshot is for partial readers. No write obligation or choice of destination changed.',
      },
      {
        version: '2',
        hash: '7c8d8130bd95d5683d03124bcd9a6f594c66e6917e6847b5c0bc0532546a5103',
        unchanged:
          'The selected declarations change under evaluation 41. No pass changes how write obligations are checked.',
      },
      {
        version: '2',
        hash: 'e313c3d67315d10e8ae8a66fc02eeb71fd92cdde4d6bd46aaf8040018fdc007b',
        unchanged:
          'Evaluation 43 separates the changed admission rules. Commutation and idempotence still compare the same checks and results for admitted writes.',
      },
      {
        version: '2',
        hash: '7e715e74fc9fba5448575651f610a0e211cf2549c9c807ca720111eadcf603c6',
        unchanged:
          'The sample commutation checks still compare the same operands and results. Evaluation 44 separates the changed recognition of write expressions.',
      },
      {
        version: '2',
        hash: '0e1e3bb2b27d8bfc8354b7530050750eda6e3031f0d29c8504b4dfb14cbb2623',
        unchanged:
          'Child targets distinguish inherited fields from expressions during evaluation 46. The write checks and their order are unchanged.',
      },
      {
        version: '2',
        hash: '1f4b6f2b5570700e4985c8f767f02f2851f8474e4ede990056f36abbd4d61626',
        unchanged:
          'The write pass has the same order and rules. Evaluation 48 keys the collection declarations it accepts.',
      },
      {
        version: '2',
        hash: '8c187606cd6b5e31c7c79ee1af899b39f5762e152c4bbac0c98123e7bf78a6fa',
        unchanged:
          'The commutativity examples have no discriminated unions. The check.max operation and its implementation are unchanged.',
      },
      {
        version: '2',
        hash: '656efe0653b4f1faff876b4e76e8895dade6fbba1b70b4a9052fee0a84e79714',
        unchanged:
          'The check.max examples use two finite numbers and a numeric result. The receiver and admission check leave those values and the commutativity verdict unchanged.',
      },
      {
        version: '2',
        hash: 'ea69bf34416f5bec6b33071ccb92d54b950b45896e5f4fc7adb0bab55fc601a2',
        unchanged:
          'Each nonempty table supplies the same snapshot frame as before. The empty table has no implementation that could observe a frame. Only the module retaining its constructor changes.',
      },
      {
        version: '2',
        hash: 'fc29a4720730feb69a49dfb21117c9c1ae738a01611b45ae595657a461e070e2',
        unchanged:
          'what For, Kit and Machine.states made is asked of the record and not of a mark (#958), and For.table holds a copy of its list: what is taken reads as it did',
      },
      {
        version: '2',
        hash: '118ec82958ea5e812cf76ae9f23c5f66e004175995df6320a3f393a2c985e20c',
        unchanged:
          'The pass asks the judge about declared states, which hold no row that a reader refuses. How the list operators evaluate is keyed by evaluation 52.',
      },
      {
        version: '2',
        hash: '8661c3d102559428f7a1bd84cf5fd7e1f897a30459c4f0f951a1011ad2b29fb8',
        unchanged:
          'The walk to a written place asks `declaredAt`, whose answer is the one it gave: the choice of a signature moved into a function both askers share. `sameData` and `flatChecks` call captured built-ins and answer as they did.',
      },
      {
        version: '2',
        hash: '1f667273f165e61757f04602e3987b1467b3e4a7c60c3b36139127531c6ea6b9',
        unchanged:
          'no operator evaluates otherwise; each says as data which operands it refuses, and the readers take the operators they listed',
      },
      {
        version: '2',
        hash: 'fd640b55aa429779f2cd3a5ec9ddbea7746452191ccc66f24c307fb9d9dac223',
        unchanged:
          'a path says how it ends in `forms.terminal` where a missing list said it, and the table of held kinds is read from `heldKind.ts`: no check of a write is built from either, so the pass gives what it gave',
      },
      {
        version: '2',
        hash: '825da94aa639cedea4e92024ae7bcb3dd5bd3ad35b8915e687fdf8fc65976bfc',
        unchanged:
          "a name of a path's own is refused where a term is built, and `Path.at` builds the path the accessor builds: every term that was right is the same term, with the same answers",
      },
      {
        version: '2',
        hash: '43142c4dc0224e3d0352928b636a30a5f09350df01797836c2389407d1167a71',
        unchanged:
          'The path read moved whole from `ops/eval.ts` to a leaf, `pathRead.ts`, so that a definition reads a value it is given as evaluation does (#963); each read gives what it gave.',
      },
      {
        version: '2',
        hash: '2e9c86d14535c4b7fd7fc1a4152c18b841f4bec92c408d770c87f60871e53c62',
        unchanged:
          'only what an explanation shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '2',
        hash: '80e50a939c840af48d452c96defb7684e805f329af5af93a0c2d2c0daa7035dc',
        unchanged:
          'a predicate over terms that only SQL lowering asked is deleted from ops/integerTerm.ts; no write check reads it',
      },
      {
        version: '2',
        hash: '104a734c97f8e76f0b5ab0d4610b8fbac83a9fefd53e9523c71023a4589edfa0',
        unchanged:
          'only what an explanation or a printer shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '2',
        hash: 'c6ebbb4d233a138fb2faa754159399b6365732c51f50a219dd5c7fa82551ce7a',
        unchanged:
          'types alone change: what is placed under a path is compared with what the path reads, and the code that runs is the same',
      },
      {
        version: '2',
        hash: '884bdd576582edbe845dc7ff5923fceacb402add9b5e42ddfcb05ab4caf0f404',
        unchanged:
          '`build.ts` publishes `replaceReads` and `withValues`, and the pass calls neither.',
      },
      {
        version: '2',
        hash: '2f8bffa618f26e810b14f4de3dc6988b4a84bbb99d950301b5344cc7abbc4e26',
        unchanged:
          'a literal is made of a copy with the same own properties as the value given, so a value that holds still gives the same literal, term and hash; only one that answers otherwise when read again is told apart',
      },
      {
        version: '2',
        hash: '2b4a2a385e1b7a7f8f75cb53d3d303295214b1bc88b6dbe1cb85c21d0e16f012',
        unchanged:
          'one function moves from ops/arrIndex to ops/core with its text as it was, and its callers import it from there: every term, statement and hash is made as before',
      },
      {
        version: '2',
        hash: '62cabd0cde4600dd6a05b4ad8eccf7ce19d71d8f9fb082360aad1c5befe05976',
        unchanged:
          'The pass asks the judge for a verdict, and no verdict moved: only the reads an open one names.',
      },
      {
        version: '2',
        hash: '3192ec6820c289237b3402e0887708ec079388f870ec54d505533ceda0dd5a8b',
        unchanged: 'No verdict moved: the pass reads no claimed value.',
      },
      {
        version: '3',
        hash: 'cb0768b5395fded79d7946164d60628a11a06938360e00f4900209d0d3ec98a6',
      },
      {
        version: '3',
        hash: '7aae5ca2a68585ec339a4fe09ed13d9095a9153e48df11255f22e47b879b8094',
        unchanged:
          'The same eight operations preserve an element type in ops/arr.ts, now classified by preservesElement.',
      },
      {
        version: '3',
        hash: 'bd368da023c074d24bd8e457ce5a52cd3fc67e9edf04eba89ff3021f9d2e9ffb',
        unchanged:
          'The write-check pass reads declarations without running opaque callbacks. Stored-state writes retain their handoff.',
      },
      {
        version: '3',
        hash: 'bf98f9c301c65a117d92610abb42a8dabf696e8758e4993839c41353d43572ff',
        unchanged:
          'Copying at admission preserves aliases. Every distinct guide still runs, and the write-check pass reads the same declarations.',
      },
      {
        version: '3',
        hash: '906233e2be56272007a2b36c335dec3dbe2a94632903dd917115d78fdb4e99bf',
        unchanged:
          'Admission shares snapshots only before the guard. The checks generated for written values still use the same declarations.',
      },
      {
        version: '3',
        hash: '6968be9eb698c5f2af3a8baaee8ebffc164663dc1fe34e8c078247e4867b4180',
        unchanged:
          'The builders share checks before assembly. The write-check pass reads the same targets and terms of each assembled transition.',
      },
      {
        version: '3',
        hash: 'e8da7b671ecb8814e3401b6bfd975dead506cf6babb850f5a2d3bca3bded0946',
        unchanged:
          'The same target segments are copied and frozen before assembly. Rewriting emitted terms changes no write or check.',
      },
      {
        version: '3',
        hash: '1ab35578379c21e55bd2e4cc11431d3d1dd22ef0af2bdc3ecaea18d55f1a0c7d',
        unchanged:
          'The contract now holds the Schemas it checked. Existing assembled writes use the same target Schemas and generate the same checks.',
      },
      {
        version: '3',
        hash: 'c5473c260d2e1319970fad651f8157632eed295ce583c90d2e2ee0cdd91ff663',
        unchanged:
          'Only TypeScript checks emitted field names earlier. The runtime checks and write targets of each step are unchanged.',
      },
      {
        version: '3',
        hash: '9e801798eeab5dd3e80edc16f158a00672c87a17c8e980d9c3286f4f318e24c8',
        unchanged:
          'Emission checks only constrain record construction and proof. Existing writes still select the same targets, declarations and checks.',
      },
      {
        version: '3',
        hash: 'efcf8d28d71d168f0637d55880dc99a3d592a5cde395abac66d19bcb234af7c4',
        unchanged:
          'These checks still describe state writes only. An emitted record uses a fresh place and its own whole-record check.',
      },
      {
        version: '3',
        hash: 'b2d15623692b90adf0a0caec92520f33e01c5293b6c53494fa71724c8cf7e1cb',
        unchanged:
          'Placement now consumes the evaluated record inside placeEmit. The same fresh hold and whole check run in the same order. Neither executable inputs nor wire records change.',
      },
      {
        version: '3',
        hash: 'e7a4907f3413c9f2df4633723028b81bcea1acef756eb8413d1babb071320504',
        unchanged:
          'The build entry also exports sameRead. The write checks still use the same declarations and readers.',
      },
      {
        version: '3',
        hash: 'd5a8ff9f814f3e2993f806d8a6bbb26c982392222a645e8466c18d1a09b0a9ca',
        unchanged:
          'the evaluation dependency now refuses unordered positions. The pass still checks the same writes against the same places',
      },
      {
        version: '3',
        hash: '41c19804e6f9bbe754725c9f8720761a47529f0f390feb49cb7a33e6fec43a18',
        unchanged:
          'the referee compares completed answers outside the pass that checks writes. No check or emitted place changes',
      },
      {
        version: '3',
        hash: 'e6f83b1285b873c7db003aed444434c13c592055cfd8a0b78e4ac04598d2df51',
        unchanged:
          'The shared list body check rejects the same opaque descendants. The write pass sees the same nodes.',
      },
      {
        version: '3',
        hash: '5a5aff7b80a208a9f30b46b88a39435f320248d2f2a0025e879d4775c84f81fa',
        unchanged:
          'A class field now gets its declared storage plan before the pass runs. The write check pass itself is unchanged.',
      },
      {
        version: '3',
        hash: '135f7b106768d0bf7cf710437d4ec7bb839a113f140292cc9b6cc531b1e2f32a',
        unchanged:
          'The pass sees the same write nodes, target segments and declared Schemas through checked readers. It inserts the same checks at the same places.',
      },
      {
        version: '3',
        hash: 'f605ea928d16782bb1f7521e934eb1d6b03467bb6f3404ef703c1320c76cceee',
        unchanged:
          'The shared operands of min and max give the same comparison and conditional branches. No write target or value check changed.',
      },
      {
        version: '3',
        hash: 'dd91e9ef7ecebf72ff0ab633cedd6737340b3d79426a03968fbaf2abd656f224',
        unchanged:
          'The change to array operands is type-only. Write checks still see the same nodes.',
      },
      {
        version: '3',
        hash: '26645c5d5348d8c0ec8eff838cc44d85255b5fd9e719b97670805ff1048ce9ea',
        unchanged:
          'Arr.find and Arr.keep now reuse the checked list term during construction. The checks on a stored write still see the same fold and element reads.',
      },
      {
        version: '3',
        hash: 'b5b05ff6871625d4e24582f59b9b1648fbad4d206d9fb69706b0aefbbda79e82',
        unchanged:
          'Evaluation 82 covers the shared row position guide. The write-check pass still issues the same checks on declared writes.',
      },
      {
        version: '3',
        hash: 'b18ba690f20ce44b467bf4eaf8be38ae8f4efc42b981645877adf804c7f6d64c',
        unchanged:
          'The path guard moved inside the shared walk. The write checks and their output are unchanged.',
      },
      {
        version: '3',
        hash: '08c7079e3610b33fdb297749547db426ecc7c92365dad494498e415e1fa62233',
        unchanged:
          'Evaluation 86 covers entry to a declared place. Neither the write checks nor their output changed.',
      },
      {
        version: '3',
        hash: 'bcddaadafb61746d4f48018b414ec4c134c2bd7becda4006549afda5830fb5de',
        unchanged:
          'The write checks still test the same declared writes. Evaluation 88 covers the corrected dependencies of a fold over a chosen list.',
      },
      {
        version: '3',
        hash: '83e08d57ed326f0b9e8793bfa7c78f4669f27add29577adabd31ca1e699d2c47',
        unchanged:
          'Write validation uses openedFor without a callback. Its diagnostic conversion is unchanged.',
      },
      {
        version: '3',
        hash: '6f8b0b7de37d825645ce4ef1b7203023bd210476616e20a47c0333f64ac7f736',
        unchanged:
          'The change planner records the Schemas a fact source used. No write checks read the record or change the obligations they emit.',
      },
    ],
  },
  {
    id: 'reference-run',
    keys: 'the identity of a history run on the reference, and the pass a calibrated mutant run falls back to',
    files: [
      'historyRawArm.ts',
      'historyRunner.ts',
      'mutantCalibrate.ts',
      'historyWire.ts',
      'loweredStep.ts',
      'machineTypes.ts',
      'messageRefusal.ts',
      'redactedFlow.ts',
      'transitionRun.ts',
    ],
    through: ['evaluation'],
    sites: ['historyRunner.ts#version-literal', 'mutantCalibrate.ts#version-literal'],
    history: [
      {
        version: "1,1,'1' 1",
        hash: 'c35e2885b6315e8cbb2364ee84a96f41186a496396faf5af34b9f9372facb6c0',
      },
      {
        version: "1,1,'1' 1",
        hash: '1675b113dfe157bcfa15b85e606a2ac687fff84db658edcbfe0556bb4f85851b',
        unchanged:
          'what a calibration reports where nothing was compared; the pass a run falls back to and what a run answers are as they were',
      },
      {
        version: "1,1,'1' 1",
        hash: '550cbe87816b4ab88f08f18d3491d27575a968caad3692915022d2eb7ed6c465',
        unchanged:
          'the implementations a step needs come from the one walk in `nodeReads.ts`, which also finds the operation a reduction combines by; a run lacking that one is refused before its first step, and a run that has them all answers as it did',
      },
      {
        version: "1,1,'1' 1",
        hash: 'b178f148434e8522ccf5b4349f33a7ed05aa6d3d835abd17a0199e9a23532d66',
        unchanged:
          'a claim`s cases are counted for each of its parts (`comparedCases.ts`), and evidence is issued only for a claim so counted: what a check of an operation or a write reports, which no kept answer reads; the pairs reader`s version moved with it',
      },
      {
        version: "1,1,'1' 1",
        hash: '5fe94262fec90ce18ce49ea2bad0f8c2885fd7fc3c6c7c6644757226e7c01a9f',
        unchanged:
          'History.fromHost copies a runner`s answer once before it decodes it; the reference run and every honest answer are the same',
      },
      {
        version: "1,1,'1' 1",
        hash: '4dd1b6c1cad4826ec8463c92f19fdf61f9f9dc915464bc884d0a90ba5445e477',
        unchanged:
          'Whether a value is an Option has a function of its own; what evaluation reads of one is as it was.',
      },
      {
        version: "1,1,'1' 1",
        hash: '0cef334009184ebf6edc33aafa07cd25ebc47b2eb2a8c548f87aeb13dda7d820',
        unchanged:
          '`heldOption` stands in a module of its own, and is no export of `./build`: the function is as it was.',
      },
      {
        version: "1,1,'1' 1",
        hash: '9ef7a48e53d6063a7e6bdf636c709085aaa4d768d1b7f66d2dbabb7f77a127af',
        unchanged:
          'a tag of a definition or of a listed check is looked up among the names this version knows and refused otherwise: what MetaKit writes loads and answers as before',
      },
      {
        version: "1,1,'1' 1",
        hash: '3a2d711744f0a947bb4504b5f017b1c508f506b0781a7c28a05b932f83d7e668',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. A state holding a record that spells Effect`s key could not be encoded before, so no stored history and no kept run holds one',
      },
      {
        version: "1,1,'1' 1",
        hash: '4615ca0b208921aeaf64232f22d912a66ec70d3b57631f4eb93361c52ac6f31a',
        unchanged:
          'the table of a layer the caller wrote is asked about; a made one runs as before',
      },
      {
        version: "1,'1' 1",
        hash: '123934608568f6ed95a6f63743d193fba8ba3549eaa3269eef52b3052eefdc73',
      },
      {
        version: "1,'1' 1",
        hash: 'b0da5a7e6c4e0c8a0fdaa4783a1308ba8fefa3bf8d7bed4d901dc01b9fad1249',
        unchanged:
          'nothing here evaluates an expression: the change is in how a history and a journal write a value as JSON and read it back',
      },
      {
        version: "1,'1' 1",
        hash: '37777420ccaed3113b4ca969d5719dd81f2480f828f0eb5eeac5b253874dcf01',
        unchanged:
          'The runner reads the authenticated table held for verification. Capturing the identities and table together changes no step for a fixed implementation.',
      },
      {
        version: "1,'1' 1",
        hash: '37a0f26902eb86c4a0ec055b527abed9c9c5912158052060721c9a211f39afce',
        unchanged: 'which refusals break a claim is read from one table, with the same answers',
      },
      {
        version: '1 1',
        hash: '6d0e1f406dc820543808b1bd3f213b8d027b116237d25ec0f58079c9b0a1ee86',
        unchanged:
          'the version of the reference now names the version of evaluation, whose answers it gives, and the row holds the modules that choose the arm, run it and write a refusal. The step it runs did not change.',
      },
      {
        version: '1 1',
        hash: 'ec64806052cda414f5d6f50abad9b136b87bf4ff175e87b13af13008aa5e6b06',
        unchanged:
          'only what an explanation or a printer shows of a value holding a secret changed, and nothing this key stamps reads it',
      },
      {
        version: '1 1',
        hash: '8d4bc198d1578f9cd2fa8ea2af2c3c3f18f17000c99fdca6e91ffe176293f3f9',
        unchanged:
          'The version of the reference names evaluation 60. A raw command is now checked by the Schema of the arm it reaches, which refuses a record and changes no answer.',
      },
      {
        version: '1 1',
        hash: '8efbceac43e1ebe4f75aeb8382646c6e5327af4eca6d979362527867c132123f',
        unchanged:
          'Arm lookup is shared with history verification. The reference runner still selects and runs the same arm under the evaluation key.',
      },
    ],
  },
  {
    id: 'codec-artifact',
    keys: 'a stored expression artifact: its wire format',
    files: [
      'artifactSchema.ts',
      'artifactEncode.ts',
      'artifactGuide.ts',
      'heldRead.ts',
      'nodeTree.ts',
      'wireRead.ts',
    ],
    sites: ['artifactSchema.ts#CODEC_VERSION'],
    history: [
      { version: '2', hash: '18ebaf92c7d54b641da9312d6ec966556ccee906711c086206850a62598dd843' },
      { version: '3', hash: 'f36f08582af485b1dc5cb9dff20af87f7d154f781dba73924c98f200f791ca44' },
      {
        version: '3',
        hash: 'c3ee94a5e7b23a2d7a38e8b54e0ae4f0189f92ab0ee28db36124fd3ccd38c527',
        unchanged:
          'Artifact decoder review fixes: `PortableLiteral` rejects non-plain JS objects (`Date`, `Option`, class instances) at decode via `PlainPortableRecord`; valid JSON wire format is unchanged',
      },
      {
        version: '3',
        hash: '2d7360ae0a8b7400648082b9667d25c111b573a3577a819b695894e111a39215',
        unchanged:
          'Artifact decoder confirm fixes: `isPlainPortableRecord` validates plain records recursively at decode; valid JSON expression wire format is unchanged',
      },
      {
        version: '3',
        hash: 'f263faaa3e2bc7bf0687583e6aaf8a1edd457ea2354e8e2f7ff39fb107af39de',
        unchanged:
          'Artifact decoder Round 2 confirm fixes: `isPortableLiteralValue` / `isPlainPortableRecord` inspect descriptors to reject getters and sparse array holes without invoking accessors; valid JSON wire artifacts are unchanged',
      },
      {
        version: '3',
        hash: '4cf243a8c0a0300e8f50db7b085cf2da80e47aa7b7a374bdfe9cf6b1847e6efc',
        unchanged:
          'The four words of a read form are one list, `HELD_READS`, which this Schema and `Interpreter.load` read; the wire admits what it did',
      },
      { version: '4', hash: '1bab1660c2a024d2993d024e8a10b025840d744d3475f8d2d74f8082cfb949d4' },
      {
        version: '4',
        hash: 'fdc938dbc9deb8ab172458936a9e782cf02c66e81b5ccad24626f17de75b9eae',
        unchanged:
          'the encoder asks for the node of a term, which refuses one of another copy; what it writes for a term of this copy is the same (the golden files stand)',
      },
      {
        version: '4',
        hash: 'fdc938dbc9deb8ab172458936a9e782cf02c66e81b5ccad24626f17de75b9eae',
        unchanged:
          'the code that runs an implementation moved onto its entry; what is written is the same (the golden files stand)',
      },
      { version: '5', hash: 'e7d81c1dddb3c22e5f7629940fe972effbd5ed1809cdff26cd237006b0a56792' },
      {
        version: '5',
        hash: '4757758f0359d84708e895e5462575f59f40271d289eec5afa27d7501bb009a0',
        unchanged:
          'The same bounds apply to the same table for fixed options. Request snapshots do not change wire entries or the codec.',
      },
      {
        version: '5',
        hash: '76f00b870951659e993da6048affef0be52635fa4a90eb99edbcbeeb826c5a40',
        unchanged:
          'Only the record predicate import moved in the artifact schema. JSON arrays already have a distinct wire form. Neither emitted fields nor tags changed.',
      },
      {
        version: '5',
        hash: '3a7e53c6a12f81157af6c49e4c2b843ef4665cf171b603c452d1ab176e03c2ea',
        unchanged:
          'a read that converts under a place with a Schema is written `{ positions, terminal }`, which a reader before this refuses; every form written before reads as it did, and every other term is written as it was',
      },
      {
        version: '5',
        hash: '93763d75ff849b9fd9840f82e63384004471ca18e2cc3aa29c588ebd7e9cb374',
        unchanged:
          'the key now holds the names of the forms of a read and of the folds, which its Schema admits, and how the forms of a path are written. None of them changed since its last record.',
      },
      {
        version: '5',
        hash: 'f7fac2285665608f532b0b8e9443823a6c70e9587d6b3c8dd189f17f16018e23',
        unchanged:
          'A reader of a fold says whether its answer still waits on related rows, which only partial evaluation asks. No artifact is written or read otherwise.',
      },
      {
        version: '5',
        hash: '030541e5fca9fb49ab1145704514a6dfec63f09ade238a1c7ef0c81ab648875f',
        unchanged:
          'An implementation says what its operation gives over no row, which only a fold asks when it is run. No artifact is written or read otherwise.',
      },
      {
        version: '6',
        hash: '5dabf50d254b80b85078206c657a694c3884b95b5eb5020ccf4e88135247d209',
      },
      {
        version: '6',
        hash: '68e464bb492396bcc660e2b46efa0602a7965e93dad1c8a87a8c3203af6e0cf7',
        unchanged:
          'Version 6 still stores the same JSON scalars, arrays and records. Descriptor checks and copies affect only direct JavaScript inputs to PortableLiteral.',
      },
      {
        version: '7',
        hash: '436dcb1224012147a477ce1f666d2b2d1abd243fcbaee95c2a388ee81590d329',
      },
      {
        version: '7',
        hash: 'd4d6dcd43967f7895a7e0b6ab616119e16bdd67a37b510b3303cdec1e16005a2',
        unchanged:
          'Encoding takes the existing node of a genuine expression into nodeTable. The table entries and decoder are unchanged.',
      },
      {
        version: '7',
        hash: 'bbbbb68601f7015a8963ddf9e5e9cfcf6262825a7254ecad3ec20c42012b8eb9',
        unchanged:
          'A foreign term now fails in the Effect before nodeTable runs. A genuine term supplies the same node and produces the same entries.',
      },
      {
        version: '7',
        hash: '065a0861ad7df1e1dba6aafc069cc8fb3020725a3f043a06d5504e9a06db2627',
        unchanged:
          'The host Option projection rejects replayed diagnostics. No artifact encodes a live instance and its read forms and node declarations are unchanged.',
      },
    ],
  },
  {
    id: 'codec-history',
    keys: 'a stored history: its wire format and content-hash domain',
    files: [
      'made.ts',
      'copiedWith.ts',
      'transitionEmit.ts',
      'historyMember.ts',
      'historyRawArm.ts',
      'historySpelling.ts',
      'historyTypes.ts',
      'historyCodec.ts',
      'historyEntryDecode.ts',
      'historyEntryEncode.ts',
      'historySchema.ts',
      'historyValueCodec.ts',
      'historyEncode.ts',
      'historyEscape.ts',
      'historyFlow.ts',
      'historyHidden.ts',
      'historyOrder.ts',
      'historyRedact.ts',
      'historyRedactedMarkers.ts',
      'historySecretsWritten.ts',
      'historyTake.ts',
      'historyWire.ts',
      'heldParts.ts',
      'redactedMarker.ts',
      'redactedStandIn.ts',
      'refusalReasons.ts',
      'transitionObserveSchema.ts',
      'writeStepOrder.ts',
    ],
    sites: [
      'historyTypes.ts#metakit-history@',
      'historyTypes.ts#metakit/history@',
      'historyTypes.ts#version-literal',
    ],
    history: [
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'ccde01210593c85e6ee9b0c3a140b636c795919a70d078a6e8027aa87acbefeb',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '9de3b4dcd29ab4b1f7a693e228dafbeea28052d4cc353f094bb79f496de72092',
        unchanged: 'a refusal by name replaces a crash, no stored answer changes',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '83b2aaaf8636d7dedbef38004f3c975b86cb07d27a801f5d1f5cf1146dce6715',
        unchanged:
          'the wire reads `CheckingStages` from `writeStepOrder.ts`, the same four stages, so its literals are the same set (#889): no stored history changes',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '26b025485f9d73b263f1165354e6e038591934140e255db9c6523ebbb2dc6a18',
        unchanged:
          'the wire takes a refusal`s reasons from `RefusalReasons`, the same nine literals it spelled, and `RejectedWhy` is the type of `RejectedWhyWire`, which the wire already held it equal to (#898): no stored history changes',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'd56146222108e1343e2728fbb97b402252dc078c9f7fdc8656436fd947ab0f06',
        unchanged:
          'History codec review fixes (H1-H10, M1-M7): see confirming entry below for legacy v1 pure-Number non-finite string decode compatibility and canonical `metakit/NonFinite` encoding',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'cab0b87cf79741ddd2e66a58ecb7789e59790882fee8a8477c07e545c25c29fe',
        unchanged:
          'History codec confirm + bundle leak fixes (H1-H5, M1-M3, L1-L2, H10): pure `Schema.Number` decodes legacy v1 `"NaN"`/`"Infinity"`/`"-Infinity"` strings to non-finite numbers while encoding to unambiguous `metakit/NonFinite` tokens (all finite histories encode, decode, and hash identically; legacy non-finite pure-Number histories decode identically); read-once encode snapshot, deeply frozen verified certificates, keyed-write key validation, non-lossy union field traversal, raw-ReadonlySet checkOfType restoration, and moving expression decoders into `historyCodec.ts` leave finite wire format unchanged',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'cd234ad036a2b3752657fb113bc8af830f36c8e1d37151f37dfde88faae022c3',
        unchanged:
          'History codec Round 2 confirm fixes (H1-H4, M1-M2, L1-L2): read-once expression/payload snapshots, mutable-builtin cloning on verified certificates, branch-correlated keyed write validation, array-subclass/non-array rejection, and keyField-matched union snapshot restoration leave the canonical finite wire format and 2-segment chain digests unchanged (pinned by Round2-L1)',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '697a5c15cc01173daa4fa7cf540b24960ef956984e7b4f36c48caf7a03246f5a',
        unchanged:
          'the encoders and decoders of a state and of one entry are functions of their own, in `historyEntryEncode.ts` and `historyEntryDecode.ts`, which a history calls (row 301): the same text moved, and test/history-pinned-encoding.test.ts pins the bytes, taken before the move',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'c220b1b178b9598bc32f5fb12bb46668ea54175d081b12aeb55473e8f05663f3',
        unchanged:
          'the codecs of a stored value are a module of their own, `historyValueCodec.ts`, and `absenceOf` and `readHeld` are imported from the leaves that define them (row 301): the same code, and test/history-pinned-encoding.test.ts pins the bytes',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'c77ed74372d2290350a64d6308c0ad0ac7b78cf8d557d6bf79db6fa2d31bca41',
        unchanged:
          'a marker that is the whole value of a written secret is decoded where it was refused: a history that decoded before decodes alike',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '1aaa80bbc8a9fa59d1185b24a81c67e96841d779d8f0eb99d3b3b0355f55f0ec',
        unchanged:
          'the wire format and every hash are the same: `hasOnlyCoreOps` asks the one walk in `nodeReads.ts`, so a predicate that reduces by a custom operation is no longer stored; a recording also pins the operations a reduction combines by and those a derived one is defined by, and one stored before it still decodes',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'bb0925e110890d49f6e1077173b7f4014963ee3474a8490fd2c55cd567c59534',
        unchanged:
          'the limits of a text are read once, and `UnrecordableError` has a reason only a journal gives (row 301). The format is the same',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '09d5f532b94326b1c2a91b068937c3073d803fbef32ee83574d924f43dc21e2a',
        unchanged:
          'what is one of Effect`s own values is asked of `effectValue.ts`, which answers as Effect does for every value Effect made. A state holding a record that spells Effect`s key could not be encoded before, so no stored history and no kept run holds one',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'cd91b737984bb2a57712f4c1b41d92838bb39d878ce873d4ce638a984558da99',
        unchanged:
          "a keyed list's row is written by its type side at every depth, so inside a keyed list in a keyed list a secret is written as its marker where it was in the clear, a value decoded from another form by its own value, and a number that is not finite as its token; an older text of the first two is refused; every other text is as it was",
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '2a27601b54de9273e4b3bf47e25b92c9bb3fcf3e94ed9260ede9c772c2f6883e',
        unchanged:
          'what a journal gives out is read back first, and a step whose recorded command says otherwise than the decoded one is skipped: every text that was written is written and read as it was, and one that is refused now was refused when it was read',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'c2ba56412c9a2d7a863f88e874ecee36daa475de92942cdad902618ed7e898ba',
        unchanged:
          'a step answer is compared by looking into it, never by a text; no lowering, printed text or hash changes',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '4f6ea402a6fb07022a006e20250f907b1db02588c2a7514179f21662137bff8d',
        unchanged:
          'a term over a suspended Schema is read, proved and refused as over the plain one; the codec version is part of each artifact, of the hash of a Schema with an Expr.refine rule and of the key a written page module is kept under',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '7829d59d043609c333d488947fd89da118e2abbcbc1af06c740064b03c17e164',
        unchanged:
          "a call of a custom operation whose implementation answers gives what it gave, and one that fails is refused as it was: only a table made for a recorded or verified run also notes the failure; a reduction over a list with nothing to reduce is refused too where the implementation given under its operation's name is bound to another operation, as one over a list with something was",
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '5785528cd9902141b5fe70612013dd81f7ecef4ca309ac55140138648f650a65',
        unchanged:
          'a history and a journal come in through `takeWire` (`historyTake.ts`), which bounds and copies what is read before its Schema; what is written is the same text, and what a history written by an encoder reads back as is the same',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '96f7b183c63ab5add249325448111ca5d6420bcfd0014f0ab8ecb041ad1b18e2',
        unchanged:
          'the wire grammar and digest of each wire value are unchanged. A secret formerly miswritten as escaped data now gives different bytes and therefore a different digest. Ambiguous legacy values may be refused before hashing.',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '7bf959239ce8e0958f99d8776a9ed4685eca17f1a0fe3f608a72bc22c7798b01',
        unchanged:
          'Migration arguments are held before crossing a segment. The history encoding and interpretation of stored entries are unchanged.',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '27fcadf54d5be12a878d06ddd9ce243fe19073e84d339ef021f99e3cf1b0a126',
        unchanged:
          'The same command, outcome and entry schemas are shared across envelope variants. Decoder construction moved behind the state codec cache without changing the wire fields or checks.',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '43dec18e4592236586358fe2504d1e8ce48c7e5e7c022a4ed9736dd44a066eb7',
        unchanged:
          'Replay uses the Schema to restore held forms per key. The history envelope and content-hash domain are unchanged.',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: 'd950404326dc568bb22e9e004c8fdea11231e8af4872c6e9ad3829bda7742fda',
        unchanged:
          'the wire grammar and the digest of each wire value are unchanged, and a text written before is read as it was. A write that spells an envelope, made by a step that wrote a secret too, was written unescaped and is escaped now, so its text and digest differ. A value that could not be read back is refused before hashing.',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '21976b7ffc51011b34975de5e3aeef61e31426b5e5d59724268f106203b3416b',
        unchanged:
          'the text written and what it is read as are unchanged: `withoutSecret` moved here from the fold of a journal, and a replay asks it too',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '21976b7ffc51011b34975de5e3aeef61e31426b5e5d59724268f106203b3416b',
        unchanged:
          'a text written before is read as it was, and a value that was read back as itself has the text and the digest it had. Of a place that takes null and undefined, the one that was read back as the other is written as an envelope, so its text and digest differ (#931)',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '21976b7ffc51011b34975de5e3aeef61e31426b5e5d59724268f106203b3416b',
        unchanged:
          'the text written and what it is read as are unchanged: a verification no longer agrees with an answer that leaves a secret out',
      },
      {
        version: 'metakit-history@1 metakit/history@1 1',
        hash: '12568d1b5f6e58ca14404691cde70fa73a6c2b8ffd41ad8142c031211d9148e3',
        unchanged:
          'the text written is the same: a write read back from it holds a secret without its content where the secret was, and is written again as the same text',
      },
      {
        version: 'metakit-history@2 metakit/history@1 1',
        hash: '838c7e24bb2dc572c4c45bc7837525d075b22ef8f721305284d2ed24dc276e5d',
      },
      {
        version: 'metakit-history@2 metakit/history@1 1',
        hash: '6d06c67305600ae6911612e14ede471d46cbf450975db1364e22a16305f242c6',
        unchanged:
          'nothing written is spelled another way: whether a value holds a secret is asked with less made for it, of the same parts',
      },
      {
        version: 'metakit-history@2 metakit/history@1 1',
        hash: '842d892389efe25929a1c2374794132bc205d61f495b208c8ce3f03829c8f6d7',
        unchanged:
          'the Schema of a value is projected once, where it was projected at each node to what it was already: 19,980 values are written alike',
      },
      {
        version: 'metakit-history@2 metakit/history@1 1',
        hash: 'a33bba0c0bdf4852c51eb33088341b937cdc55d75fe392b26b0ef4672a17e597',
        unchanged:
          'no text a writer of either format made is read or written otherwise: one that no writer of format 1 made is refused under that name',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: '1d9c89c61e015c8b74aed0a348b413622d935a35afd9c07337a53a7bfeb68cf4',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: '40802d317fe471a547054a5fe2c2181cbec8eb7278ce84ec2748680d4d806890',
        unchanged:
          'A declared record uses the existing record codec with its destination Schema. Its transition identity moves to 8. The same history envelope still carries ordinary records and records stored under the legacy spelling.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: '2dd222f61ca0456ddd29476a25cbb6161e31e87dc004ec5e75bb732f2216451a',
        unchanged:
          'Placement now consumes the evaluated record inside placeEmit. The same fresh hold and whole check run in the same order. Neither executable inputs nor wire records change.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: 'e8d8f3d91478ed2bebab1c3bb523f594bb8703b6cdd2abfca0cbab31bea840f2',
        unchanged:
          'The encoder now refuses fields a wire value would lose. The observed write tags, payloads and interpretation of previously encoded fields are unchanged.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: '4f1ec3e33810f910ec990cbdfa4c798def10cfefe53bcb32fed0854e07408fd6',
        unchanged:
          'The observed domain now uses the same descriptor walk as encoding. Encoded history fields and decoding are unchanged.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: 'd472dbb92de7a530246811e1f060fb4bf23553b75072facdca4aa5fde7a7aecd',
        unchanged:
          'Redaction, write flow and Schema checks now read nodes through nodeOf. They check the same reads and writes, and the history fields keep their encoding.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: '5d222cad0cbfbcfd29b34e6bfcf578f5933bc80888d261219fb73d0938d6eaff',
        unchanged:
          'The removed path-member stamp was never encoded. The copy helper still copies all own properties in order, and term replacement is outside history decoding.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: 'a209618842e208eb8b4dfdfdf758b6487813735226cfa7e88b8e25acd3bdd242',
        unchanged:
          'The private stamp now recognizes a runtime refusal. A decoded history cannot carry the stamp and the history format is unchanged.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: '5ee0d4f92ddeef50b701e6772b5bd4b0ad11d425334becd062cbc1425e674931',
        unchanged:
          'The new kind rejects live row terms at copy time. No row term is a history value and the encoding of accepted values is unchanged.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: 'a2c8f77740c2543dd2d0cbf54085b35e532ebaed1c1691e1b2b1f5b1cd967b29',
        unchanged:
          'A live list reader cannot enter history. Its copy refusal changes no encoded history value.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: 'c29fda2c78c326fad99e48ea79166297f05006bedcd447fed012114d033eaddc',
        unchanged:
          'Live change plans are refused at copy time and cannot enter an encoded history.',
      },
      {
        version: 'metakit-history@3 metakit/history@1 1',
        hash: 'b3ea994fb40372b1e1d8e62794f1821ea69216e8774b43d35a6d839d26fe28b2',
        unchanged:
          'The new live planning row cannot be copied into a history. Encoded records and their validation are unchanged.',
      },
    ],
  },
  {
    id: 'codec-journal',
    keys: 'a stored journal: its wire format',
    files: [
      'historyRawArm.ts',
      'made.ts',
      'copiedWith.ts',
      'transitionEmit.ts',
      'historyMember.ts',
      'historySpelling.ts',
      'journalCodec.ts',
      'journalData.ts',
      'journalPending.ts',
      'journalSegment.ts',
      'journalEntry.ts',
      'journalRetention.ts',
      'historySchema.ts',
      'historyEscape.ts',
      'historyFlow.ts',
      'historyHidden.ts',
      'historyOrder.ts',
      'historyRedact.ts',
      'historyRedactedMarkers.ts',
      'historySecretsWritten.ts',
      'historyTake.ts',
      'historyTypes.ts',
      'historyValueCodec.ts',
      'historyEntryDecode.ts',
      'historyEntryEncode.ts',
      'historyWire.ts',
      'heldParts.ts',
      'redactedMarker.ts',
      'redactedStandIn.ts',
      'refusalReasons.ts',
      'transitionObserveSchema.ts',
      'writeStepOrder.ts',
      'journalHead.ts',
      'journalRedactNormalize.ts',
    ],
    sites: [
      'journalCodec.ts#JOURNAL_FORMAT',
      'journalCodec.ts#metakit-journal@',
      'hash.ts#domain:journal-segment',
    ],
    history: [
      {
        version: "'metakit-journal@1' metakit-journal@1",
        hash: 'f0bb4a9d49dbd37806dc7b8bad0cf73073b5f7639f1b3f2c3fa9cad406f4fdd8',
      },
      {
        version: "'metakit-journal@1' metakit-journal@1",
        hash: '5ee2e2a3d51e1302d981347951a1c6088c498f3d3ba4a42e3a6ae5925ca40bad',
        unchanged:
          'the encoders and decoders of a state and of one entry are functions of their own, in `historyEntryEncode.ts` and `historyEntryDecode.ts`, which a history calls (row 301): the same text moved, and test/history-pinned-encoding.test.ts pins the bytes, taken before the move',
      },
      {
        version: "'metakit-journal@1' metakit-journal@1",
        hash: 'edbb3673954c322919615bfc5d4494acbfc9c71399091a5325885af2e0f3be00',
        unchanged:
          'the codecs of a stored value are a module of their own, `historyValueCodec.ts`, and `absenceOf` and `readHeld` are imported from the leaves that define them (row 301): the same code, and test/history-pinned-encoding.test.ts pins the bytes',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: 'a075626b1720481ca6c2f38161d017319092e306ac991494894cae742802cb9a',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: '7737404e248f371aea07e14e3da22c4518286c5a088d5bf7e71454682a1e0739',
        unchanged:
          'one check of a segment’s shape is asked by `restore` and by the operations that commit one: the same texts are read and the same are refused',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: '87a4e76b9fe9a3240edbb3ace59a9deda462a6707d1bf8eb4e7ba153e55dd8eb',
        unchanged:
          'what a journal gives out is read back first, and a step whose recorded command says otherwise than the decoded one is skipped: every text that was written is written and read as it was, and one that is refused now was refused when it was read',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: 'eadbc328d0649e81f1bc9574621669b70ee19c3f812e3fb0df36d5a3762db004',
        unchanged:
          'what a caller gives a journal is copied once (journalTake.ts): a value that answers the same at every reading is written, run and compared as it was',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: 'ffaae2b52e9421bb804ed4d6373127fe407330a82e5477d4de805a73d27e6e5f',
        unchanged:
          'a history and a journal come in through `takeWire` (`historyTake.ts`), which bounds and copies what is read before its Schema; what is written is the same text, and what a journal written by an encoder reads back as is the same',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: 'ffaae2b52e9421bb804ed4d6373127fe407330a82e5477d4de805a73d27e6e5f',
        unchanged: 'the text written and what it is read as are unchanged',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: 'ffaae2b52e9421bb804ed4d6373127fe407330a82e5477d4de805a73d27e6e5f',
        unchanged:
          'a log written before is read as it was. A null or an undefined that a journal refused, as it would be read back as the other, is written as an envelope (#931)',
      },
      {
        version: "'metakit-journal@2' metakit-journal@2 1",
        hash: 'ffaae2b52e9421bb804ed4d6373127fe407330a82e5477d4de805a73d27e6e5f',
        unchanged:
          'the text written and what it is read as are unchanged: a verification no longer agrees with an answer that gave a secret the log does not tell of',
      },
      {
        version: "'metakit-journal@3' metakit-journal@3 1",
        hash: '131c58eac1773157b0a5101e412dd2c9ade8c68c0af6a48a210bae2db668d190',
      },
      {
        version: "'metakit-journal@3' metakit-journal@3 1",
        hash: 'afc93bf9323d47a3a0b51e128b403e8a9b3b68fb27f9e79dd62b68470e554716',
        unchanged:
          'nothing written is spelled another way: whether a value holds a secret is asked with less made for it, and a place is read with no term made',
      },
      {
        version: "'metakit-journal@3' metakit-journal@3 1",
        hash: '318e23e8745eb1cc8506ffd676fc619e78826dcb837cd88efdd8e280700e1973',
        unchanged:
          'the Schema of a value is projected once, where it was projected at each node to what it was already: 19,980 values are written alike',
      },
      {
        version: "'metakit-journal@3' metakit-journal@3 1",
        hash: '66bf59653e903af8b1d06194ed9b4c738d5ed18f484ef62ef60baad2c23b220c',
        unchanged:
          'no text a writer of either format made is read or written otherwise: one that no writer of format 2 made is refused under that name',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: 'fa68b776dea01100f06a924cef229b1f1cd16be45e3750dadd40d13a5e01db15',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '8d21b650415d649aa232272314856c42b30fa0ff4cb6b5790f5612b69ad31db0',
        unchanged:
          'The envelope and stored entries are unchanged. The machine pin includes the new transition identity. Replay compares declared records in their stored form instead of treating them as legacy logical records.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: 'e843e22943c42b10668895b11106386d3b4ae4a8932a62d8bd2cac67e7698a04',
        unchanged:
          'Placement now consumes the evaluated record inside placeEmit. The same fresh hold and whole check run in the same order. Neither executable inputs nor wire records change.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: 'd0742c967133daaa3ae1a843961d1a426c7d8d58ca18aa12522adae5a07d1e24',
        unchanged:
          'The shared write check rejects unrepresentable live fields before encoding. Every encoded journal still uses the same fields, tags and decoding.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '1d76e2d6b6b9590b4ed764c599e4cfa8919704d09af959a6ac380c0a069e9d1e',
        unchanged:
          'The observer rejects lossy fields before encoding. Journal tags, payloads and replay of encoded writes are unchanged.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '170a9fb5d6211b2feb06e46349c36a6fb1ff08993dec084f7e023f9743c58808',
        unchanged:
          'The shared history flow and Schema checks use the same write and rule nodes. Neither journal entries nor their decoding changed.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '465f0f149c9da936f53d5e2c5dcdf2a2ee2f428cbc53aeb4ce0e139719604bc5',
        unchanged:
          'The path-member stamp was local to expression construction. Journal copies retain the same properties in the same order and never use term replacement.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '1f9a589f4491645fa00a6c2ce85dfd549691a7a5cbf382204e73383770597573',
        unchanged:
          'The stamp for a live refusal is private to the process. The journal encodes no such stamp and the wire format did not change.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '47a4a9c1a05de20baf9c5bd27692ce04b842bc1709cd001d81a9fb8427232b7e',
        unchanged:
          'Kept row terms cannot enter journal data. The copy diagnostic for the new kind does not change journal bytes.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: 'd007c38bdc010048ea357424dbfa18bd6aa80a7e0d0f46c22efbca69fcc4ae80',
        unchanged:
          'Journal data cannot hold live list readers. Their rejection at copy time leaves journal bytes unchanged.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '66e9eee31fbd45f0feed3b6d8dd1c10fa2e72642d79cd7bf25536ba8df11cebb',
        unchanged:
          'The new live plan kind changes a copy refusal. Accepted journal data and wire values are unchanged.',
      },
      {
        version: "'metakit-journal@4' metakit-journal@4 1",
        hash: '98c1adc0ff71a7e60068787947613929a9bffa228fe2842cf9a2aa5b1c69cffe',
        unchanged:
          'The extra live kind is a planning row. Journal data carries no live plans and the wire Schema is unchanged.',
      },
    ],
  },
  {
    id: 'codec-batch',
    keys: 'a host batch on the wire: its protocol',
    files: ['hostBatch.ts', 'hostBatchTake.ts', 'hostWire.ts', 'writeStepOrder.ts'],
    sites: ['hostBatch.ts#BATCH_PROTOCOL_VERSION'],
    history: [
      { version: '1', hash: '12fb509d239a8b9c680f2e0ee19cb3d91fcdfef5d903329ecdca3e658098935d' },
      {
        version: '1',
        hash: '0fc73140e016d71a70b3298c305d807686f6f60319aed00017e7635de49a77d0',
        unchanged:
          'answersAgree compares values by the referee sameAnswer instead of a wire equality of its own (#893): a referee keys no stored answer, and the protocol`s wire form is the same',
      },
      {
        version: '1',
        hash: '809a2ea56a606a2b8de803938a134547ef7988819f9bde73ad123d880e13ef35',
        unchanged:
          'A batch is copied once, in hostBatchTake.ts, and its version is read first; an id that holds half a character and an index of -0 are refused. Every batch the encoder wrote reads as before',
      },
      {
        version: '1',
        hash: '191f49052f1c0889f54729371f19d041705feb6570bbc59debd71629e646f02a',
        unchanged:
          'the limits a caller gives are asked whether they bound anything, and Infinity is no check of a length; the text of a batch is as before',
      },
      {
        version: '1',
        hash: '2f92bcc2b8882fa94ef9123158e08f16d849ca157a9f563f5516d0ff8bbd6871',
        unchanged:
          'the table of a program is asked about once for each call; what goes over the wire is the same',
      },
      {
        version: '1',
        hash: 'd9b27d5cc8d0f45c9effb4735d2ba344cddc2cd4e558299059ce8fde7eb9990b',
        unchanged: 'the refusal of a message is made by one function, with the same fields',
      },
      {
        version: '1',
        hash: '10edd980926dfe07b99d777bae220627232dfefe8c437afef147418a0da79415',
        unchanged:
          'the key now holds the wire of a value and the names of the stages of a step. Neither changed since its last record.',
      },
      {
        version: '1',
        hash: 'e536bf44cce29c2b4770a76a178a13fd5ca88ab62039114223b778e81daf9fc2',
        unchanged:
          'The items of a list are walked by a function that moved to listItems.ts. A batch is written as it was.',
      },
      {
        version: '1',
        hash: 'd259f10cf645bb4ef5820d3033d7d4084a0a5e0d90328d4d605cb4f4df680e41',
        unchanged:
          'Invalid live fields are refused before encoding. The batch tags and payloads on the wire are unchanged. Comparing storage after decoding writes no batch.',
      },
      {
        version: '1',
        hash: '7975fc4dc6c2cedb7cfb60f93a7680702a0f6611e420dd222d8f62e11390cacd',
        unchanged:
          'The host evaluates the same program node after checking term identity. Request and response tags and field encodings are unchanged.',
      },
    ],
  },
  {
    id: 'codec-manifest',
    keys: 'a stored tooling manifest and the diff read from two of them',
    files: ['toolingManifest.ts', 'toolingDiff.ts', 'toolingAnalysis.ts'],
    sites: ['toolingManifest.ts#metakit/manifest@', 'toolingDiff.ts#metakit/manifest@'],
    history: [
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: '6e17b2657827f68d513284b2cf2420766ff63c77403497643bd3da2ae16b8ab4',
      },
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: '54a503a0de920ccd185f050657d582a2229259dcdd145df8fd9e874890895b4b',
        unchanged:
          'decodeManifest copies the manifest once and works each hash out again from its text; every manifest that manifest() wrote decodes to the same value',
      },
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: 'fd0fc8837d3f7919c8a54d9babd571dd198657e7f414df186241e67802b3bffa',
        unchanged:
          'a transition is recorded where it is built and asked for where it is read; a copy of a transition is refused; the manifest of any other is the same',
      },
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: 'ecafed5e87767f69516358990079cac1e0493362cb05e94fc66ce4fae8f66f2c',
        unchanged:
          'the manifest lists the relations a definition folds by the digest it listed them by; only where the node holds the relation moved',
      },
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: '5d479e43a5b63cbb432a95303d46f7207f46d7ad1edc15d4e5405cbb90ba8d11',
        unchanged:
          'the key now holds the module that lists the parts of a definition, which say what it refers to. It did not change since the last record.',
      },
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: '126fc4c40641a51d624f3f5c65d1b7c7f860a9f0428f3973066fd8c36640bf7b',
        unchanged:
          'Manifest analysis and hashing take the same expression roots in the same order. Referents, labels and encoded entries are unchanged.',
      },
      {
        version: 'metakit/manifest@2 metakit/manifest@2',
        hash: '5ff4441d40023e488670948c33c794427973e5265819958ef935818ae78772d7',
        unchanged:
          'The new live kind cannot be persisted. No manifest field or representation of a portable term changed.',
      },
    ],
  },
  {
    id: 'target-table',
    keys: 'the identity of a target table',
    files: ['targetTable.ts', 'targetTableBuilder.ts', 'targetTableRow.ts'],
    sites: ['targetTable.ts#metakit/target-table@'],
    history: [
      {
        version: 'metakit/target-table@1',
        hash: 'c3b840fea1c3611965fd4640a9919cb3f572c3ed88c17ed5472e63f31ed362c0',
      },
      {
        version: 'metakit/target-table@1',
        hash: '585616e61a317d329268b9260cb8da945bbe1a091c0ecb2af6445ffe6028b09e',
        unchanged:
          'the key now holds the rows of a table and what builds it. Neither changed since its last record.',
      },
    ],
  },
  {
    id: 'language-profile',
    keys: 'a language profile a stored definition names (`safe-int-k3`)',
    files: ['languageReadiness.ts', 'artifactLimits.ts'],
    sites: ['languageReadiness.ts#metakit/safe-int-k3@'],
    history: [
      {
        version: 'metakit/safe-int-k3@1',
        hash: '20b724fe7373dac266ead61c3470627e67c59a8e58a74b1dd5bb9c955770ebb1',
      },
      {
        version: 'metakit/safe-int-k3@1',
        hash: '2df1888b7bfaec4fcb7ee36289374e7f94a784ccbacf7113091d94edb4db5774',
        unchanged:
          'the text predicates moved onto one leaf (`portable.ts`, #899): each reader refuses a NUL and reads a lone surrogate as U+FFFD where it did, in the same words, so no stored answer changes',
      },
      {
        version: 'metakit/safe-int-k3@1',
        hash: '26f61657ef4320c855f898741720bacad11144b53ca3b30344161c9d8f282bf3',
        unchanged:
          'a reader that was given a term reads its node only where this copy made the term (`nodeOf`), and throws for any other value: a term made here is read, prepared and answered as it was',
      },
      {
        version: 'metakit/safe-int-k3@1',
        hash: 'a6060c55fbeea9e6f50fb9747fd939d668a68529ea0b988cfb1f1cb910d84a55',
        unchanged:
          'a table is made by Operation.implementations and its entries hold the code that runs them; a profile names the same operations',
      },
      {
        version: 'metakit/safe-int-k3@1',
        hash: 'e155dce9fc012cfe3868a51e36a536c54f56187a1d2c511ed81213bcb70fc2e8',
        unchanged:
          'the key now holds the limits the profile names. They did not change since its last record.',
      },
      {
        version: 'metakit/safe-int-k3@1',
        hash: 'ed846560448123e46563fe268dc207b1a3b018ac3592be3a3262f6456bdd99e4',
        unchanged:
          'The profile admits value.as, which no term held before. Every definition it admitted it admits.',
      },
    ],
  },
  {
    id: 'hash-expr',
    keys: 'an expression`s content hash',
    files: [
      'artifactEntry.ts',
      'artifactTable.ts',
      'artifactCalls.ts',
      'artifactCanonical.ts',
      'artifactWire.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
      'wireRead.ts',
    ],
    sites: ['hash.ts#domain:expr'],
    history: [
      { version: '4', hash: '10bd808a436bfaf462bac9239b8b97884080d6dea1243754fad7165c6dac8d13' },
      {
        version: '4',
        hash: 'd878ec710707debb11d2664ebfcd34d01b32afbba67aa70486ed2409ecbd84b4',
        unchanged:
          'a table is walked by a loop and not a recursion; the order, the keys and the hashes it gives are the same',
      },
      {
        version: '4',
        hash: 'c3638d3c087931b4fe7ee93aef5e9c9ab473f8d64a8621bb28bbb163adb13c8b',
        unchanged:
          'the limits a caller gives are asked whether they bound anything; the hashed text is as before',
      },
      {
        version: '4',
        hash: 'dabd39605917d07437665a78c0b8ffe4b2b4180b3f3e9eccd39494afaee496a4',
        unchanged:
          'only a constructor makes a node and each copies its lists, which moved the literal walk and the record of folds to leaves of their own; the text that is hashed is the same (the golden hashes stand)',
      },
      {
        version: '4',
        hash: 'dabd39605917d07437665a78c0b8ffe4b2b4180b3f3e9eccd39494afaee496a4',
        unchanged:
          'the code that runs an implementation moved onto its entry; the text that is hashed is the same (the golden hashes stand)',
      },
      {
        version: '4',
        hash: '31a8721127dc0e39cea69bf2d27ebcb2ec2d414b1df7aec9f2a794beabcb2192',
        unchanged:
          'a fold over related rows is written with the digest of its relation, and one with no digest has no hash: no payload written before held one, so the hash of such a term is a new one and no kept answer is found under it by another term; a term that folds no related rows is hashed as it was',
      },
      {
        version: '4',
        hash: 'cf3cf773063263c9728156e0d4e3ddaeaad5abda832d0ffa9743e499cd786ec0',
        unchanged:
          'only a read that converts under a place with a Schema is written another way, and so gets a hash of its own where it had the hash of the read that does not convert; `read-hashes.test.ts` holds the hash of every other kind of read',
      },
      {
        version: '4',
        hash: 'd0167bc6a8303ab1c2572412a6b4b619851b02436752271996e18e8ca8a7fb23',
        unchanged:
          'the key now holds what its entries are made with: the interface a path reads, what a call means, a literal and the forms of a read. None of them changed since its last record.',
      },
      {
        version: '4',
        hash: 'a6f04ebb1e6bed1acad6d8356a007883beaf9d676d7300085fd51b0009b909b9',
        unchanged:
          'The golden hashes (test/c7-golden.test.ts, test/c4-hashes.test.ts) did not move: what a hash is made of is written as it was. A field of a record is listed by its name alone, so a term that listed more of it has a new text and a new hash.',
      },
      {
        version: '4',
        hash: '62c0cfec9137b3eade181df96b47e4163d437ae7f235e76a8a56044da1ca7adc',
        unchanged:
          'The expression branch passes its existing node to exprHash. The portable artifact branch and canonical text are unchanged.',
      },
      {
        version: '4',
        hash: 'caa89ba432a2ca22f746bec447a5410cc04276e83630682c104a1d4810bf1243',
        unchanged:
          'The ownership check rejects foreign terms before hashing. Portable artifacts and genuine expressions still follow the same hash paths.',
      },
    ],
  },
  {
    id: 'hash-transition',
    keys: 'a transition`s executable and contract hashes',
    files: [
      'made.ts',
      'copiedWith.ts',
      'transitionEmit.ts',
      'transitionHash.ts',
      'bundle.ts',
      'absenceWrite.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'listEdit.ts',
      'recordFields.ts',
      'sameData.ts',
      'schemaInterface.ts',
      'transitionPatch.ts',
      'transitionWay.ts',
      'valueCheck.ts',
      'writeHolds.ts',
      'writtenCheck.ts',
    ],
    sites: ['hash.ts#domain:transition', 'hash.ts#domain:transition-contract'],
    history: [
      { version: '6 2', hash: '0f691878de7f0c1f95fefe57cd535b8539c7a01e8e8eb72a7a7cd39633877ae4' },
      {
        version: '6 2',
        hash: '94a7597b422b6741498f712b196d8f13334c4373adcaf1a6f3acda77f07c62a6',
        unchanged:
          'Loadables review #4 (H1, H2, M2): `transitionHash.ts` includes `keeps.recorded` in the executable hash only when non-empty (ordinary transitions hash identically, and recorded-obligation transitions hash to a fresh distinct payload that cannot hit prior collided cache entries); `bundle.ts` fails closed on recorded obligations and aligns emit/metadata limits',
      },
      {
        version: '6 2',
        hash: '0409e690811d028098de46daccca5b97146e31487e820ca5ed1491c507f1974e',
        unchanged:
          'the recorded part of the executable payload names what each write must find (its variant checks) where a state is recorded, which only a loaded transition or one assembled from it holds; every other transition hashes as it did, and one that gains the part is keyed anew',
      },
      {
        version: '6 2',
        hash: '079229d91f09dccef2d40252d9892b6413943cc539dd2fdb7a686ae702d67b08',
        unchanged:
          'a reader asks one private record whether this copy made the term it is given (`term.ts`, `made.ts`) and refuses any other: a term made here is read, lowered, hashed and answered as it was, and an answer kept under a node`s key is the answer for that node',
      },
      {
        version: '6 2',
        hash: 'fdbfc92a3c4ec1c53e42fc0ae1d7de8d42c4e9a6deee6fa662cc939f971a15b3',
        unchanged:
          'fingerprintOf moved here from bundleDecode.ts, and the encoder asks checkBundle; transitionBundleHash and every hash are the same',
      },
      { version: '7 2', hash: '8d02c3129ec7d267717875f9afde0f0744de93c21024cd24057fa64eb805b52d' },
      {
        version: '7 2',
        hash: '54c52aaf3d72cb414a431e67bd5608c1a87055a5d275bde0fc622423dd2e58ca',
        unchanged:
          'the limits a caller gives are asked whether they bound anything; the hashed text is as before',
      },
      {
        version: '7 2',
        hash: '85e856e93a282bce571c66d4a7be958f0d41b323861d0f190e440b106b771ac0',
        unchanged:
          'a transition is recorded where it is built and asked for where it is read; the Schemas it holds have the AST they had; the goldens and the small machines hash as they did',
      },
      {
        version: '7 2',
        hash: '3036abe6ddf35474cfb5ce1c35c7f24271744e8b9a36b1b6df8b549d9bfc45e2',
        unchanged:
          'Capturing a bundle request fixes when its options are read. Neither the executable payload nor its digest changes.',
      },
      {
        version: '7 2',
        hash: 'fe8ed10fce810bdc18636fde2952663e7a54c4b1d6ac731f6539a1c7c779da54',
        unchanged:
          'Capturing bounds before hashing leaves the transition parts, node hashes and executable payload intact.',
      },
      {
        version: '7 2',
        hash: 'ae3d2d0d90d08e3a7d35cdd0dc160a2270ef3ccbd79e4bb797a187269bc62833',
        unchanged:
          'The bundle import moved. Arrays already hash through the list branch before records, and no transition or contract hash input changed.',
      },
      {
        version: '7 2',
        hash: '37bab435bbe986c536931b9d2300ccd68339c2f7b42e180ca0f5d6d3827dc0ee',
        unchanged:
          'a recorded check is written by writeCheck (writtenCheck.ts), which a loadable definition shares: the same records for undefined, a bigint, -0, NaN and the infinities, and the same keys, so the same hash',
      },
      {
        version: '7 2',
        hash: 'd51bed15a3678a3c3d8138cf26c5ef440d9a7986c1ab393fcbc78ef85335434d',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. It also holds what says the way of a write, and how a hold and a recorded check are described. Since its last record none of these changed but in a function no hash asks. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Some 300 definitions of every kind hashed by the source of a819e33ea and by this one are the same.',
      },
      {
        version: '7 2',
        hash: 'a2944b0721f32099f8b5967db29c4c8b7e23b182db2c61772da79d572ab35245',
        unchanged:
          'The golden hashes (test/c7-golden.test.ts, test/c4-hashes.test.ts) did not move: what a hash is made of is written as it was. What a state admits is worked out in valueAdmits.ts, and a record names its fields and no hold of them.',
      },
      {
        version: '7 2',
        hash: '0b77e63915ab80c1247b3e2f00aa7ba2aef799d323c2bc7d5a8afcf168c7b26b',
        unchanged:
          'listCall asks preservesKey for the same three edits. The transition hashes in c7-golden and c4-hashes stay the same.',
      },
      {
        version: '7 2',
        hash: '0c946e2b65dcc2330ea1b29fe4256017011ba18d691272ba57cd865e9decd9ed',
        unchanged:
          'Only a lookup on the supplied fields was added to recordFields. Neither the field list nor its encoding changed.',
      },
      {
        version: '7 2',
        hash: '24a1d403d0bfa6156ea526be5a754c1bc1f3b5cc4987e8e98fa663c3db7dff26',
        unchanged:
          'The shared absence writer names the target of an ambiguous null refusal. No transition field, hash input or encoding changed.',
      },
      {
        version: '8 2',
        hash: '07b14313abef1267c5977a76d02aedb83e68bbc1029d57847ade832b8c05ddd5',
      },
      {
        version: '8 2',
        hash: 'de6cde831b32829f38a6762c956c9a7a81f4536cc00ef3d0d914f873ed480d6a',
        unchanged:
          'Placement now consumes the evaluated record inside placeEmit. The same fresh hold and whole check run in the same order. Neither executable inputs nor wire records change.',
      },
      {
        version: '8 2',
        hash: '03a904b23b9f96eacac53e5a346d78272dac5bc3fd9a1ef1bb11b85e56b7aafe',
        unchanged:
          'Only how a union write calls its alternative plans changed. Their descriptions, order and contribution to the transition identity are unchanged.',
      },
      {
        version: '8 2',
        hash: 'ef98e04bc3690857ee55141493ec80a0eb5fc1dd6ce084b51c1d3053bab53772',
        unchanged:
          'A conditional append now reads stored rows in either arm order. The term, write way and hold plan that enter the executable hash are unchanged.',
      },
      {
        version: '8 2',
        hash: '5a1a033f14861ecf77d7b5a35423f7feba088635265cff8e67e5779e2127ac0b',
        unchanged:
          'Only the guards in listCall changed. The transition hash still reads the same terms, write ways and hold plans.',
      },
      {
        version: '8 2',
        hash: 'd2c6c42f3caee2031f825c6f36df5be309ddea1e4f60280bbf020c3c15a453e1',
        unchanged:
          'The row identity check moved into placeBefore. It changes neither the hold plan descriptor nor the transition or contract bytes. Evaluation 71 and the page runtime key cover execution.',
      },
      {
        version: '8 2',
        hash: '53a5d815615e8268ad1fa565a48a670400610eecb8f133859d4f50e0995a9fc7',
        unchanged:
          'The hold executor shares the field and member walks. Neither plan descriptions nor the transition and contract bytes changed.',
      },
      {
        version: '8 2',
        hash: '07152882d97c639e9a28425567d5461a88d07f167aea6a85b4ae983bbe00121b',
        unchanged:
          'The selector refusal affects execution. The plan descriptor and both transition and contract payloads are unchanged.',
      },
      {
        version: '8 2',
        hash: '6f414ce6bb59a4c4c14529408e3f492f4ed172e35f3571ae219a567d0cb5e5be',
        unchanged:
          'Execution visits fields in stored-place order. describeHoldPlan still emits named plans in declaration order, preserving the recorded transition descriptor and contract bytes.',
      },
      {
        version: '8 2',
        hash: '1af6cf7f5b483b71c59cfda112b34faf8b8b7d1661a34950cfa15c86f8886d25',
        unchanged:
          'Recorded holds with symbol fields now refuse before hashing. The portable descriptor and all representable payloads keep their bytes.',
      },
      {
        version: '8 2',
        hash: '36f66553ee521ea41a152a3047b6982b605f22399e222a877551ffa505a169f1',
        unchanged:
          'Only native placement combines competing symbol failures. Recorded hashes still refuse symbol holds and the portable descriptor is unchanged.',
      },
      {
        version: '8 2',
        hash: '3ef685e98b6ebf3909ddd96f2a36cc6474b9aad4f01505d6f22bcbf72d728ac4',
        unchanged:
          'The hash reads the same guard, write and postcondition nodes. Write classification now takes the original equation with the same target and value instead of wrapping the node again.',
      },
      {
        version: '8 2',
        hash: '4082bcc8f3b4f3d3842e6034518691a420bf644b866321a4389be9b7f0b05fd0',
        unchanged:
          'Recorded input and supplied checks share one traversal helper. Each retains its own label, check order and null for absence.',
      },
      {
        version: '8 2',
        hash: '286a7399efabcdac3db4acd7e2c44e022b2496c033ca408778d0d0355f1082a9',
        unchanged:
          'The removed path-member stamp never entered a transition digest. Existing copies keep all own properties and the hash reads the same write targets and nodes.',
      },
      {
        version: '8 2',
        hash: '832900df380f8574e43812649e2bb88972594f69cee8d07f197b56bbb6dcd426',
        unchanged:
          'The additional private kind for live refusals changes neither the transition description nor its executable or contract hash inputs.',
      },
      {
        version: '8 2',
        hash: 'd8627d4617306c34230d67f9982f0146f027c62771d43d39953576fe682653c9',
        unchanged:
          'The bundle checks its path declarations after computing the fingerprint. The executable and contract payloads are unchanged.',
      },
      {
        version: '8 2',
        hash: 'e756e1a6866e923b33fac2e723dfb81316e9250b2fae698080eb727a66b331a0',
        unchanged:
          'Authenticating Kept rows adds a live value kind only. Transition terms and the text of their hash are unchanged.',
      },
      {
        version: '8 2',
        hash: '2c60082090a8004c89baf13906ee64355b2654fe4a77d81071f394a9e451ebfa',
        unchanged:
          'The authenticated list reader only occurs in Kept pipelines. Transition payloads contain no pipeline stages.',
      },
      {
        version: '8 2',
        hash: '675a6dba2060b0a60b6022b169f32b0e4742ea49f4b949eacd3f79b25c6dc73b',
        unchanged:
          'Plans hold a transition and the expressions they answer. Transitions contain no plans, so their digest payload is unchanged.',
      },
      {
        version: '8 2',
        hash: '4c3d46cea709622aec1c634ea71a6bf3dcc7921bf23b2e3927f849b85ff7efb0',
        unchanged:
          'The planner binds a row to an existing transition. The transition does not contain the row and the hashed fields are unchanged.',
      },
    ],
  },
  {
    id: 'hash-transition-spec',
    keys: 'a body-less transition contract`s hash',
    files: [
      'transitionSpecHash.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: ['hash.ts#domain:transition-spec'],
    history: [
      { version: '1', hash: '4bea3755b8984ec8c1848fe007b8f6838294f561f375b1eb5813d8acf54d3e93' },
      {
        version: '1',
        hash: '5380972d8c9111a9021033d15ff781b00018c9affa7775cd8747bc76e19458c6',
        unchanged:
          'Requires and ensures use the same captured limits. Their terms and the hashed contract are unchanged.',
      },
      {
        version: '1',
        hash: '5c051ebf34ec8d13cedd9c2a30e2f7a6cd567b69ebbb1a17b1da41507ce86acb',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Nothing else in them that it writes changed since its last record.',
      },
      {
        version: '1',
        hash: '02cbfbc00e5a39035f9350a406fd0cf4cd7c46d2eb7779bb8bc0427cf8f5bddd',
        unchanged: 'An unused import went. No hash is made of it.',
      },
      {
        version: '1',
        hash: '91b8c963964c6961ec7dd7f937eb2d6ba5bc4ec47783dd6f844a52f500e9b4d2',
        unchanged:
          'The checked reader extracts the same requires and ensures clauses in declaration order. The contract payload is unchanged.',
      },
    ],
  },
  {
    id: 'hash-definitions',
    keys: 'the executable and contract hashes of functions, derived operations and machines',
    files: [
      'definitionHash.ts',
      'artifactCalls.ts',
      'toolingAnalysis.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'historyOrder.ts',
      'machineTypes.ts',
      'redactedJson.ts',
      'redactedMarker.ts',
      'sameData.ts',
      'schemaInterface.ts',
      'wholeCheckForms.ts',
    ],
    sites: [
      'hash.ts#domain:fn',
      'hash.ts#domain:fn-contract',
      'hash.ts#domain:machine',
      'hash.ts#domain:machine-contract',
      'hash.ts#domain:operation',
      'hash.ts#domain:operation-contract',
    ],
    history: [
      {
        version: '2 2 4 2 2 2',
        hash: '70f8234ff2a32246ba5e1a45a73b96743884644f88d276f7dd0fe432e86567fa',
      },
      {
        version: '2 2 4 2 2 2',
        hash: '01dd7878e63dd0ae3171f761f84159aa941ba6fc1d63c747b610e7ecd4544209',
        unchanged:
          'a transition is recorded where it is built and asked for where it is read; the Schemas it holds have the AST they had; the goldens and the small machines hash as they did',
      },
      {
        version: '2 2 4 2 2 2',
        hash: '4fb70358c2b1a04f8a9917737431ad053ac2eb426dd8d6fad03623e10536245e',
        unchanged:
          'a fold over related rows is written with the digest of its relation, and one with no digest has no hash: no payload written before held one, so the hash of such a term is a new one and no kept answer is found under it by another term; a term that folds no related rows is hashed as it was',
      },
      {
        version: '2 2 4 2 2 2',
        hash: 'bcc1e885649b22420787250240e46bc927c37c1e65547ac763d805f2d8d60f4d',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. It also holds the visibility of an arm, and how a start is written. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Some 300 definitions of every kind hashed by the source of 705fa5f02 and by this one are the same.',
      },
      {
        version: '2 2 4 2 2 2',
        hash: '66e6c2ec9529563cb932d6d21795e350bf3b21b91dedf01872b210b44fe65d77',
        unchanged:
          'The golden hashes (test/c7-golden.test.ts, test/c4-hashes.test.ts) did not move: what a hash is made of is written as it was. Which declaration is a class is asked of classFields.ts. A term put where another definition read is now read by its Schema where the two read apart, so such a composed definition is another term and has another hash.',
      },
      {
        version: '2 2 4 2 2 2',
        hash: '9e16a242ae39b5604fdd6caa930a6a111ae6d74a0ffcbd73ad95f7a4e594fe2b',
        unchanged:
          'The body, preconditions, postconditions and obligations retain their nodes and order. Tooling labels and the list of roots hashed for each definition are unchanged.',
      },
      {
        version: '2 2 4 2 2 2',
        hash: 'e5d962bd6a7435b21b9c4cf1c74760e725d899574aac92c3236111dc2bdd462a',
        unchanged:
          'Kept stages belong to a pipeline digest. They add no tags to the definition payload.',
      },
    ],
  },
  {
    id: 'hash-signature',
    keys: 'a primitive operation`s signature hash',
    files: [
      'artifactCalls.ts',
      'toolingManifest.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: ['hash.ts#domain:signature'],
    history: [
      { version: '1', hash: 'def2a4d77087457e0168471fa07d18c3d5325911e68d9fd77097b50d6f33677b' },
      {
        version: '1',
        hash: 'cedbcca9390d7a62f476bed3426a6cb1a883e631323772fe8ad741100dcc38a1',
        unchanged:
          'an operation’s Schemas are frozen where they are and its arguments read once; its signature is the same',
      },
      {
        version: '1',
        hash: '17bc5381146fe1b4a4e7921e33ba504073a63fb1394323bc269e7e5a0786a59a',
        unchanged:
          'a signature holds no fold over related rows but in a rule of a Schema, which now has no hash where it had one that named the relation by its name',
      },
      {
        version: '1',
        hash: 'd499a1e0408187a9f9247043f1550da3321111c6219bbd9c542fd81719062c0b',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Some 300 definitions of every kind hashed by the source of 705fa5f02 and by this one are the same.',
      },
      {
        version: '1',
        hash: '97820eb507fe6f6512c66c95aedfda1c95da5f1089fdddecfc78a7b945c2fdf4',
        unchanged: 'An unused import went. No hash is made of it.',
      },
      {
        version: '1',
        hash: '14f18b9c11473bcd0f4f26f15df20c4452eec7538c6b78201a5ae6308dc9ce81',
        unchanged:
          'The edit in toolingManifest reads expression entries through nodeOf. The primitive signature branch and its Schema interfaces are unchanged.',
      },
    ],
  },
  {
    id: 'hash-relation',
    keys: 'a relation`s contract hash',
    files: [
      'relationHash.ts',
      'toolingManifest.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: ['hash.ts#domain:relation'],
    history: [
      { version: '1', hash: '69850f9a5ad5ee37c1047db6ade0104591619f7d34b42c29ac01fe52c949df9f' },
      {
        version: '1',
        hash: 'cb5f6064841f61c46949be327fd71a9a512ec8a48ddb428ccc90b488bab58c19',
        unchanged: 'the Schemas of a relation are read as they were; its contract is the same',
      },
      {
        version: '1',
        hash: '34bbe1a1dc78c96007f20b71c8c0fae52f92e4f4a6ec7158682ded0f129109d6',
        unchanged:
          'the digest of a relation is made of the same parts; the module now also refuses to give one for a relation that does not say both of its ends',
      },
      {
        version: '1',
        hash: 'dd3837d90716709560e5c0a8e8bdfb756f5341781713b563bdd92b636c32dd1c',
        unchanged:
          'Fold and source identities share one registry module. Literal symbol numbers remain process-local, and the relation digest, wire and evaluation rules are unchanged.',
      },
      {
        version: '1',
        hash: '84a060c1410300e87c111523b6c0a121bcd564fc4c894612804b842198e406ed',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Some 300 definitions of every kind hashed by the source of 705fa5f02 and by this one are the same.',
      },
      {
        version: '1',
        hash: '98f1a4b8e4af459e56088dfa81586d66a3def107597f144a72f344f89e12b919',
        unchanged: 'An unused import went. No hash is made of it.',
      },
      {
        version: '1',
        hash: '613274f82dc4dec4f5130b83b739d39be4363940e23a44c210395b26c10f48c0',
        unchanged:
          'The edit in toolingManifest affects expression entries only. The relation branch still uses the same relation contract and key fields.',
      },
    ],
  },
  {
    id: 'hash-migration',
    keys: 'the executable and contract hashes of migrations and machine migrations',
    files: [
      'migrationHash.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: [
      'hash.ts#domain:migration',
      'hash.ts#domain:migration-contract',
      'hash.ts#domain:reversible-migration-contract',
      'hash.ts#domain:machine-migration',
      'hash.ts#domain:machine-migration-contract',
    ],
    history: [
      {
        version: '1 1 1 1 1',
        hash: '05813bf4a53f20b9de72f111fcbd390e37bf566d17b709f5ece96b126b9b6412',
      },
      {
        version: '1 1 1 1 1',
        hash: '413f8eb03c54ebe3bddd9be87eb93b9d6e1faee08a55a05a1b188c9c3d9819b6',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. Since its last record two hashes that two things shared were corrected. A migration of a Schema with a domain on its `Schema.suspend` had the hash of the one without, and has its own (#949, which left schema@2 where it was). One of a Schema that wears a collection`s annotation on another parser had the collection`s, and is refused (67c80bd92). Some 300 definitions hashed by the source of 9b0418f96 and by this one show no other change but the version of the codec, which the interface of a rule writes beside it.',
      },
      {
        version: '1 1 1 1 1',
        hash: 'e85ce55deb003868fce2fcfe288653ba50055419f78e0fb2091a10826a5e1b50',
        unchanged:
          'An unused import went. No hash is made of it. A term put where another definition read is now read by its Schema where the two read apart, so such a composed definition is another term and has another hash.',
      },
      {
        version: '1 1 1 1 1',
        hash: '99b9a7036ece55a568263f43dee9f1194822fa806909bf555295c423923ea3df',
        unchanged:
          'The reader extracts the same guard, transform, input, supplied and postcondition nodes in the same order for root hashing.',
      },
    ],
  },
  {
    id: 'hash-policy',
    keys: 'an authorization policy`s hash',
    files: [
      'policyHash.ts',
      'collectionOrigin.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: ['hash.ts#domain:policy'],
    history: [
      { version: '1', hash: 'a7c0b502daa71773ee66c9e5dab79b36710b19219444a5bd87e4dc7269486841' },
      {
        version: '1',
        hash: 'bf819b1bb6d1529d9cd19ce1c5ec672273fb325398df1c62b564369a63e74592',
        unchanged:
          'Request limits are copied before hashing. Policy rules and their canonical ordering stay the same.',
      },
      {
        version: '1',
        hash: 'ce96ef63fec8f13e0fa33a0cafd9b36050170cbef2ed76a1432ee95971ad7fa3',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Some 300 definitions of every kind hashed by the source of 705fa5f02 and by this one are the same.',
      },
      {
        version: '1',
        hash: '98f6482f17cb08f36b7c7ba961556f51e89edb24e536de0f52248d6e51df0f5e',
        unchanged:
          'An unused import went. No hash is made of it. A term put where another definition read is now read by its Schema where the two read apart, so such a composed definition is another term and has another hash.',
      },
      {
        version: '1',
        hash: '9cf70d94f2e78530c68458eac3e9b7ebdd6f32c89358889b8e0c2a33c4baf6a0',
        unchanged:
          'Policy hashing checks each term before taking its node. The sorted rule names still pair with the same expression roots and disclosures.',
      },
    ],
  },
  {
    id: 'hash-kept',
    keys: 'a kept collection pipeline or join`s hash',
    files: [
      'keptHash.ts',
      'collectionOrigin.ts',
      'definitionHash.ts',
      'domain/annotation.ts',
      'keptMakePipeline.ts',
      'keptRows.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: ['hash.ts#domain:kept'],
    history: [
      { version: '1', hash: '9e980474f4bbc4ffa067c3f787f390e39aaa1f09a1adce16c9afe30f607ba523' },
      {
        version: '1',
        hash: '04f9226da78bd559e837175f1cd8ca767ebf27789dd9e3d0d156b1c9e18c5a72',
        unchanged:
          'Pairs/Change/Footprint/Kept audit fixes: `keptHash.ts` snapshots `options` and array fields once at ingress; canonical `metakit/kept@1` payloads and digests for well-formed kept definitions are unchanged',
      },
      {
        version: '1',
        hash: '1cd6cd3e3c0d620c1e1593e07c0432cc2c17990510e9c0e1711d5a90281c7890',
        unchanged:
          'A pipeline captures its bounds once for all operators. The normalized terms and pipeline identity are unchanged.',
      },
      { version: '2', hash: '7fba08e5fcd7425bd67adb9a3febbf3b824d620a7faad7685de7293124cb24fc' },
      {
        version: '2',
        hash: 'f885b280351048fb930d474ec2ec61d2be30d03120115106ac6745fdc7602908',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. It also holds the claims of an operation and what a map gives the operator after it. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). Some 300 definitions of every kind hashed by the source of a819e33ea and by this one are the same.',
      },
      {
        version: '2',
        hash: 'aad7d20f885a3cff33fc9976b07f4a6041994d7b8f4bc474cff5dbb88b60cef1',
        unchanged:
          'types alone change: what is placed under a path is compared with what the path reads, and the code that runs is the same',
      },
      {
        version: '2',
        hash: '267d009d488a329b367b31ff7b06b7de1634eeb3361fcee64171daba16ffc820',
        unchanged:
          'A reduce fold MetaKit did not make has no hash now, where it had one of what it said of itself. A pipeline whose next stage would store what a term made is refused as it is built. Every other pipeline hashes as it did.',
      },
      {
        version: '2',
        hash: '8305adcbe4ef31ea55753beba208cef53ef18acb895c5d96ef4cd5e885b1675d',
        unchanged:
          'Map and Distinct still check the same output terms. Sharing predicate construction and required-value checks preserves the extracted folds and their hashes.',
      },
      {
        version: '2',
        hash: '7f8f6e32fd1027a12891dd952be0320e773a01c0707f1fd482fac86f49caf1ab',
        unchanged:
          'The changed code in definitionHash reads function clauses and bodies. It leaves the kept pipeline and join payloads unchanged.',
      },
      {
        version: '2',
        hash: 'b4a93f9357db65ea270bb53764d17392898340ea1ea8a212042782145165f18a',
        unchanged:
          'Extraction refuses a row that reads its changing source. Accepted pipelines retain the same filter order, terms and keys.',
      },
      {
        version: '2',
        hash: 'f12548f90e7c518158d35b3ef85c87620dd70628d118069838c72e3ff033aaa5',
        unchanged:
          'Row syntax still hashes the same node and de Bruijn binder. The runtime implementation table stays out of the expression digest.',
      },
      {
        version: '2',
        hash: 'fbbbb5208f4629c3bf4ea8e7df37e1627f5934bb2e76866aead0ee73eb72e2d0',
        unchanged:
          'A Read stage contributes its own tag, source, receiver and selection to the digest. The payloads of prior stage kinds are unchanged.',
      },
    ],
  },
  {
    id: 'hash-language',
    keys: 'a domain language`s hash',
    files: [
      'languageHash.ts',
      'collectionOrigin.ts',
      'definitionHash.ts',
      'domain/annotation.ts',
      'sameData.ts',
      'schemaInterface.ts',
    ],
    sites: ['hash.ts#domain:language'],
    history: [
      { version: '1', hash: '971726ae6c49744792abeafc37625f1805c3750288f0693977b8ccad1fc9d59c' },
      {
        version: '1',
        hash: '639e7f65bafbe05eb10a5c8beb3903e063194df6c72bdb5890a55fc080ab03c2',
        unchanged:
          'the key now holds the modules that write the interface of a Schema, which stands in the text by itself and not under a digest. It also holds the claims of an operation. Since its last record one hash that two things shared was corrected: a Schema that wears a collection`s annotation on another parser had the collection`s hash, and is refused (67c80bd92). No operation takes a Schema with a suspend, so #949 moved none. The languages of some 300 definitions hashed by the source of 9b0418f96 and by this one show no change but the version of the codec, which the interface of a rule writes beside it.',
      },
      {
        version: '1',
        hash: '69f43c568ad43ec592478ac7be30498aeceb0e58584406463e24517eea09b2c4',
        unchanged: 'An unused import went. No hash is made of it.',
      },
      {
        version: '1',
        hash: '8c4225d4eb1af19bddf966c9e99736d085dc445f9056bc7e8284f2c0f3f04f55',
        unchanged:
          'The changed code in definitionHash takes the same nodes from function terms. Language membership and the digests of its definitions are unchanged.',
      },
    ],
  },
  {
    id: 'hash-schema',
    keys: 'a Schema`s interface hash',
    files: ['schemaInterface.ts', 'collectionOrigin.ts', 'domain/annotation.ts', 'sameData.ts'],
    sites: ['hash.ts#domain:schema'],
    history: [
      { version: '2', hash: '937fcfa7a6e0c533fb506fadee8bdab02b35c53c5f0e971335f7746fcda076b3' },
      {
        version: '2',
        hash: '69d74b86d424e54c3b8a7be2ddd7ea8c32d8f6e3f05a805be34bdbcfdd53258c',
        unchanged:
          "the answers of a check of a history's identity: `Unknown` names what has no hash on either side, and a state Schema with no hash is `Drifted`; no recorded text changes",
      },
      {
        version: '2',
        hash: '05c6100d699b9d6735cf909387c36a071d41b7e62ffb4327ba450afd80dda4a6',
        unchanged:
          'a domain on a `Schema.suspend` that its body does not hold itself is written around the body, and a check over a Schema that encodes and a check on a suspend are refused, so those Schemas alone lose the hash they had: every other Schema keeps its hash, and a record stored under the lost one no longer matches its definition',
      },
      {
        version: '2',
        hash: '3bf77ff98753a6a52e86a60b7798d3d08b1e4f4a74ae4297807697b2c9d92689',
        unchanged:
          'a declaration wearing a collection`s identity that no factory registered is now refused; every other fingerprint is the same',
      },
      {
        version: '2',
        hash: 'b3e996fd8cdeb53a3f1aea2d63726771d8772ba6590b6783fca4c12e9142be68',
        unchanged:
          'the key now holds the modules that say whether a collection is one, which domain a Schema names and whether two are the same. Since its last record only the last of them changed, in the built-ins it calls.',
      },
      {
        version: '2',
        hash: 'a3ba9e0fc1e71d1f27ccd66cb14118de81616069a8c4bff4564eab412d725231',
        unchanged:
          'An unused import went. The hash of a Schema with an Expr.refine rule moves by itself: the rule stands in the text as an artifact, which says its own version, now 6.',
      },
    ],
  },
  {
    id: 'hash-evidence',
    keys: 'an evidence key',
    files: ['artifactEvidence.ts', 'operationImplementations.ts'],
    sites: ['hash.ts#domain:evidence'],
    history: [
      { version: '2', hash: 'c6b33031d2ea62cacb34da63153d40e06e4fc01624127dd5e0b0f05a9e0f03e9' },
      {
        version: '2',
        hash: '1dabf7a0db19864d179a9f04190768ef75be7da0bec01533126ecd067eb5d477',
        unchanged:
          'the key now holds the table that names each implementation. An evidence key made by the source of 9b0418f96, with an implementation in it, is the same made by this one.',
      },
    ],
  },
  {
    id: 'hash-target',
    keys: 'a target`s identity digest',
    files: ['artifactTarget.ts'],
    sites: ['hash.ts#domain:target'],
    history: [
      { version: '1', hash: 'e3d8e117d7c66e962f4682476c021408265ef1ba105cb01e846dd2752564c422' },
    ],
  },
  {
    id: 'hash-output',
    keys: 'a kept output`s content hash',
    files: ['evidenceStore.ts', 'historyOrder.ts'],
    sites: ['hash.ts#domain:output'],
    history: [
      { version: '1', hash: '901df9aeb67e1bfe0d65d3b091dedc332ec07baf7ea437e3f06a2ae1e9d8ae21' },
      {
        version: '1',
        hash: '5d7377bcea80995dacafce8293cc838fe4bb79bcffaba6a3b844f02f5f01fe41',
        unchanged:
          'resolveKept, recall and keep read and write one form of entry, copied once; the hash of an output is worked out as before',
      },
      {
        version: '1',
        hash: 'a662a0019f16447de097fac34095d59af74af4e61468a3ea2d1a636ee132aa4c',
        unchanged:
          'A value that holds no set and no map has the digest it had. One that does is digested with its members in one order, so equal values have one digest; an output kept before with its members in another order no longer matches its own.',
      },
    ],
  },
]

/** Versions written in `src` that key nothing stored, each with why. */
export const notKeys: Readonly<Record<string, string>> = {
  'historyEscape.ts#metakit-history@':
    'the older formats that could not say an envelope; the format written is in `historyTypes.ts`',
  'historyEscape.ts#metakit-journal@':
    'the older formats that could not say an envelope; the format written is in `journalCodec.ts`',
  'packageVersion.ts#PACKAGE_VERSION':
    'the package`s release version; readers append their own `+name@N` to it',
}
