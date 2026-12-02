# Kestrel 62 design reference

The [concept sheet](kestrel-62.png) was generated specifically for this repository with the built-in ImageGen tool. No third-party assets were supplied. The [model preview](kestrel-62-model.png) renders the construction and linked placements from [the S3D project](../22-kestrel-62.s3d). The six glazing panels, pillar trim, headlight lenses, bulbs, and reflectors are closed construction objects in the project and mesh export. The studio preview uses Mitsuba to render the tessellated project with materials assigned by object name. The [comparison](kestrel-62-comparison.jpg) places it beside the original sheet at the same scale. The [Shaded viewport](kestrel-62-editor.png) shows the same file using the editor's neutral material.

The [front detail sheet](kestrel-62-front.png) compares the nose and fender at the same scale and overlays the painted outlines from the two views. Cyan traces the concept and pink traces the model. Lighting, glass reflections and contact shadows differ between the two images.

The [rear detail sheet](kestrel-62-rear.jpg) shows the original and revised tail from the same Shaded viewport angle, followed by a studio render of the revised mesh. The concept sheet provides side and front three-quarter views. The rear lamp arrangement and license-plate recess were designed for this model. Quad rows connect the rear quarters to the lamp panel and continue around the recessed plate mount.

The coachwork follows landmarks traced from the side elevation. It uses the 2.56 m wheelbase as the scale reference for the 0.77 m tires, longer roof and rear window slope, and short ducktail. The bonnet runs between two raised headlight brows. The canted lamps sit in recessed pockets, and the grille follows the curvature of the lower nose. The front fenders are part of the coachwork, with extra control rows confined to the nose and wheel openings. Each opening has a closed liner. The rear wings are separate objects. The door skins and their perimeter seals export as geometry. The left wheel instances turn through 180 degrees about the vertical axis to keep their dished spokes and fasteners facing outward.

## ImageGen prompt

> Use case: stylized-concept. Create a clean industrial design model sheet for one original stylized small rally coupe named Kestrel 62 (do not render any text or logos). It must be a physically plausible four-wheel two-door car, with Pixar-like generous fender volumes but no face or eyes. Single body paint warm muted amber-orange, dark graphite glass, silver gray eight-spoke wheels, black rubber. Distinctively short rear deck with a subtle ducktail, blunt low front nose, two round inset headlights, a thin horizontal black lower grille, smooth long hood, rounded rising roof transitioning to a slanted rear window, wide black wheel openings that clearly cut into rocker silhouette, tires properly inside the wheel arches. Wheelbase between axles about 2.56 m, body length about 4.08 m, body width 1.83 m, ride height 0.16 m, tire diameter 0.65 m, total height 1.30 m. Use two clean views in one landscape sheet, a large exact orthographic side elevation facing LEFT across the top two-thirds and a smaller front-left three-quarter studio view below. Show the same proportions and same vehicle in both, use a plain light cool-gray background and soft even lighting. Clear silhouette, understated purposeful details, no environment and no characters. This will be used to construct a parametric 3D mesh, so keep silhouettes broad, doors and windows clearly defined and avoid tiny decorative details.

## Rebuild the projects

```sh
node --experimental-strip-types examples/kestrel-62.mjs recipe kestrel.recipe.json
npm run --silent surfer3d -- build kestrel.recipe.json --out kestrel-base.s3d --require-solid all --summary --json
node --experimental-strip-types examples/kestrel-62.mjs place kestrel-base.s3d kestrel.s3d
npm run --silent surfer3d -- check kestrel.s3d --require-solid all --json
npm run --silent surfer3d -- build examples/23-swirl-transition.recipe.json --out swirl.s3d --require-solid all --summary --json
npm run --silent surfer3d -- export swirl.s3d --out swirl.glb --require-solid all
```

Kestrel's 118 surfaced parts pass the closed-shell check. Checking all 20,232 authored and expanded instance patches finds zero intersections outside shared construction boundaries. The Swirl Transition builds one closed 3,840-quad shell.

## CLI and performance notes

- The two projects use ordered loop aliases and explicit cross sections. When adjoining lofts have different cross sections, keeping the same segment count, index correspondence, and cap winding takes the most manual work. A future station-profile operation could emit the ordered vertices and Bézier handles directly from a cross-section table. A loft-chain operation could then join the whole list of stations in one recipe step.
- Kestrel's base build emits 20,206 named references. `--summary` gives a compact result for validation runs. Use the full JSON when a later modeling operation needs the IDs.
- A saved project reuses the mesh built during validation when it opens in the editor or proceeds to a CLI check or export. In a local comparison on the original Kestrel project with 3,068 patches, the median parse-and-install time was 588 ms with a forced second mesh build and 350 ms with reuse. This measures document work in Node over six warmed runs per case. Render time and file I/O are outside the measurement.
