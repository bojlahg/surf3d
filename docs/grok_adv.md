# Surfer3D development advice

Reviewed on 2026-12-02 against `docs/Surfer3D_TZ_v0.5.md`, the editor, the CLI, and the geometry tests. This note is advisory. The technical specification remains the acceptance baseline for the MVP.

## Where the project is

The v0.1 definition of done in specification section 15 is met. The construction graph is the source of truth: vertices, edges, and per-surface parameters have stable IDs, and meshes are regenerated from that data. `src/core` does not import Three.js or the DOM. Each construction edge still accepts at most two surfaces, and each of those surfaces keeps its own direction guides. Undo stores document snapshots. Workplane and camera state stay outside that history.

Work that landed after the MVP is already in daily use:

- Scene objects and groups, with baked transforms (`src/core/objects.ts`, `src/project/document.ts`).
- Planar primitives in the editor, and box, sphere, cylinder, ring, loft, and cap in the recipe language (`src/project/recipe.ts`).
- Solid checks over the stitched quad mesh (`src/core/check-mesh.ts`).
- One project-wide UV setup: per-patch or joined projection, seams, rectangular packing, a 2D atlas, and a checker (`src/core/uv.ts`, `src/core/uv-packing.ts`).
- Nineteen editable `.s3d` examples and one hollow-cylinder recipe.

The product is a local parametric hard-surface modeler that exports meters, Y-up, to Unity. Further work should make that loop faster and more complete. It should keep the construction graph as the thing the user edits.

## Keep these invariants

- A command either commits a fully validated document or leaves the previous document untouched. Geometry commands already do this in `prepare`.
- Derived meshes, adjacency maps, and the object index are caches. They are rebuilt from the document and are not written as authority into `.s3d`.
- Edge occupancy stays in `0..2`. Vertex valence stays unlimited. Non-manifold vertices are diagnosed on the generated mesh, which `inspectSolids` already does.
- Direction guides belong to one surface's use of an edge. A guide cannot exist without that surface.
- Object transforms write new construction coordinates, Bézier offsets, guide offsets, and bulge. They do not leave a transform stack in the file.
- Connected vertices form one object. The object id is `o` plus the lowest vertex id in that component (`constructionObjects`). Groups are the only explicitly allocated scene nodes (`g` ids).
- File format stays `Surfer3D` version 1 while new data is optional and a version-1 reader can ignore it safely. Legacy `.surfer3d` schema 3 still opens and saves as S3D.

## Fix the specification before the next feature

Specification section 2 still excludes UVs, loft, and multi-object scenes. The code and `docs/CLI.md` have shipped all three. An agent that treats section 2 as current will either refuse finished work or treat the exclusion list as permission to add booleans and mesh editing.

Add a short v0.6 addendum, in the same document or beside it, that records what shipped and the limits that still hold:

- Objects are connected components. Sharing a vertex merges them. Groups are explicit. Transforms are baked.
- Recipes may emit the same vertices, edges, and surfaces as the editor. Ring, loft, cap, and solid primitives are construction operations, not mesh operations.
- UV settings are one optional block on the document. GLB and OBJ carry the atlas. FBX and PLY carry geometry and normals.
- Still out of scope: mesh import, direct editing of generated vertices, booleans, fillets, holes inside a patch, a constraint solver, automatic G1/G2, N-sided patches above six edges, materials beyond one neutral material, and any network service.

Section 10's document sketch and section 11's file tree are behind the code. `surfaces.ts` absorbed guides, patches, and tessellation. `workspace.ts` absorbed frame tools and the inspector. Update those sections when the addendum is written so the next change has one map.

## Near-term engineering

### Remap scene metadata when an object anchor moves

Object names and parent links are keyed by the derived object id. After a geometry edit, `prepare` deletes a name or parent link whose id is no longer in the object index. Deleting or merging the lowest vertex of a named part drops the name, and children of that node become roots. The comment in `prepare` describes this. It is the wrong long-term behavior for a hierarchy the user named by hand.

Keep the derived connectivity rule. Inside the same command, if a component survives under a new anchor id, move its name and parent link to that id. If two named components merge, keep one deterministic name and record the other as lost in the status line. Add a document test that deletes the lowest vertex of a named, parented object and expects the name and parent to follow the surviving vertices.

Do this before mirror, duplicate, or shared UV groups. Those features will create and merge anchors often.

### Split `src/ui/workspace.ts` by session

`createWorkspace` owns tool state, selection, drawing, gizmos, status text, and inspector wiring in one closure. The geometry core is already separable. The UI is not. The next interactive command will be hardest to test in this function.

Extract three sessions that call `Command` and do not mutate the graph themselves: selection, construction drawing, and object transforms. Leave `document.ts` as the only writer. Do the split with the current tools and without a new feature, then run the existing node tests. A browser pass over vertex, line, surface, undo, and object move is the acceptance check for the split.

### Typecheck the tests

`tsconfig.json` includes only `src`. Tests are `.mjs` files run with `node --experimental-strip-types`. The core is strict. The tests and `cli/surfer3d.mjs` are outside `tsc`. Move the test imports onto the same strict settings, or add a second tsconfig that typechecks `tests` and `cli` without emitting. A geometry regression that only fails to typecheck in a test is currently invisible until runtime.

### Put UVs in the FBX file

The README points Unity at FBX. `exportFbx` writes positions and normals. The atlas is stored in the project and exported only by GLB and OBJ. A model that was unwrapped in the editor loses that unwrap on the documented engine path.

Extend the existing binary FBX writer with the UV layer already produced by `exportUvAtlas`. Cover it in `tests/mesh-formats.test.mjs` the same way OBJ is covered: a known quad, a finite UV, and a seam that splits the GLB index must remain one welded FBX vertex where positions match. Leave PLY geometry-only until a consumer asks for it.

## Product sequence

Build these in order. Each one should ship as construction data plus tests, with the app still able to open the nineteen examples.

### 1. Editor commands for the solids the CLI can already build

`recipe.ts` can build a bored cylinder, a loft between rings, and a cap. The viewport can draw a contour and a patch of three to six edges. The brake rotor, control arm, and hollow cylinder are therefore easier to regenerate from JSON than to edit from scratch in the UI.

Expose ring, loft, cap, box, sphere, and cylinder as inspector commands. Call the same builders the recipe uses, then commit them through `createDocument` so validation, occupancy, and undo stay on one path. A recipe and the editor command for the same cylinder must produce the same vertex degrees, the same patch count, and a positive volume from `inspectSolids`.

Keep the 3–6 edge patch limit. A cylinder segment is a four-sided patch. A cap fan is a set of patches. Neither operation needs a hole inside one surface: the bore is a second loop of patches, which the cylinder builder already emits.

### 2. One-shot mirror and radial duplicate

Hard-surface models in `examples/` repeat by hand: eight turbine vanes, four wheels, paired seed-pod halves. A live symmetry modifier would fight baked coordinates and the two-surface edge rule.

Ship a one-shot command first. Mirror duplicates vertices across a workplane, welds vertices that land on the plane within `geometryEpsilon`, and copies edges, Bézier offsets, guides, and surfaces. Reject the whole command if a welded edge would reach three surfaces. Radial duplicate does the same around an axis, with a count and a degree step, and welds only the first and last copy when the user asks for a closed ring.

Both commands allocate new entity ids, parent the copies under a new group, and are a single undo step. A later live mirror can store the plane and the source object id, but only after anchor remapping is reliable.

### 3. User-invoked guide match across a seam

The README states the real limitation: tangent continuity across a seam is manual. An automatic G1 solver stays out of scope. A small command fits the current guide model.

Given a shared edge and one of its two surfaces, set that surface's endpoint guides so their transverse direction mirrors the other surface's guides through the edge tangent. Offer the same action at `t=0.5` when a midpoint guide exists. The command writes `surfaceGuide` on the chosen surface only. Boundaries stay on the construction edge. Flat mode still rejects an offset that leaves the patch plane. The existing guide conflict checks in `buildSurface` remain the gate.

### 4. Shared UV islands for repeated parts

Specification section 12 already describes this, and it is the UV feature that matches the examples. Wheels, vanes, and landing feet should be allowed to stack on one chart after a checked correspondence. Independent islands stay the default.

Require an explicit group, one source part, and a verified patch and vertex correspondence before any overlap is accepted. `inspectUv` should treat declared matches as allowed overlaps and should still report overlaps with unrelated islands. Any part can leave the group and return to its own island. Save the groups in the version-1 UV block as optional fields.

Rectangular bound packing can stay. It is deterministic and already reports coverage. Polygon packing raises coverage and can wait until shared islands exist, because repeated parts waste more atlas space than rectangular bounds do.

### 5. Regenerating only the dirty component

`createDocument` caches meshes by graph identity, so undo and redo reuse a snapshot. Every geometry command still calls `generateSurfaceMeshes` for the whole draft. Refinement is `0 | 1 | 2` and is uniform across a connected surface component, so one guide edit on a large shell retessellates every patch in that shell and then checks the rest of the scene.

`surfaceComponent` is the right dirty set. Cache per component from the boundary samples, guides, shape, topology, and refinement. Reuse the other components' meshes. Keep the final intersection test. Profile examples 14 through 18 before raising the refinement cap or moving generation into a worker. The core is already pure, so a worker is a later move of the same functions, after the cache boundary is tested.

## Leave these alone until the sequence above is in use

- Importing FBX, OBJ, or glTF, and editing the generated quads. That creates a second source of truth.
- Booleans, shell, fillet, and holes inside a single patch. They need trimmed boundaries the current cycle model does not have. A bore made of patches, as the cylinder recipe does, covers the solid cases the examples need.
- A general constraint solver. Numeric vertex edits, edge length, and grid snap are the constraint surface that fits this document.
- Quadrangulation for more than six construction edges, and global edge-flow optimization. The research links in specification section 16 stay research until Minimal and Radial are comfortable on the solids from step 1.
- Painting, extra materials, rigging, and animation. One neutral material is enough while UVs are still missing from FBX.
- Accounts, sync, and cloud projects. The app is local and should stay local.
- Replacing the HTML, CSS, and TypeScript UI with a component framework.

## Verification for each step

Geometry and document rules stay on `node --test`: occupancy, undo atomicity, guide ownership, solid volume, UV findings, and file round-trip. Add one test next to the command that implements the step, in the existing style of `tests/document.test.mjs`, `tests/surfaces.test.mjs`, and `tests/automation.test.mjs`.

The UI split, the new solid commands, and FBX UVs need a browser pass. Open an example, run the new command, undo it, save, reopen, and export. A single screenshot of the workspace does not cover that path.

When an example file changes shape, record why in `examples/README.md`. Keep generated `dist/`, `dist-debug/`, and `test-results/` out of git, as `.gitignore` already does.

## Suggested first commit

The smallest useful change that is independent of the UI split is the anchor remap, with a regression test. The smallest user-visible change after that is UV coordinates in the FBX exporter. Both protect work the project already has. New construction commands should follow them.
