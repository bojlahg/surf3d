# Surfer3D CLI

Run the local CLI from the repository after installing the project dependencies with `npm ci`. It uses the project's Node runtime and works on the same `.s3d` files as the editor.

```sh
npm run --silent surfer3d -- build examples/20-hollow-cylinder.recipe.json --out rotor.s3d --require-solid Rotor
npm run --silent surfer3d -- inspect rotor.s3d --json
npm run --silent surfer3d -- check rotor.s3d --require-solid Rotor --uv --json
npm run --silent surfer3d -- uv rotor.s3d --out rotor-joined.s3d --projection cylindrical --axis y
npm run --silent surfer3d -- export rotor-joined.s3d --out rotor.glb --require-solid Rotor
```

`--json` emits one report on stdout. Exit status `0` means success, `1` means a check failed, and `2` means a recipe, project, argument, or I/O error. `build --dry-run` validates without writing a project. A failed build or export leaves the destination untouched. `build` reports the stable IDs assigned to named recipe references. Add `build --summary` to return only the reference count for large recipes. `inspect` lists the saved IDs, object names, hierarchy, and UV settings.

## Recipe version 1

The recipe is a JSON object with `version: 1`, a `name`, and an `operations` array. Optional `units` sets the displayed units (`m`, `cm`, or `mm`). All input distances and positions are in meters. Y is up. An operation's optional `id` makes its result available under a unique name. `vertex`, `edge`, `ring`, and `group` require an ID. Geometry operations refer to earlier aliases. Groups may refer to any alias in the recipe. Unknown fields and references produce an error.

| Operation | Fields and behavior |
| --- | --- |
| `vertex` | `position: [x, y, z]`. |
| `edge` | `from` and `to` reference vertices. Optional `controls: [[x, y, z], [x, y, z]]` sets the two absolute Bézier handle positions. |
| `surface` | `edges` references a loop of three to six edges in any order. Optional `shape` is `flat`, `guided`, `convex`, or `concave`. Optional `topology` is `grid`, `radial`, or `minimal`. `bulge` is a distance and `flip` reverses the chosen winding. |
| `box` | `size: [width, height, depth]` and optional `center`. Creates an outward closed shell. |
| `sphere` | `radius`, optional `center`, and optional `divisions` per cube side (2–10, default 4). Creates a closed Bézier approximation. |
| `cylinder` | `radius`, `height`, optional `innerRadius`, `center`, and `segments` (4–128, default 16). `caps` is `both`, `top`, `bottom`, or `none`. A positive `innerRadius` creates a through-bore. |
| `ring` | `radius`, optional `center`, `axis` (`x`, `y`, or `z`), `rotation` in degrees, `segments` (3–128, default 12), and `curved` (default `true`). Creates edges and saves the ordered vertices under its alias. |
| `loft` | `from` and `to` take ring aliases or arrays of ordered vertex aliases. The two loops need equal lengths and corresponding vertices. `flip` reverses the resulting patch winding. |
| `cap` | `outer` is a ring alias or ordered vertex array. Optional `inner` creates an annular cap with equal loop counts and matching order. Without `inner`, the cap uses a central fan and expects a convex, planar loop. `flip` reverses the resulting winding. If an ID is supplied, it identifies the first patch. |
| `group` | `children` lists part or group aliases. A geometry reference points to the construction object containing it. |

Surface-creating operations accept `refinement: 0`, `1`, or `2`, with default `1`. Patches that share edges use the highest specified level in their connected shell. Optional `uv` accepts `layout` (`relaxed`, `patches`, or `joined`), `projection` (`planar`, `cylindrical`, or `spherical`), `axis` (`x`, `y`, or `z`), `sharpAngle` in degrees, and `seams` as an array of edge aliases. Recipe layout defaults to `patches`, projection to `planar`, and axis to `y`.

## Mirror and linked copies

Use `mirror model.s3d --out mirrored.s3d --object o1 --axis x --plane-offset 0 --weld` to reflect a part across the YZ plane and share construction edges on that plane. For separate mirrored parts, omit `--weld`. Remove a cap on the mirror plane before welding an open half.

Use `instance model.s3d --out linked.s3d --object o1 --offset 1,0,0` to place a linked copy one meter farther along X. Both commands accept a scene ID or unique name. `inspect` lists each instance with its source and transform. Solid checks and mesh exports include the saved placements.

## Solid validation and export

`check` reports by construction object with open loops, inconsistent winding, non-manifold edges or vertices, degenerate faces, and mismatches between authored and generated boundaries. Geometry validation reports self-intersections within each construction object before the solid check runs. Saved assemblies can include overlapping objects. Signed volume is available for closed, consistently oriented shells. Use `--require-solid` with an object ID, unique name, or group. Repeat it for multiple objects. `--require-solid all` targets every surface object. Open, valid shells are otherwise allowed. `build` and `export` also accept the solid requirement.

`export` selects the format by the destination extension and stitches topology from shared construction seams. Separately modeled geometry retains separate vertices. `--patches` exports the original per-patch layout. FBX, OBJ, and PLY preserve quads. GLB exports triangles. FBX and OBJ store UVs with dedicated indices that preserve shared mesh vertices at UV seams. GLB uses a single index and can split it at UV seams even when positions match. PLY exports geometry and normals.

## Spatial mesh checks

```sh
npm run --silent surfer3d -- check model.s3d --internal-surfaces --json
npm run --silent surfer3d -- check model.s3d --require-monolithic all --json
npm run --silent surfer3d -- check examples/game-props/flanged-gate-valve.s3d --require-monolithic "Valve assembly" --json
```

- `--internal-surfaces` reports candidate patches entirely inside a **different closed shell**. It tests the generated triangles against the shell boundary and checks volume containment, including concave shells and through-bores. Patches that touch or cross the shell exterior are excluded. Each finding gives the patch ID, its object ID, and the enclosing shell. Findings are advisory and the command leaves the project file untouched. Review candidates before deleting them because a hidden patch can still belong to an intentional assembly or a closed part.
- `--require-monolithic ID` requires one closed, consistently oriented shell whose faces connect through shared mesh edges. Use an object or group ID or unique name and repeat the flag to check several targets separately. Use `all` to check the entire project as one body. Separate shells fail with exit status `1`, even when they belong to the same group, share a construction wire, or touch at an unwelded interface. The report lists scene IDs, a representative surface ID per shell, and bounds in meters.

Both checks use the tessellated geometry and include linked placements in world coordinates. Instance findings give the instance ID and its source object ID. Surface IDs in instance findings refer to the source project surfaces.

In the editor, open **Inspector → Mesh diagnostics** to run **All checks** or choose **Solid**, **Monolithic**, **Internal surfaces**, or **Project UV** individually. **Selection or scene** checks the selected objects and groups, or the objects owning the selected geometry. With no selection it checks the whole scene. Choose **Whole scene** to ignore the selection. Internal-surface checks search all closed shells for potential hosts. Project UV always checks the entire atlas with the saved layout. Click a finding to select and center its geometry or linked placement. Internal-surface findings switch the active viewport to Wireframe to show the enclosed patch. Running checks leaves the project data intact.

## UV layout and checks

Relaxed mode is the default for the `uv` command on a project without UV settings. It grows islands along smooth connections, cuts sharp and manually selected construction edges, and uses conformal relaxation. It makes additional cuts where a chart wraps or folds and reports individual patches that need fallback coordinates. One-per-patch mode preserves the parameter grid of each four-sided Grid patch and projects other patch layouts onto a plane. Joined mode groups adjacent patches where projected UVs agree. Cylindrical mapping projects end caps onto planes.

Use `uv --layout relaxed --sharp-angle 45` for relaxed islands, `uv --layout patches` for individual islands, or `uv --layout joined --projection cylindrical` for projected islands. In relaxed mode the sharp seam angle accepts 5–120° and defaults to 45°. Pass `--seam e12` repeatedly to add cuts and `--clear-seams` to clear existing cuts. The resulting `.s3d` stores the settings and edge IDs. `check --uv` reports overlaps, degenerate triangles, out-of-bounds UVs, and the maximum ratio of edge stretch within a triangle. The Inspector lets you preview the atlas and click a finding to select the affected geometry.

Use `uv model.s3d --out packed.s3d --resolution 2048 --padding 4 --rotate --packing-method polygons` to fit the current islands into a square atlas. Polygon packing tests the occupied UV faces so islands can fit in holes and concave spaces. `--packing-method bounds` selects rectangular packing and is the CLI default for projects without a saved method. `--no-rotate` keeps the orientation. Both methods preserve relative scale and honor the minimum texel gap from other islands and the atlas border. Polygon packing may leave additional clearance when it rounds to its search grid. Recipe `uv.packing` accepts `resolution`, `padding`, `rotate`, and `method`, with defaults of 1024, 4, `true`, and `bounds`. JSON reports `coverage` as the union of island bounds divided by the atlas area. An impossible pack leaves the destination untouched.

When packing a project with manual UV edits, keep the current layout, projection, and seams to preserve the edited shapes. Changed generation settings rebuild the affected layout from geometry. `inspect` includes saved per-island coordinate overrides, and `check --uv` tests the resulting atlas.
