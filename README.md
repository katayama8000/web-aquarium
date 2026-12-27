# 大水槽

Three.js で作った、リアル寄りの大水槽です。幅 34 m・奥行 26 m の水槽に、サメ、マンタ、バラマンディ、
イワシ 2,400 匹、タカサゴ、アジ、キイロハギ、ハタタテダイが泳いでいます。

```sh
bun install
bun dev          # 開発
bun run build    # dist/ に出力
```

視点は「観覧席」「水中」「サメを追う」の 3 つです。ドラッグで見回し、WASD / 矢印キーで移動します(水中は Q / E で上下)。

## 構成

| ファイル | 内容 |
| --- | --- |
| `wasm/src/lib.rs` | 泳ぎの計算(Rust → WebAssembly)。群れ(Boids)、障害物・サメ・カメラの回避、旋回の限界と体の傾き |
| `src/sim.ts` / `src/school.ts` | WASM との橋渡し / 群れごとの設定と、尾びれを波打たせるシェーダー |
| `src/fish.ts` | 小型魚の形と模様をコードで生成 |
| `src/water.ts` | 集光模様、水面、水中の光 |
| `src/pipeline.ts` | 光の筋と水の色(ボリューム計算)、床の映り込み、仕上げ |
| `src/reef.ts` | 岩、砂、サンゴ、泡 |
| `src/hall.ts` / `src/view.ts` | 観覧室 / 視点操作 |

魚の数や速さは `src/main.ts` の `count` / `speed` で変えられます。

## WASM

ビルド済みの `src/sim.wasm` を同梱しているので、動かすだけなら Rust は不要です。Rust を編集するには
[rustup](https://rustup.rs) が必要です。`bun dev` の実行中は `wasm/src/lib.rs` を保存すると自動で作り直し、ページを再読み込みします。
作り直した `src/sim.wasm` も一緒にコミットしてください。手動で作り直すときは次のとおりです。

```sh
bun run build:wasm
bun test
```

## 素材(すべて CC0)

- サメ・マンタ・岩・砂: [Poly Haven](https://polyhaven.com)(bronze_shark_statue, bronze_ray_statue, rock_07, rock_09,
  namaqualand_boulder_02 / 05, namaqualand_cliff_02, coast_sand_01)。像は台座を外して姿勢を直し、模様は付け直しています。
- バラマンディ: [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/BarramundiFish)(Microsoft)
