# Surfer3D

Surfer3D is a local browser app for parametric hard-surface modeling. The editor is designed to generate surfaces from a shared framework of vertices, straight edges, and Bézier curves.

## Local development

Use Node.js 22.12 or later, npm, and Chrome or Edge with WebGL2 enabled.

```sh
npm ci
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check the app with strict TypeScript settings. |
| `npm test` | Run the geometry, construction graph, edit history, and workplane tests. |
| `npm run build` or `build-release.cmd` | Build the minified app in `dist/`. |
| `npm run build:debug` or `build-debug.cmd` | Build readable JavaScript and source maps in `dist-debug/`. |
| `run.cmd` or `run.cmd release` | Serve the release build on `127.0.0.1:4183` and open it in the browser. |
| `run.cmd debug` | Serve the debug build on `127.0.0.1:4184` and open it in the browser. |

The Windows scripts install locked dependencies on a fresh checkout. `run.cmd` builds the requested version when its output is missing. Rebuild it to pick up source changes. Press **Ctrl+C** to stop the server.

## Material Studio

Double-click `run-material-studio.cmd` on Windows or run `npm run material-studio` to open the standalone [Material Studio](docs/Material_Studio.md). It reads local Surfer3D projects and GLB assets, applies procedural materials by object, and bakes PNG maps into the imported UV layout.

## Framework editing

The **Standard** workspace opens with synchronized Top, Left, Front, and Perspective views. Click a pane to activate it. Click its name to maximize it or restore the four-pane layout. Right-click a view name in either workspace to switch between Top and Bottom, Left and Right, Front and Back, or Perspective and Ortho. Perspective and Ortho share the same viewing direction and framing at the orbit target. Draw in the axis-aligned panes, middle-drag to pan, and scroll to zoom. Right-drag in Perspective or Ortho to orbit. **Frame origin** or `Home` resets the active camera. `F` frames the selection.

Use the menu in the upper-right corner of any viewport to switch that pane to **Wireframe**, **Shaded**, **Overlay**, or **UV Checker**. Workplane Sketch has its own display mode.

Press `Tab` in a viewport to switch between **Standard** and **Workplane Sketch**. You can also use the **Workspace** menu. Workplane Sketch has a single viewport and an adjustable drawing plane. In **Auto**, the workplane switches as you rotate the camera. Use the **Workplane** menu to lock `XY`, `XZ`, or `YZ`. Each plane keeps its own offset. In **Vertex**, **Line**, and **Bézier**, scroll to move the plane by the configured step and use `Ctrl+Wheel` to zoom. Change depth between clicks to draw between different levels. Vertex snap reuses existing vertices on the active plane. Grid snap rounds new positions to the grid.

With Perspective active in either workspace, move horizontally with `W/A/S/D`. Use `Q` to descend and `E` to ascend along world Y. Click **Fly** for mouse look. If the browser blocks pointer lock, drag in the viewport to look around. Press `Esc` to exit Fly.

In **Select**, drag a rectangle with the left mouse button to replace the selection. Hold `Shift` to add or `Ctrl` (`Cmd` on macOS) to remove. The modifiers also work when clicking. The default box selects vertices when the framework is displayed and surfaces otherwise. Press `1`, `2`, or `3` to target vertices, edges, or surfaces. The box includes enabled entities whose screen projections fit entirely inside it, including those behind other geometry. Press `Esc` to cancel an unfinished box.

In **Objects**, the same rectangle and modifiers select fully enclosed parts and linked placements.

Use **Vertex** to place a point or enter exact coordinates in the Inspector. **Line** takes two viewport clicks. **Connect** joins two existing vertices picked in the viewport or entered by ID in the Inspector. Select a single vertex to edit its coordinates. Use **Move** or `G` to translate the selected vertices from one gizmo at their center. Each completed drag is one **Undo** step. Select a straight edge to set its length while keeping its start fixed. **Undo** and **Redo** operate on the framework and preserve the current workplane.

Use **Bézier** to place two endpoints. Select a blue handle in the viewport or in the Inspector. Drag its axis gizmo or enter exact coordinates to change the curve. The Inspector reports an approximate length. The path keeps its shared endpoint IDs when you edit a handle.

Use **Primitive** to create a circle, ellipse, rectangle, regular polygon, or star. Set the dimensions and rotation in the Inspector. Circles and ellipses take 3–128 Bézier segments, polygons take 3–128 sides, and stars take 3–64 points and an inner radius percentage. Click a center in an axis-aligned pane or in Workplane Sketch to place the preview on the active plane. For exact placement, enter the center coordinates and choose **Create at center**. Each contour is one Undo step. It stays editable as ordinary vertices and edges in the project. Contours with 3–6 edges are preselected for surface creation. Larger contours select their vertices for editing.

To verify the checkpoint, build a box with dimensions `2 × 1 × 0.5 m` from eight vertices and twelve edges. Inspect the frame from Front, Right, and Top. Draw a line between two workplane depths, verify that moving the active plane changes vertex snap eligibility, and undo the line while keeping the current workplane offset.

## Objects

Use **Objects** to select a connected part in the viewport or in the Outline. `Shift` adds to the selection and `Ctrl` removes from it. For example, select a tire and its rim together to move the full wheel. Pick **Move**, **Rotate**, or **Uniform scale** in the Inspector. Use the gizmo or enter a world offset, rotation in degrees, or positive scale factor. Rotation and scale use the center of the selected construction bounds. Each transform is one Undo step.

The Outline shows objects and groups. Nested branches start collapsed and expand when you select a descendant in the viewport. Use **New Group** to create a parent with no geometry. Drag an object or group onto another row to make it a child, or onto **Scene Root** to return it to the top level. Reparenting preserves the geometry's world position. Transforming a parent transforms its descendants together. To remove a group and keep its children, select it and choose **Ungroup**. A surviving object keeps its custom name and hierarchy links when its anchor vertex changes. When a merge combines different names, the editor reports which name it kept.

Double-click a row or press `F2` with one object selected to rename it in place. Press `Enter` to save or `Esc` to cancel. The hierarchy and names are saved in `.s3d`. Parts that share a construction vertex form one object. Switch to **Select** to edit individual vertices, edges, or surfaces.

Select one object and open **Radial array** in the Inspector. Enter an axis, its center, a placement count including the source, and a sweep in degrees. A full circle spaces the placements evenly around the axis. A partial sweep measures the angle from the source to the last placement. **Preview** shows the placements before **Apply array** creates an undoable group of editable copies.

For an open sector, enable **Stitch neighboring boundaries** and pick or enter the edge IDs for its start and end. The two boundaries must be matching open chains or loops with the same segmentation and curve types. The preview marks the first seam's edge pairs and shows any deviation above the tolerance, including mismatched Bézier handles. Applying shares vertices and edges at every neighboring seam, including the last-to-first seam for a full circle. Use **Check solid** to verify the result. Try the [Brake Rotor Sector example](examples/README.md#automotive-studies).

Open **Mirror and instances** on a selected construction object. **Mirror** reflects it across a world-axis plane at the specified offset. Enable **Weld on the plane** to share seam vertices and edges when reflecting an open half. Remove any surface closing that half on the mirror plane before welding. A reflection preserves the geometry of curves and guides and corrects surface winding.

Use **Create linked copy** with a world offset, or enable **Linked instances** in a radial array. Instances share editable geometry and UVs with their source and have their own scene transforms. Select an instance and choose **Edit source** to locate the original. **Make unique** converts the instance into editable construction geometry, and **Delete instance** removes its placement. The S3D project saves the links. Mesh exports include every placement.

## Surfaces

Select one boundary edge and Shift-click the rest in any order. For an exact selection, open **Select by ID** in the Inspector and enter the edge IDs together, such as `e1, e2, e3, e4`. The editor assembles a closed contour of three to six edges through shared vertices. Choose **Create Surface**, set the topology and shape in the Inspector, and click **Apply**.

- **Grid** uses a 2 × 2 Coons patch for four sides. Repeat for all six sides of a box to close the shell.
- **Radial** uses one base quad per corner and displays the center pole's degree.
- **Minimal** searches for a low-quad layout at the shared boundary samples. A straight triangle uses a three-quad fallback to avoid straight quad angles. Try **Radial** when the editor reports poor angles or crossings. For a Minimal layout with no interior samples, increase **Refinement** before adding bulge or editing a transverse direction.

**Flat** requires coplanar curves and guides. **Guided** follows the curves and guides. **Convex** or **Concave** adds a **Bulge** in the current display units. **Flip normal** reverses the direction of the bulge. Bulge moves interior samples within the selected quad layout and keeps shared boundary samples fixed. Refinement controls how closely the quads approximate the shape and its boundary slope. The editor rejects intersections between patches outside shared construction edges or vertices.

Set **Refinement** to 0, 1, or 2 for base, double, or quadruple resolution along each edge. Surfaces linked by a chain of shared edges use the same level, so both sides of a Bézier seam sample the same parameters. A patch joining groups of surfaces inherits the finer level unless you select another one. The change is applied to the whole group with one undo step.

Select a surface or one of its boundary edges to show its direction handles. Select a handle in the viewport or choose its boundary edge and position in the Inspector. Use the gizmo or enter an offset, add a midpoint guide, or reset the edge's guides to Auto. In **Flat**, the guide gizmo moves in the patch plane. Apply **Guided** to the surface to use directions that leave its plane. A shared edge keeps the same shape on both patches while each patch uses its own directions.

Select a shared edge to see its two adjacent patches and both guide sets in **Wireframe** or **Overlay**. The viewport picks framework elements when the framework is displayed. **Guide preview** shows how a patch leaves its boundary. Undo and Redo restore surface settings and guides with the rest of the model history.

For a selected edge or surface, toggle **Show in viewport** in the Inspector. Use **Select by ID** to select a hidden edge or surface, or **Show hidden geometry** to reveal all hidden geometry. Drag the dividers to resize the side panels, or focus a divider and use the left and right arrows. The browser remembers panel sizes and collapsed states locally.

## Projects and export

1. Use **New** to start an empty project. **Save Project** downloads a native `.s3d` file. **Save As** asks for a project name before downloading.
2. Use **Open** to restore a project from `.s3d` or from a legacy version 3 `.surfer3d` file. Opening restores construction IDs, curves, custom guides, surface settings, display units, and shared refinement. It starts a fresh Undo/Redo history.
3. Select **FBX**, **GLB**, **OBJ**, or **PLY**, then use **Export Mesh**. Each format exports the generated surfaces with normals in meters and with Y up. FBX, OBJ, and PLY store quads. GLB stores triangles. Use `.s3d` to continue editing the frame and patch parameters.

The **Unsaved** indicator tracks edits and display-unit changes since the last save. **New** and **Open** ask before discarding edits. **Save As** and dependent surface deletion also use a centered editor dialog. Press `Esc` to cancel. Supported browsers warn before a dirty page closes or reloads. Open checks the full document before replacing the current model.

The [example projects](examples/README.md) include editable curved shells, multipart assemblies, automotive geometry, and CLI recipes.

For a scale and orientation check, close the `2 × 1 × 0.5 m` box with six Grid patches. Save, reload, open, edit a vertex, and undo the edit. Export the mesh and check its three axis lengths. Unity imports FBX directly and can import GLB with [glTFast](https://docs.unity3d.com/Packages/com.unity.cloud.gltfast@6.12/manual/ImportEditor.html). When importing OBJ or PLY, use one meter per unit and Y up wherever the importer offers those settings.

## CLI, solid checks, and UVs

Use the [local CLI](docs/CLI.md) to build editable `.s3d` projects from JSON, inspect IDs and hierarchy, check solids, apply UV layouts, and export meshes. Run `npm run --silent surfer3d -- --help` from the repository. The [hollow cylinder recipe](examples/20-hollow-cylinder.recipe.json) demonstrates a complete solid with a through-bore and optional joined cylindrical UVs.

In the Inspector, **Mesh diagnostics → Check solid** reports issues by object. Select an issue to reveal its edges, vertices, or patches.

Open **UV Editor** in the toolbar and choose **Generate UV** to create a packed atlas beside the 3D workspace. Saved layouts appear automatically when the editor is open. Scroll to zoom, middle-drag to pan, and use **Fit** to frame the atlas. In **Select**, click an island or drag a box with the left mouse button to select every fully enclosed island. `Shift` adds to the selection and `Ctrl` removes from it. Selection highlights the corresponding patches in 3D. Use **3D Checker** to toggle the texture in the active viewport.

Use **Move** (`G`), **Rotate** (`R`), and **Scale** (`S`) to drag the selected islands. Rotation and uniform scaling use the selection center. **FFD** (`F`) uses a 3 × 3 control lattice. Drag several controls, then choose **Apply FFD** or press `Enter` to commit one edit. Use `Esc` or **Cancel** to discard the preview. `Q` returns to **Select**. Each editing tool operates on complete islands, including when you select a single patch of a joined island.

Use **Pack** to rearrange the generated islands. In **UV layout → Packing**, choose **Polygon shapes** to fit islands into concave spaces and open holes, or **Bounding boxes** for fast rectangular packing. Set the atlas size, minimum padding in pixels, and whether to allow 90° rotations. Both methods keep one uniform scale for the atlas. Polygon packing tests occupied UV faces on a conservative grid and keeps the rectangular result when the shape search finds a lower scale. The atlas displays the combined coverage of the island bounds. Packing is undoable and saves its settings in `.s3d`.

UV edits are undoable and save with the project. **Pack** preserves manually deformed island shapes. **Generate UV** rebuilds the atlas from the surface geometry. Changes to construction topology may invalidate an island's manual coordinates. **Check UV** reports overlaps and coordinates outside the atlas after editing.

The default **Relaxed · Sharp seams** mode joins smoothly connected patches and cuts where the generated mesh normals differ by more than the **Sharp seam angle**, which starts at 45°. It relaxes the islands to reduce angular distortion. Mark a construction edge with **Cut at selected edge** to force a seam. **One per patch** and **Join by projection** remain available for manual workflows. **Check UV** previews the current settings and flags overlapping, degenerate, and out-of-bounds UVs. **Generate UV** saves those settings in `.s3d` and includes UVs in FBX, GLB, and OBJ exports. FBX uses separate UV indices so the mesh can share vertices across UV seams.

## MVP limitations

- Surface creation accepts one simple loop of 3–6 edges. Grid needs four sides. Minimal depends on the quality of the shared samples.
- Transverse guides provide local shape control. Smooth tangent or curvature continuity across a seam requires manual adjustment.
- Open shells can be exported. The Inspector reports open surface edges. Mesh export includes generated faces and normals. GLB adds one neutral material.
- **Open** supports S3D version 1 and legacy `.surfer3d` version 3. Mesh import is outside the MVP.
