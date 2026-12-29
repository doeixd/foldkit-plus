// Written by `UPDATE_GOLDEN=1` (c7-golden.test.ts); read `golden.ts` before changing it.
import type { Golden } from './golden.js'

export const goldenHashes: Readonly<Record<string, Golden>> = {
  'schema Int': {
    hash: 'sha256:5dc82304629a3dad76b48cbdee23ec388a0b862615c21fbe560deecbe75ba9ed',
  },
  'schema String': {
    hash: 'sha256:0d02981495b00b6ab1302eaf05232024a1643d53ae5ed4a0dfac7d0e8aa1f3ad',
  },
  'schema Counter': {
    hash: 'sha256:01dc5c8260115b042f4b1c915a5a2fa03d84986314b03156a896af85dbbef97b',
  },
  'schema Account': {
    hash: 'sha256:56a053e5e057076e6ccc60b052290f51fe4ba0911ce94fd093a743e47d939040',
  },
  'schema Message': {
    hash: 'sha256:f9683a69c1068d08c11a7e9993705739c7e60bb722046a26690b34f94125c9db',
  },
  'schema Bounded': {
    hash: 'sha256:2c94a3dfe6650b184bc8b506a00035c5e6d30e84afff9638ca3e3b63a0b2961e',
  },
  'expr literal': {
    hash: 'sha256:1d5109e5330ea9fd581820302874c03acb264ae21aa01306b1cdf23f4f20c087',
  },
  'expr path': {
    hash: 'sha256:f6ec31a94f2c9a68f3233b82e8dacd1dba49c6e3cb1d40cc7d51ed64bac15a6e',
  },
  'expr arithmetic': {
    hash: 'sha256:cf0c3b2b25a9b5a35fc58a955c13bfa251ad88d08a7ee1f0b88ca55a795e69a1',
  },
  'expr conjunction': {
    hash: 'sha256:9c840bb2e1cd1cc9011a016355524e6f0a2b2c3a1890d93a25939b7ccacec55c',
  },
  'expr null and text': {
    hash: 'sha256:db80ed397e0ad32f7909962da36b76c16e3556b61f93c904e3427b553b91ac07',
  },
  'expr conditional': {
    hash: 'sha256:715a368b967d9d8d4e57ebe583ab192da0423c3efbcc22a9f7d412a8b0de171c',
  },
  'expr match': {
    hash: 'sha256:e49a4cb3d903ff1f852617f6c04a7719b51fb436f542749cdec366b88471a7f5',
  },
  'expr derived call': {
    hash: 'sha256:ac694fbb6a883e826aba9a4fc0f96a0b5b04bd3e38e32cc712eac4f0bd40f25a',
  },
  'expr nested derived call': {
    hash: 'sha256:eac891f9af5c22c925d13aca0bce42f1f27726996a79d615ac6f81db49d55e87',
  },
  'operation tax': {
    executable: 'sha256:9760a6d040e0e36cfb3f9aea39e64f337b710432d8eddcd61628a046777677e0',
    contract: 'sha256:a9cf78d99edb0d28419e47ee6d0227b5abb09834af2a6ef58268add5b76ce56f',
  },
  'operation total': {
    executable: 'sha256:94c228db0a96d0bc362c215a01dd9779f127837b70a48bb07841bf95ea8ce311',
    contract: 'sha256:a9e2ad629e44f09e310417d36316d85d7e340676a826535d5ec66d114acf6346',
  },
  'operation scale': {
    executable: 'sha256:9760a6d040e0e36cfb3f9aea39e64f337b710432d8eddcd61628a046777677e0',
    contract: 'sha256:59fd614d978d15247e4f6a1133643b9c33570616763c6d918aebff38c8407d65',
  },
  'operation headroom': {
    executable: 'sha256:0971c9eeac6503c2626e36379f529852dc79123d955f30f64a6891262572f170',
    contract: 'sha256:ad307304d7b18d88659fd3e6c2ea1ceea0be9e2b5b0e66313ec8d9663da99a97',
  },
  'fn clamp': {
    executable: 'sha256:6d124040a3715d0efb4823a15b2a69d21ea8c1f0cf67c8a91c42bc1575323eae',
    contract: 'sha256:ad9ea37195410b25bfeddf705de74044ed987d8f7343f17035a57d207415cb61',
  },
  'fn affine': {
    executable: 'sha256:18301d38ed900a403e264457168d9405e81de832b4d53bb0cfb3fdf575b0bdf4',
    contract: 'sha256:a07a17b973dbc8f804943456200c3bbcb89185378e28f88c7139058e81210797',
  },
  'fn greeting': {
    executable: 'sha256:5ca02b0fcd4f0a2b1355fc59beb0ac87f12b5941ee5fa734051c5e0b529bc7ee',
    contract: 'sha256:1de8756878b7eeb97519ea1d31cb855ed08a881d0832878ac6785fcfcf359ed0',
  },
  'fn via total': {
    executable: 'sha256:39ef6ac97e21c2b93f6a202eb086d4cd318291a4a2e21bc3ea1df8fb60a65709',
    contract: 'sha256:575380ad24e59d09c193257df840b3934d600b77db9abfee4abff4a715ba7e11',
  },
  'fn scale definition': {
    executable: 'sha256:4336cb8d3d7fb82fc958f1b9335f34ed006aff3fe4ce7c658c6d0f6b62473ed5',
    contract: 'sha256:7d698c8356ffe499defe66dfaa34f8ff3c611c7f23aa72f75c2044f5a1160e2f',
  },
  'transition bump': {
    executable: 'sha256:f93010b4eb30c51bcde72abed78ddf0f76ebe1756db958c966559a0f8c00c6ea',
    contract: 'sha256:de13f15a4cfbddc5f274cf811424bb889fe2bd3545846c5bcecb38f164a0783c',
  },
  'transition bump grows': {
    executable: 'sha256:f93010b4eb30c51bcde72abed78ddf0f76ebe1756db958c966559a0f8c00c6ea',
    contract: 'sha256:d15f24471169f2509dd3a4f27785636fc3e3af64c921cb4775989af861564edc',
  },
  'transition reset': {
    executable: 'sha256:f6faa1344c243215587bedb15a23644d7f5b77dd7deadb63d4dbfb6f938f7777',
    contract: 'sha256:191539e92bb738ae6eed6eeca8f2c88ae6efef1dc315c64d2489a3f75634aba1',
  },
  'transition taxed': {
    executable: 'sha256:39fe96c331690c1251f8af7fe8aa8ddf82300982597fc46a8b09f6d40ab128f8',
    contract: 'sha256:69702d067fea9ed949ff45ee983643f76f80b2b1b96ecd65d11958d5989b5246',
  },
  'transition update': {
    executable: 'sha256:9401f0327eefb45d50c83de5a48404c75c9eaa54aab159c3983b93184b3930e7',
    contract: 'sha256:e67ec0790c3ee0e3ed47517bf7db0564a9240137a4ac1df52367c5cdd9cdeaaa',
  },
  'transition freeze': {
    executable: 'sha256:43568343fc21a825a8e94826b7ac02171f2db392f6551170af5794c29ef9f449',
    contract: 'sha256:e404437e2bf10487557e67afc800260ec0def5c86eb02db4c56aa0827b5b4105',
  },
  'transition deposit': {
    executable: 'sha256:e029c54c5bb08e0f9b0bf4011d1275fad94c00d80868d5769abad23717e563cf',
    contract: 'sha256:1028f30bc69cda16cc9b443d84a0710cb13ecd04225911697088c256c3076107',
  },
  'machine counter': {
    executable: 'sha256:5b196ce253f8b2860e69340d8891b2341f1eea7b3e0f6d57bf59cad897361b01',
    contract: 'sha256:8b53a4706fcc37b273132d7050fea460f01c4626859db92c1afe73551bc50c72',
  },
  'machine counter started': {
    executable: 'sha256:5b196ce253f8b2860e69340d8891b2341f1eea7b3e0f6d57bf59cad897361b01',
    contract: 'sha256:801e51eb807b141f15c0bb590aad0026cfed0f0e634daf037904fae4675845f3',
  },
  'machine ledger': {
    executable: 'sha256:728b542d6006655fb8c76ca3a1a979ed0d97ad65a307d1323dcb97f1d0eb3f89',
    contract: 'sha256:039a97f1005aa843dce65ed620a6ca73a848ef49b2ec5f06b37428c0c84cac16',
  },
  'machine board': {
    executable: 'sha256:55035d26b0bae2752c3d51fc7446b78ffbe23a255c0494001803a43338999e54',
    contract: 'sha256:9cd1811459ccf594f4d3155166d91d23656c7506d4058d18abf0944c01c76719',
  },
}
