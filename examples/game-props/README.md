# Industrial game props

![Studio render of the three Surfer3D game props](preview.jpg)

Open any of the projects in Surfer3D. The Outline groups parts by assembly, and each prop has its base at Y = 0. The preview uses studio materials assigned to the generated mesh. Surfer3D and its GLB exporter display neutral materials.

| Project | Construction | Closed parts | GLB triangles |
| --- | --- | ---: | ---: |
| [Field Cargo Crate](field-cargo-crate.s3d) | Beveled shell, gasketed lid, separate latches, grab rings and stacking runners. | 18 | 4,736 |
| [Modular Wall Vent](modular-wall-vent.s3d) | Rounded mounting frame, bolt heads and a single louver cartridge with six through-slots. | 6 | 3,504 |
| [Flanged Gate Valve](flanged-gate-valve.s3d) | Continuous pipe bore, bolted flanges, stem and a one-piece four-spoke handwheel. | 20 | 12,144 |

Each project uses a 1024 × 1024 UV atlas with four texels of minimum padding. The CLI solid and UV checks pass for all three.

## Rebuild through the CLI

The [recipe generator](recipes.mjs) writes the three version 1 JSON recipes. Choose any project stem in the following commands and run them from the repository root.

```sh
node examples/game-props/recipes.mjs test-results/props
npm run --silent surfer3d -- build test-results/props/field-cargo-crate.recipe.json --out test-results/props/field-cargo-crate-base.s3d --require-solid all --summary
npm run --silent surfer3d -- uv test-results/props/field-cargo-crate-base.s3d --out test-results/props/field-cargo-crate.s3d --layout relaxed --sharp-angle 60 --resolution 1024 --padding 4 --rotate --packing-method polygons
npm run --silent surfer3d -- check test-results/props/field-cargo-crate.s3d --require-solid all --uv
npm run --silent surfer3d -- export test-results/props/field-cargo-crate.s3d --out test-results/props/field-cargo-crate.glb --require-solid all
```

The props are original construction geometry created for this repository. The meshes and preview use no third-party assets.
