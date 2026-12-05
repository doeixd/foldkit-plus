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
    hash: 'sha256:bb004d6255386170f3cc018ffb5bea08c9b810e36c44c8cd4e87c2f12cd72301',
  },
  'expr arithmetic': {
    hash: 'sha256:d6b6ddad0f51e9baf464ca53d86c023da8b9da0fd72e00a3eee0d0b22f6b23bc',
  },
  'expr conjunction': {
    hash: 'sha256:04acb8e7e47baa995b7228e517c3e9ae6ec544352021ca81b27e331597bd43ef',
  },
  'expr null and text': {
    hash: 'sha256:5a4ce4f97e86d43c1097b5e8110e02b8ad8bfabb411b80174ce7faa39e9370fa',
  },
  'expr conditional': {
    hash: 'sha256:34fcf54783cf1e651b8f28cf8db7349382bc60874b51d9649ad015eece7947d4',
  },
  'expr match': {
    hash: 'sha256:a30327cc091ba60f05e169c7e6232723d1b597c79aa0b18d5a65bc65154c1564',
  },
  'expr derived call': {
    hash: 'sha256:96be107e8f1bece74f2937d685cc0d9f6d73bfa0d7167c40c9a66c507a1bc374',
  },
  'expr nested derived call': {
    hash: 'sha256:5365675203356cf6e8095d79a389904d5ea12a2b718671062e2c21c518382a7f',
  },
  'operation tax': {
    executable: 'sha256:5190e25219aead8a4c6549711dd5684c1928e8b3d4e8ac899266e1f38ebbfa5a',
    contract: 'sha256:4b2aa1ade724c484675631fe8974a758af22f3aa94693525c29a6c695aeecbe5',
  },
  'operation total': {
    executable: 'sha256:987257f203a13f587059f864722f9c1693f7245668568802d3966a5031819dd8',
    contract: 'sha256:312e060200999b138b309b655410925f83a5a792e25667f62eb6c527be9457a0',
  },
  'operation scale': {
    executable: 'sha256:5190e25219aead8a4c6549711dd5684c1928e8b3d4e8ac899266e1f38ebbfa5a',
    contract: 'sha256:cc242dd579c8312d0ec728e50fd858941f4e442a22f338d01ab5e5d7c120cef4',
  },
  'operation headroom': {
    executable: 'sha256:4469a186256ad9f472210f6f4d255fdd731e97347d612a66a5a3b873e06d8c9f',
    contract: 'sha256:d9bcd5caecdf22e6e9d727dd7a0e6e244d65bd0225431771b0b813965fea35d6',
  },
  'fn clamp': {
    executable: 'sha256:9da9dd044aa06e3095064e775e445a321ccbedbac0a58f32b24e8c6c672a240b',
    contract: 'sha256:5cd4b554e07e05904842b6aa251a1f87e9a9165863b084552586a28cdb84dcb3',
  },
  'fn affine': {
    executable: 'sha256:29e477a8d2b431de6f5cf4cde0bfd340474bfefce8c25ca07d8bac70eda9e79b',
    contract: 'sha256:28918f7dfa7185946e7c9d265821db7da638dffad95c865dee59fe1c93eafd74',
  },
  'fn greeting': {
    executable: 'sha256:836432522efa1dd791a67775e9dba4962542b50e43150056afb7f1b3d86ab210',
    contract: 'sha256:8a959a9017a36c08b33a9b558be386f17e3fb61c1273668b9d5a87ffca868a66',
  },
  'fn via total': {
    executable: 'sha256:996ff8a6307c694d83d546e8f853209c6423faa1fe99d2ca7e8c3a8c48ad0e3b',
    contract: 'sha256:c90a9df90a21a4fb8df71849079a0aafbae60ac47d60de0b3a7311ff6d2041b4',
  },
  'fn scale definition': {
    executable: 'sha256:09f6f0922c3d2454fb8aa38969a593efbd22b0cfff54caa85953edd23f5a55b7',
    contract: 'sha256:93c731cb21b6887f5ffec4692d5d32a236d7b997461eb933e9fda4b233232f64',
  },
  'transition bump': {
    executable: 'sha256:a306a1f943a8b9402507e091b182dfec7536c53549099380f3b3ef66f74b4a51',
    contract: 'sha256:372c7ca54d839a0942bf4221d32cd439e2031d45b1f2bd2a4addd62e45d54b9b',
  },
  'transition bump grows': {
    executable: 'sha256:a306a1f943a8b9402507e091b182dfec7536c53549099380f3b3ef66f74b4a51',
    contract: 'sha256:75af63275f85b7f08b28ac64c7f3d8ec897713baf50147c89d739e171199ba76',
  },
  'transition reset': {
    executable: 'sha256:e78135caf357160025f45a53f74ca663be6a3d087a3a1a0f5ecb842806aff128',
    contract: 'sha256:17ef3864dba1464191f1de043a1c1f0bd210d5682c1720602d3ac04e07a1f2a1',
  },
  'transition taxed': {
    executable: 'sha256:9b1aec7f9f4370b748ffc04371f85d1b9f8a836e1653235d9878e2b9b751fba0',
    contract: 'sha256:10438fdc34c0a1ada676521ff9e2dcf892af594be6e342c244f7b11aff4367f8',
  },
  'transition update': {
    executable: 'sha256:b56804e7983bed4f877f94a3aac2359c649a8e733badab69313bd8133838277f',
    contract: 'sha256:a7b20ba9becc178e1525d7718b0d300e580508eb153f363837d78671575617dc',
  },
  'transition freeze': {
    executable: 'sha256:b11728b62c610982a060a035d5ab5e997e5bd51a490a8e9262c56eb010baf829',
    contract: 'sha256:ff696219d2a549471166ed04a05b21bf5630e9ee29497d47d26649ea7c857a2a',
  },
  'transition deposit': {
    executable: 'sha256:822986109595404b0bce62697ee8cab10ee7bbc44d13a707a7c45e35fd5c9070',
    contract: 'sha256:6ee2eed04f762573ec95ecff17ad452f563b135712a62c13bf5495275db01e18',
  },
  'machine counter': {
    executable: 'sha256:379f7d572e8a4cfa65a4ca4f44bc79b842750055801331d1a91214882079a332',
    contract: 'sha256:bcdb715b058199c1ebcaf31cddffb4ab8d4f9b956ec9fabdf2b234191f83c22b',
  },
  'machine counter started': {
    executable: 'sha256:379f7d572e8a4cfa65a4ca4f44bc79b842750055801331d1a91214882079a332',
    contract: 'sha256:84ab874f33e072dca174b2945d84d7fce7bf37d577ddb2fa791ff5ff184214b5',
  },
  'machine ledger': {
    executable: 'sha256:fd264f435d096d6ee6de5ae6950e2001a38334c8abefbed8a13da20582dea8ad',
    contract: 'sha256:8e2bbd4275939bd7fc24c0ac5f1ff5c12816b0e58ddb737015ffac1098bede99',
  },
  'machine board': {
    executable: 'sha256:1b12242830cef0a9d3d846536a9688cf01b5fc73cc230b510c846baaaafc0fe9',
    contract: 'sha256:f14320a9bd4f067ac35d4b33a38c7903879949793b8ef2836d95d62490b10a90',
  },
}
