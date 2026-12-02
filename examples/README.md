# Example projects

Choose **Open** in Surfer3D and select a `.s3d` file. Click a viewport name to maximize it. In that viewport's display menu, use **Shaded** to see the silhouette, **Overlay** to see the generated quads, or **Wireframe** to inspect the construction edges.

## Starter models

| Project | What to look for |
| --- | --- |
| [Nautilus Vent](01-nautilus-vent.s3d) | A tapering spiral duct with two open ends. Start in Top to see the changing radius, then orbit in Perspective to look down the wider opening. |
| [Manta Glider](02-manta-glider.s3d) | A closed glider shell with swept tips and a narrow tail. Compare the silhouette in Top with the camber in Front. |
| [Trillium Reflector](03-trillium-reflector.s3d) | Three convex petals meet a concave hexagonal center. Select a seam between a petal and the center to see its two sets of direction handles. |
| [Orbital Brace](04-orbital-brace.s3d) | A closed, chamfered ring with an elliptical bore and inclined faces. Orbit below it to see how the bevels wrap around the bore. |
| [Switchback Canopy](05-switchback-canopy.s3d) | An origami roof with alternating diagonal folds. Use Overlay to see how Minimal subdivides the triangular panels. |
| [Ripple Lattice](06-ripple-lattice.s3d) | A fine grid of Bézier patches with waves spreading from an off-center point. Use Left to see the relief and Overlay to trace the connections. |
| [Eclipse Sundial](07-eclipse-sundial.s3d) | A closed angular dial with a raised gnomon built into the surface. Orbit low in Perspective to see the pointed rim and sloping skirt. |
| [Rain Catcher](08-rain-catcher.s3d) | An open basin that twists outward into a scalloped lip. Compare the shape of the base and the lip in Top. |
| [Paper Lantern](09-paper-lantern.s3d) | A closed lantern built from offset hexagonal rings. Use Surface for the folds and Overlay for the triangular Radial patches. |
| [Split Seed Pod](10-split-seed-pod.s3d) | Three separate seed husks with curved ridges and paired convex patches. Try changing the bulge on one half of a husk. |
| [Sphere](19-sphere.s3d) | A closed 2 m sphere approximation built from 96 four-sided patches with shared Bézier seams. Switch between Surface and Overlay to compare the silhouette with the quad layout. |

## Geometry showcase

| Project | What to look for |
| --- | --- |
| [Trefoil Reactor](11-trefoil-reactor.s3d) | A closed Bézier tube that passes over and under itself in a trefoil knot. Start in Top to follow the three crossings, then orbit to see the clearance between strands. |
| [Möbius Monolith](12-mobius-monolith.s3d) | A solid band with a half-twist. Follow one broad face around the loop to see it become the reverse face. Change **Refinement** on any patch to retessellate the entire connected band. |
| [Aurora Canopy](13-aurora-canopy.s3d) | A double-skin roof with three through-openings and continuous rims. Compare Top and Perspective, then orbit underneath to inspect the lower skin. |
| [Crown Turbine](14-crown-turbine.s3d) | Eight swept vanes, a stepped hub, and a closed shroud. The ten shells have assembly clearances. Use **Overlay** and select a vane patch to inspect its pitch and shared edges. |
| [Aster Descent Module](15-aster-descent-module.s3d) | A crew capsule, docking collar, engine bell, and three landing assemblies. Orbit below to see the bell's inner wall and the separate footpads. |

## Game props

[Industrial game props](game-props/README.md) contains an editable cargo crate, a wall vent with six through-slots, and a flanged valve with a continuous bore. Each project includes a packed UV atlas and can be rebuilt from its CLI recipe.

## Automotive studies

| Project | What to look for |
| --- | --- |
| [Kestrel 62](22-kestrel-62.s3d) | A stylized 4.06 m rally coupe with closed coachwork, integral front fenders, separate rear wings, door skins with perimeter seals, canted recessed headlights, and a short raised rear lip above a [quad-built rear panel](references/kestrel-62-rear.jpg). Expand **Glazing** to select the windshield, rear glass, door panes, quarter windows, or pillar trim. The four wheel assemblies use linked tires, hubs, rims, brake rotors, and eight-spoke patterns. Compare the [design reference and model preview](references/README.md). |
| [Cinder GT](16-cinder-gt.s3d) | An original 4.48 m concept body with four cutout wheel arches, recessed side intakes, and four five-spoke wheels. Select the car, a wheel group, or an individual body, tire, or rim node in the Outline. The body shell is open underneath. |
| [Vortex Brake Rotor](17-vortex-brake-rotor.s3d) | A single closed 348 mm rotor with a stepped hat, mounting openings, and slotted friction faces. Zoom in and orbit low in Perspective to see the swept channels between the two friction plates. |
| [Brake Rotor Sector](21-brake-rotor-sector.s3d) | An open sector of a 348 mm rotor. In **Objects → Radial array**, set 12 placements, 360°, Y, and center (0, 0, 0). Enable stitching and enter `e1 e2 e3 e4 e5 e6 e7 e8` as Start and `e9 e10 e11 e12 e13 e14 e15 e16` as End. Preview at `0.001 mm` to see the intentional mismatch, then use `0.01 mm`, apply, and run **Check solid**. |
| [Delta Control Arm](18-delta-control-arm.s3d) | A single closed suspension link with three bored bosses, three curved ribs, and a central opening. Zoom in and use Overlay to trace how the ribs share seams with the boss walls. |

All designs were created for this repository from original construction geometry. The files contain no third-party assets, so no third-party redistribution permission is required.

## CLI recipe

[Hollow Cylinder](20-hollow-cylinder.recipe.json) builds a solid with an open bore, a group, and one UV island per construction patch. Set `caps` to `"top"` on the cylinder operation to reproduce two open boundary loops. See the [CLI guide](../docs/CLI.md) for the build, check, and export commands.

[Swirl Transition](23-swirl-transition.s3d) is a closed duct with offset centerline, a round inlet, a twisted rounded-rectangle outlet, and a continuous through-bore. Its [CLI recipe](23-swirl-transition.recipe.json) builds 3,840 quads and passes the solid check. The [build notes](references/README.md#cli-and-performance-notes) describe the recipe workflow and the project-loading optimization.
