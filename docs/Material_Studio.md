# Material Studio

Double-click `run-material-studio.cmd` on Windows or run `npm run material-studio` to start the development server and open the studio in a browser. The built Vite preview server serves the same page at `/material-studio.html`. The studio starts with the *Field Cargo Crate* example from this repository.

## Assign and orient

1. Use **Open model** to read a Surfer3D `.s3d` or legacy `.surfer3d` file, or a self-contained static `.glb`. For transfer from Surfer3D, save the source model with its applied UV layout and open that file in the studio. Imported geometry, object names, linked placements, and UVs are read-only.
2. Pick an object in the list or viewport and choose a preset from the library. Oak uses volumetric rings and fibers. Brushed steel and copper apply a two-dimensional finish to their metal substrate. Edit tint, roughness, seed, and enamel wear on the selected object. Assignments are independent, including those of linked placements in the source model.
3. Use **Move** or **Rotate** to adjust the material origin or axes. **Gizmo space** switches between local and world manipulation. **Scale (m)** sets the size of the procedural pattern. The object itself stays in place. Use **Reset position and rotation** to restore the default projection frame.

For brushed metals, orient the material's local Y axis along the intended strokes. The finish projects this direction onto the tangent plane and blends toward local Z where Y approaches the surface normal. It changes roughness and micro-grooves while preserving the metal tint. The Studio view also uses the surface direction for anisotropic highlights.

## Material library

| Presets | Structure |
| --- | --- |
| Veined marble, honey onyx, banded agate | Warped veins, sediment bands, and concentric mineral bands evaluated through the volume. |
| Natural oak, birch plywood | Oak has annual rings, knot distortion, sapwood, and decay. Plywood alternates veneer grain and glue along local Y. |
| Cast concrete, pink granite | Concrete combines fine sand with seeded stone aggregate. Granite uses warped mineral cells with different crystal colors and roughness. |
| Etched Damascus steel | Twisted metal layers with different etched tones, roughness, and micro-relief. |
| Pumice, expanded polystyrene, open-cell sponge | Irregular pores, fused beads, and larger cells with variable density. |
| Recycled plastic | Colored granules and flowing mixtures in the polymer. |
| Marbled meat, salami, Swiss cheese, bread crumb | Volumetric fat, inclusions, and voids with separate size and density profiles. |
| Crackle-glazed ceramic, chipped vitreous enamel | Surface-local Voronoi cracks, darkening and chips over a matte substrate. **Wear** controls chipping. |

Volume presets sample the same field on modeled cut faces. Pores, inclusions, and glaze chips affect surface shading and baked channels. Geometry cuts are authored on the source model.

## Bake current UVs

Choose **Selected object** to bake one part or **Scene atlas** to bake all parts into the shared unit square. Set resolution and pixel padding, then choose **Bake current UVs**. The studio validates UV0, rejects missing and degenerate UVs, rejects coordinates outside the atlas, and rejects overlapping triangles. For instances or GLB meshes that reuse the same UV space, bake the affected parts separately or separate their charts in the source editor first. Preview works with or without UVs.

The four material maps use the same procedural field as the viewport. Base Color is sRGB. Metallic, Roughness, and the OpenGL-style tangent-space Normal map are linear data. Brushed grooves are stored in Roughness and Normal. The directional specular lobe is part of the live Studio preview. Dilation copies nearby map pixels into empty texels for filtering. Choose a channel and use **Download PNG**. Switch the viewport to **Baked maps** to inspect the latest result on the affected parts.

**Ambient occlusion and curvature** adds two independent linear grayscale maps. AO uses cosine-weighted hemisphere rays against the placed scene geometry, including neighboring parts and linked instances. The AO radius is in meters. Auto uses 15% of the scene diagonal. Large atlases reuse local AO samples within each triangle on a grid of about 512 samples per axis. AO is available in **Baked maps** and is exported separately from Base Color. Curvature is signed. Mid-gray is flat, brighter values are convex, and darker values are concave. The baker joins coincident positions across UV seams, estimates smooth bends, and applies a local falloff at hard creases. Open boundary and ambiguous nonmanifold edges do not introduce a signed crease. Geometry calculations run in a cancellable worker and the most recent geometry bake can be reused when only materials change.

This prototype keeps material settings in the current window session. It reads source files without writing them back. It uses a fixed procedural library and retains one bake result at a time. Geometry-fed material layers, decals, automatic unwrapping, and baked GLB export are reserved for later stages.

The initial verification covered object assignments, move and rotate gizmos, UV-free preview, PNG downloads, cancelling a bake, and selected-object and scene bakes on the demo crate and its GLB export. Automated tests cover UV retention on import, linked atlas conflicts, and pixel padding.
