# Material Studio

Double-click `run-material-studio.cmd` on Windows or run `npm run material-studio` to start the development server and open the studio in a browser. The built Vite preview server serves the same page at `/material-studio.html`. The studio starts with the *Field Cargo Crate* example from this repository.

## Assign and orient

Drag with the middle mouse button to pan, drag with the right button to orbit, and scroll to zoom. Use the left button to select objects and move or rotate the material gizmo.

1. Use **Open model** to read a Surfer3D `.s3d` or legacy `.surfer3d` file, a self-contained static `.glb`, or an editable Material Studio `.pms.json` project. For transfer from Surfer3D, save the source model with its applied UV layout and open that file in the studio. Imported geometry, object names, linked placements, and UVs are read-only. Surfer3D models use the editor's Studio shading normals across shallow joins and keep sharp creases. GLB models retain their supplied normals.
2. Pick an object in the list or viewport and choose a preset from the library. Use the category selector and search to find materials by name or preset ID. Edit tint, roughness, seed, and wear where available. Assignments are independent, including those of linked placements in the source model.
3. Use **Move** or **Rotate** to adjust the material origin or axes. **Gizmo space** switches between local and world manipulation. **Scale (m)** sets the size of a substance or surface finish. Layout presets have a **Pattern scale** multiplier and independent element width, height, and joint inputs in object-local meters. Use **Reset position and rotation** to restore the default projection frame.

For brushed metals, orient the material's local Y axis along the intended strokes. The finish projects this direction onto the tangent plane and blends toward local Z where Y approaches the surface normal. It changes roughness and micro-grooves while preserving the metal tint. The Studio view also uses the surface direction for anisotropic highlights.

## Polygon groups and saved projects

Choose **Polygons** in the viewport toolbar. Click a triangle to select it, use `Shift` to add, `Ctrl` to toggle, or `Alt` to subtract. **Similar normals** grows from the selection along connected triangles within 20 degrees of each seed. **Connected** follows all shared edges, including across imported UV seams. **Whole object** selects all triangles in one source mesh. Name the selection and choose **Create polygon group**. Each triangle can belong to one group. Select a subset of a group to split it. Add whole groups from the same source object with `Shift` in the object list to merge them using the named group's material.

Groups inherit the source assignment and can then use their own preset, seed, scale and projection. Use the gizmo or the object-space angle inputs to orient each group separately. **Align local Y** offers the area-weighted principal axis, a world axis, a picked face normal, or a picked edge direction. **Randomize origin and seed** gives duplicate parts independent patterns. The inspector can rename, hide, isolate, or delete the selected group. Deleting returns its faces to the source object's assignment. Hide and isolate are viewport controls. **Undo** and **Redo** cover material settings and group edits.

**Save project** downloads a portable `.pms.json` with the original source bytes, polygon groups, material parameters, mosaic reference images, and the current atlas and bake settings. Open it with **Open model**. Baked textures remain derived outputs and use their own downloads. Grouping preserves source face order, UVs, and normals.

## Material library

| Presets | Structure |
| --- | --- |
| White veined marble, honey onyx, banded agate | Warped veins, sediment bands, and concentric mineral bands evaluated through the volume. |
| Natural and varnished oak, knotty pine, painted wood, birch plywood | Growth rings and knots continue through cuts. Varnish adds a clearcoat. Peeling paint exposes the underlying grain. Plywood alternates veneers and glue along local Y. |
| Tree bark (WOD13) | Elongated bark plates, deep furrows, chipped edges, and dry fibers share a 3D field across faces. Use the material gizmo to align local Y with the trunk. |
| Pixel-art wood (STY01) | The grain and annual rings sample at fixed 3D cell centers and use a seven-tone palette by default. **Pixel density** controls the cell size. |
| Cracked magic crystal (STY06) | Tapered, branching 3D cleavage planes give off cyan light inside a polished blue crystal. The UV bake records their intersections with the surface in **Emission** and **Transmission**. **Studio · live** adds a shallow refracted sample to suggest fractures below the surface. |
| Clean steel, brushed aluminum, powder coat, rusted painted steel, multilayer paint | Metal finishes include directional abrasion and layered masks for exposed metal, oxide, primer, and paint. Powder coat is a dielectric surface with fine orange-peel relief. |
| Cast concrete, granite, terrazzo, lime plaster, asphalt | Aggregate, mineral cells, troweling, and local cracking or moisture. Snowy mossy rock and wet asphalt use the projection's positive Y axis to identify upward-facing surfaces. |
| Brick and concrete blocks, flagstone | Running, Stack, English, and Flemish masonry bonds use separate brick and mortar materials with stable element seeds. Flagstone uses irregular cells. |
| Glazed subway, hex and penny tiles, checkerboard, mosaic, terracotta, marble slabs | Seeded palettes, bevels, roughness variation, and recessed grout. Marble slabs each have their own vein orientation. The stone mosaic uses a procedural gradient. |
| Decorated ceramic tile (CER07) | A flat 2D ornament under glaze on the positive side of the layout plane. Exposed sides show plain ceramic. Grout is matte and flat between tiles, and only the shallow beveled rims contribute relief. |
| Straight, herringbone and basket-weave parquet, clay roofing | Grain follows each plank's axis. Perpendicular planks snap to 2–16 multiples of the short pitch. The roof relief represents overlapping tiles on a surface. |
| Plain-weave fabric, denim, carbon fiber, leather, paper | Alternating warp and weft, twill patterns, cellular grain, or elongated fibers. The weave filters out when the preview or bake cannot resolve individual threads. |
| Matte ABS, studded rubber, anodized aluminum, sci-fi access panel | Molded or coated surfaces with material-specific patterns. Panel indicators use surface pigment. |
| Etched Damascus steel | Twisted metal layers with different etched tones, roughness, and micro-relief. |
| Pumice, expanded polystyrene, open-cell sponge | Irregular pores, fused beads, and larger cells with variable density. |
| Recycled plastic | Colored granules and flowing mixtures in the polymer. |
| Marbled meat, salami, Swiss cheese, bread crumb | Volumetric fat, inclusions, and voids with separate size and density profiles. Swiss cheese uses rounded 3D bubbles with smoothly merged cavities and consistent rims. |
| Crackle-glazed ceramic, chipped vitreous enamel | A continuous 3D Voronoi field guides surface cracks and chips over a matte substrate. Fine cracks are filtered for the preview or bake resolution. **Wear** controls chipping. |
| Fish skin (FOD17), fish scales (ORG05) | Staggered, overlapping surface scales wrap around local X. Point the projection gizmo from head to tail along that axis and center it in the body. Flat sheets use planar mapping. The UV bake records the same pattern and relief in **Base color**, **Normal**, and optional **Height**. |
| Alien chitin (STY08) | Raised, rounded plates and darker recessed joints share a continuous 3D cellular field. The plates use violet-to-teal tones and a glossy coat in Studio. The same plate profile drives the baked **Normal** and **Height** maps. |
| Molten magma (STY15), cooled and glowing lava (TER31–32) | The crust and recessed fissures use continuous 3D fields across faces. The molten channels use the same fissure mask for color, relief, and baked **Emission**. |
| Hologram (STY12), Energy shield (STY13) | Scan planes move along local Y across all faces. The shield's cellular grid uses one continuous 3D field. Both sample the same pattern for opacity and emission. |

Volume presets sample the same field on modeled cut faces. Pores, inclusions, and glaze chips affect surface shading and baked channels. Geometry cuts are authored on the source model.

Volumetric crack networks and fine material texture are sampled in 3D. Surface motifs such as fabric weaves and panel graphics share one projection based on the broadest plane of the part. Use the projection gizmo to reorient them. The projected spacing compresses on faces that approach edge-on to that plane.

The library includes 382 named material recipes and the 14 brick bonds from the procedural material catalog, alongside the studio presets. Search by catalog code, such as **GLS03**, **PAT10**, or **B09**. The **Detail strength** and **Detail frequency** inputs control the secondary pattern or coating while the projection gizmo controls its material-space frame. Change **Seed** to regenerate the repeatable variation.

**Element layout → Plane** fixes one material-space frame for the entire object. **Auto** uses the two broadest object-local dimensions. Choose **XY**, **XZ**, or **ZY** to set the plane explicitly, then use the projection gizmo to orient or move it. Facets and UV islands share the same pattern coordinates. In layered masonry, **Depth (m)** sets the thickness of each layer. A depth of zero extends a layered layout through the object without an additional layer joint. Construction relief is represented by normals. Use modeled geometry for visible brick, board, and roof silhouettes.

**Dry-stack masonry · Raised stone** uses warped 3D Voronoi cells. **Width**, **Height**, and **Depth** set the typical size of a stone along the three material axes. Each cut through the volume shows a cross-section of the same stones, with mortar filling the spaces between them. **Relief (m)** controls how far the stones rise on the rendered surface. **Studio · live** adds parallax occlusion on every face. The UV bake uses the same height field for **Normal** and optional **Height** maps. **Element ID** records the individual stones across cuts. The silhouette comes from the source mesh. Keep the scaled relief within the height-map range when exporting height.

Glass, ice, clear resins and selected liquids use a transmission shader in **Studio · live**. Water, rain, holograms and shields animate in live view. Bake them at the fixed initial phase for a static game texture. The preview approximates thin films, SSS materials, deep relief and vegetation using surface fields. Animated behavior, refraction indices, thickness, anisotropy, and the shape of the object are renderer or geometry settings.

**Glass mosaic (PAT09)** and **Stone mosaic (PAT10)** can use a local PNG, JPEG, or WebP as a target image. Each tile samples its own region of the reference and retains a single quantized palette color. The reference covers one material-space unit along each axis at the default pattern scale. Use the gizmo and pattern scale to position it.

## Layered painted steel

The demo crate shell uses **Layered painted steel**. The steel substrate has separate paint, rust, polish, and dirt controls. **Wear** removes paint from sharp exterior edges and local chips. Corrosion covers exposed steel. Polish reduces corrosion and roughness at exterior edges, and dirt accumulates in concave joints. These layers update Base Color, Metallic, Roughness, and height-derived Normal in the preview and the bake.

Open **Steel layers and edge masks** to change edge width in meters, minimum angle, breakup, and noise frequency. **Layer masks** in the viewport menu offers separate grayscale views for convex edges, concave edges, wear, and each layer. Moving the projection changes the procedural breakup while edge falloff follows the source geometry. Geometry analysis runs in a worker and is reused when editing materials or regrouping polygons.

Edge masks use incident triangles and directly adjacent coplanar triangles. This preserves the rim across a triangulated quad and limits the effect to connected geometry. The inspector reports open and ambiguous edges. Open boundaries can be enabled explicitly; ambiguous edges are excluded. The edge-mask worker accepts up to 300,000 triangles per source object.

## Decals

Open **Decals** in the assignment inspector. Import a PNG, JPEG, or WebP, drop one on the viewport, or choose **Stamp scratch**, then click the target surface. The projector is tied to the clicked triangle and barycentric location. Up to four decals per assignment can contribute color, height-derived normal relief, roughness, or metallic. Select **Layer masks → Decals** to inspect placement.

Adjust width, roll, opacity, depth, and the maximum face angle in the inspector. **Projector gizmo** reuses Move and Rotate for local offsets and spin about the surface normal. **Move anchor** places the decal on another triangle in its current region. The shader limits projection to connected, front-facing triangles within the projector's depth. Decals retain their anchors when UVs change. The project embeds local images and keeps decal edits in Undo/Redo.

## Generate UVs and bake

**Whole model** is the default bake target and includes all objects and polygon groups in one atlas. **Selected object** includes every region of the selected source object, including its polygon groups. **Selected region** bakes only the active material region. Set resolution and pixel padding, then choose **Bake textures**. The studio validates UV0 and generates a shared atlas if the target has missing, overlapping, degenerate, or out-of-bounds source UVs. Preview works with or without UVs.

**Auto UV** generates a shared scene atlas with the current resolution and padding. A cancellable worker separates charts at sharp or ambiguous edges, conformally relaxes them, and packs them with a common scale and allowance for dilation on both sides. A chart that cannot be flattened safely is split into triangles. **Restore source UVs** switches back to the original layout. Both keep polygon groups and material coordinates. An editable project regenerates its saved atlas from the embedded source when reopened.

**Resolution** controls the entire output atlas, from 256 to 4096 pixels per axis. A small island still gets only its share of the atlas. The result shows occupied atlas area, estimated texels per meter, and the share of the surface with strong directional UV stretch. Larger or better-proportioned islands in Surfer3D reserve more detail for the affected surface. Use **Zoom → 100%** to inspect the baked pixels at their native size.

**Material sampling → 4 samples** takes a 2 × 2 grid per output texel. It resolves subpixel detail, uses covered samples along island boundaries, averages Base Color in linear light, and renormalizes the normal vectors. **1 sample** is a faster setting. The output resolution determines how much detail the map can store in either mode.

The **Baked maps** tab opens after a successful bake and lists every generated channel beside the large atlas preview. Select a map, choose **Fit**, **50%**, **100%**, or **200%**, and use **Download map PNG** to save it. **View baked model** opens the baked material on the 3D model. The four material maps use the same procedural field as the viewport. Base Color is sRGB. Metallic, Roughness, and the OpenGL-style tangent-space Normal map are linear data. Brushed grooves are stored in Roughness and Normal. The directional specular lobe and clearcoat are part of the live Studio preview. Dilation copies nearby map pixels into empty texels for filtering.

The baker adds **Opacity**, **Transmission**, and **Emission** when a selected recipe uses them. Emission is encoded as sRGB with values above display white clipped. Opacity and transmission are linear. A baked transmission preview uses a common IOR of 1.5. **Height and element IDs** additionally writes height and, for repeated layouts, an RGB element ID map. Height is signed in local meters. Midgray is the reference surface and the endpoints represent −64 mm and +64 mm. Treat element IDs as categorical values and use nearest sampling for them.

**Ambient occlusion and curvature** adds two independent linear grayscale maps. AO uses cosine-weighted hemisphere rays against the placed scene geometry, including neighboring parts and linked instances. The AO radius is in meters. Auto uses 15% of the scene diagonal. **Interpolated** AO reconstructs large atlases from a local grid of about 512 samples per axis with bilinear interpolation inside each triangle. **Full resolution** traces AO at every covered texel and takes longer. Curvature is signed. Mid-gray is flat, brighter values are convex, and darker values are concave. Curvature integrates signed changes in surface normals along nearby edges within each connected shell and evaluates the same field across UV seams and material groups. Planar triangulation diagonals, open boundaries, and ambiguous nonmanifold edges contribute zero. Geometry calculations run in a cancellable worker and the most recent geometry bake can be reused when only materials change.

After baking geometry maps, choose **Ambient occlusion (AO)** or **Curvature** in the viewport menu to inspect that map directly on the model in unlit grayscale. Parts outside the bake target use a muted solid color. You can also open either 3D view from its channel in the **Baked maps** tab.

**Studio · live** and **Base color** evaluate the procedure directly on the model. The viewport percentage sets the screen render resolution independently of the bake. The viewport's **Baked materials** mode samples the exported texels, using mipmaps and anisotropic filtering on oblique surfaces. Changing the material scale changes the size of its pattern in either mode.

**Baked GLB** exports the geometry and UVs in the current bake target with embedded Base Color, tangent-space Normal, and metallic-roughness textures. It includes ambient occlusion, opacity, emission, and transmission when available. **ORM PNG** writes the packed linear map with AO in red, Roughness in green, and Metallic in blue. Red is white when AO is skipped. Curvature, Height, and Element ID are available as separate utility maps. The studio retains one bake result at a time.

**Unity URP PNG** uses red for Metallic, green for AO, and alpha for `1 − Roughness`. Import it with sRGB disabled, then assign it to the Metallic and Occlusion slots of URP Lit or Complex Lit. Choose **OpenGL (+Y)** or **DirectX (−Y)** when downloading a standalone Normal PNG. GLB export uses the glTF convention. [Unity URP channel packing](https://docs.unity3d.com/ja/current/Manual/urp/shaders-in-universalrp-channel-packed-texture.html)

## Embed the material engine

Run `npm run build:material-engine` to build the browser ES module, worker assets, and TypeScript declarations in `dist-material-engine`. A bundler can import `surfer3d/material-engine` with a local package dependency. Supply Three.js and keep the generated `assets` directory beside the module. The engine uses the caller's WebGL renderer and publishes mesh, material, analysis, and bake events on `engine.events`.

```ts
import { createMaterialEngine, exportBakedGlb, loadGlbModel } from 'surfer3d/material-engine';

const bytes = new Uint8Array(await modelFile.arrayBuffer());
const model = await loadGlbModel(bytes.buffer, 'Crate');
const engine = createMaterialEngine(renderer);
engine.loadMesh(model, { format: 'glb', name: model.name, bytes });
engine.assignMaterial(model.parts[0].id, 'layered-steel');
await engine.unwrap({ resolution: 1024, padding: 4 });
const baked = await engine.bake({ size: 1024, padding: 4, samples: 4 });
const glb = await exportBakedGlb(model.name, engine.model!.parts, baked);
const project = engine.saveProject();
```

The initial verification covered object assignments, move and rotate gizmos, UV-free preview, PNG downloads, cancelling a bake, and selected-object and scene bakes on the demo crate and its GLB export. Automated tests cover UV retention on import, linked atlas conflicts, and pixel padding.

Run `npm run dev` and open `/tests/browser/material-continuity.html` for the WebGL catalog and mirrored tangent-space checks. It renders each preset on a beveled box and compares baked channels at identical positions with slightly different normals on either side of each former projection switch. A known height gradient verifies the tangent-space X direction on adjacent standard and mirrored UV charts.
