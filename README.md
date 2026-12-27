# web-aquarium

**[Open the aquarium](https://katayama8000.github.io/web-aquarium/)**

![An orca, sharks, mantas and schools of fish swimming in the tank](docs/aquarium.gif)

A realistic large aquarium in the browser, built with Three.js. An orca, sharks, mantas, barramundi, 7,400 sardines,
fusiliers, trevallies, yellow tangs and bannerfish swim in a tank 34 m wide and 26 m deep.

Rendering runs on the GPU through Three.js. The swimming simulation is written in Rust and compiled to WebAssembly.

## Requirements

| Tool | Needed for |
| --- | --- |
| [Bun](https://bun.sh) 1.3 or later | Everything: installing packages, the dev server, builds and tests |
| A browser with WebGL 2 and WebAssembly SIMD | Viewing. Current Chrome, Edge, Firefox and Safari all work |
| [rustup](https://rustup.rs) | **Only for editing the Rust code** in `wasm/` |

You do not need Rust just to run the app, because the compiled `src/sim.wasm` is committed.

To edit the Rust code, install rustup and add the WebAssembly target once:

```sh
rustup toolchain install stable
rustup target add wasm32-unknown-unknown --toolchain stable
```

Rust from Homebrew alone is not enough, as it does not include this target. Having both installed is fine.
The Rust build script needs a Unix-like shell (macOS, Linux or WSL).

## Getting started

```sh
git clone https://github.com/katayama8000/web-aquarium.git
cd web-aquarium
bun install
bun dev
```

Then open the URL it prints, usually http://localhost:5173.

## Commands

| Command | What it does |
| --- | --- |
| `bun dev` | Starts the dev server. Saving a Rust file rebuilds the WebAssembly and reloads the page |
| `bun run build` | Type-checks and builds to `dist/`. Note that `bun build` is a different command |
| `bun run preview` | Serves the built `dist/` |
| `bun test` | Tests the simulation |
| `bun run build:wasm` | Rebuilds `src/sim.wasm` by hand (needs rustup) |

After changing the Rust code, commit the rebuilt `src/sim.wasm` together with it.

## Deployment

Every push to `main` is tested, built and published to GitHub Pages by `.github/workflows/deploy.yml`.
Pull requests are tested and built only. The workflow uses the committed `src/sim.wasm` and does not compile Rust.

## Controls

The buttons at the bottom switch between four views: the viewing hall (観覧席), under water (水中), and following
a shark (サメを追う) or the orca (シャチを追う).

| Input | Action |
| --- | --- |
| Drag | Look around, or circle the animal |
| WASD / arrow keys | Walk or swim |
| Q / E | Down / up (under water) |
| Wheel | Move closer or further away |

## Code

| File | Contents |
| --- | --- |
| `wasm/src/lib.rs` | Swimming simulation: flocking, avoidance of rocks, sharks and the camera, turning limits, banking |
| `src/sim.ts` | Bindings to the WebAssembly module |
| `src/school.ts` | One species as an instanced mesh, and the shader that bends the bodies |
| `src/fish.ts` | Shapes and patterns of the small fish, generated in code |
| `src/orca.ts` | Shape and markings of the orca, generated in code |
| `src/water.ts` | Caustics, water surface and underwater light |
| `src/pipeline.ts` | Light shafts, water colour, floor reflections and final image |
| `src/reef.ts` | Rocks, sand, corals, bubbles |
| `src/hall.ts` | Viewing hall |
| `src/view.ts` | Camera and controls |
| `src/main.ts` | Puts it together. Change `count` and `speed` here to adjust the fish |

## Assets

All third-party assets are CC0.

- Sharks, mantas, rocks and sand: [Poly Haven](https://polyhaven.com) (bronze_shark_statue, bronze_ray_statue,
  rock_07, rock_09, namaqualand_boulder_02, namaqualand_boulder_05, namaqualand_cliff_02, coast_sand_01).
  The statues were taken off their stands, straightened and given new skin.
- Barramundi: [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/BarramundiFish) (Microsoft)
