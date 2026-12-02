# Surfer3D — Technical Specification, MVP v0.5

**Date:** November 30, 2026  
**Type:** Standalone local web application for parametric hard-surface modeling.  
**Status:** Specification for the first functional version.  
**Change in v0.3:** Surface direction handles belong to the boundaries of specific surfaces and appear only when those surfaces are created. Two surfaces sharing an edge have independent pairs of handles; the spline itself retains separate shape handles.  
**Change in v0.4:** Formal graph invariant: **each construction edge may belong to no more than two surfaces**, regardless of their shapes or topology templates. **There is no imposed limit on the number of edges or surfaces incident to a vertex.** Edge-occupancy validation, `0/2–2/2` indicators, diagnostics for ambiguous vertex topology, and acceptance tests were added.  
**Change in v0.5:** The editor opens in a standard four-view workspace with Top, Left, Front, and Perspective panes. The optional Workplane Sketch workspace supports camera-based selection of an axial `XY/XZ/YZ` plane, wheel-driven depth changes, and snapping to vertices on the active plane. Perspective supports FPS-style fly navigation in both workspaces.\
**Application architecture reference:** [KOLHOZNIKI/ed3d](https://github.com/KOLHOZNIKI/ed3d) (the application inside the repository is called AssetFixer).  
**Important:** Surfer3D is a **separate project in its own repository**. It is not an AssetFixer mode, fork, or module.

---

## 1. Project concept

Surfer3D is an editor in which the user first constructs a model as a **3D framework of vertices and edges/splines**, then creates surfaces **only through an explicit user action**:

1. Draw edges in 3D space, connecting them through shared vertices.
2. Refine coordinates, lengths, dimensions, and spline shapes. **Before any surfaces exist, only construction lines are edited.**
3. Select a closed chain of edges.
4. Choose **Create Surface**.
5. Once the surface exists, gain access to **additional handles along its boundaries**. Use them to control the direction in which the surface leaves its construction edges, and set the surface shape: flat, guided, convex, or concave.
6. Choose a **quad-topology rule** and inspect the result.
7. Edit the original framework if necessary. Existing surfaces update automatically.
8. Save the parametric project as S3D or export the generated mesh as FBX, GLB, OBJ, or PLY.

### Core principle

**The source of truth is the construction framework and patch parameters, not the polygon mesh.**

- Edges exist independently of surfaces.
- Two neighboring patches reference **the same construction edge**.
- An edge can have **0, 1, or 2 adjacent surfaces**, never 3 or more. **A vertex may connect any number of edges and surfaces.** This rule applies to the construction graph, not derived quad-mesh subdivisions.
- The direction in which a surface leaves an edge is controlled by **handles belonging to the boundary usage of that specific patch**. Without the patch, those handles do not exist. They do not change the path of the construction edge.
- Edge subdivisions needed only for quad generation **do not create new construction vertices**.
- Editing a source edge regenerates all affected patches.
- The quad mesh is a derived, regenerable result and cannot be edited directly in the MVP.

### MVP goal

Create a closed hard-surface object from framework edges, assign precise dimensions, create individual surfaces from closed contours, change each surface's shape and topology rule, inspect the quad mesh, and export the geometry.

---

## 2. Strict MVP scope

### Included

- Local browser editor targeting Chrome/Edge on Windows with WebGL2.
- One editable scene object. Multiple disconnected components within its construction framework are permitted.
- Vertices with numeric `X/Y/Z` coordinates.
- Two edge types: **straight line segment** and **cubic Bézier curve**.
- Create/edit vertices, edges, and the two Bézier control handles.
- **Surface Direction Handles:** handles that are created/appear **only when a surface exists**. For each usage of a boundary edge by a patch, one guide at each endpoint and an optional midpoint guide at `t=0.5` to vary the surface slope along that edge.
- The guides of the **at most two** patches sharing an edge are independent. Deleting a patch removes only its guides. Display options for handles and short guide-preview ribbons.
- Construction-edge occupancy (`0/2`, `1/2`, `2/2`) shown in the Inspector. An edge at `2/2` cannot be used by another surface.
- No arbitrary hard-coded limit on construction-vertex degree (number of incident edges) or the number of incident patches.
- A standard four-view workspace with **Top, Left, Front, and Perspective** as the default.
- An optional **Workplane Sketch** workspace for drawing on the active `XY/XZ/YZ` plane with camera-based plane selection and mouse-wheel depth changes.
- In Workplane Sketch, persistent zero references, plane and offset labels such as `XY · Z=+0.50 m`, and highlighting of vertices on the active plane. `Vertex Snap` considers those vertices within a spatial tolerance and takes priority over `Grid Snap`.
- FPS-style fly navigation in Perspective in both workspaces, with mouse look, `W/A/S/D`, and world-Y movement on `Q/E`.
- Measure and numerically edit straight-edge length and vertex coordinates.
- Select a closed contour, validate it, and use `Create Surface`.
- Surfaces with **3–6 construction boundary edges**, without holes inside the contour.
- `Flat`, `Guided`, `Convex`, `Concave`, with a convexity/concavity amount. `Guided` respects surface guides without an additional bulge.
- Three basic quad-topology strategies: `Minimal`, `Radial`, `Grid`; `Grid` applies only to four-sided contours.
- Translucent preview and quad-mesh wire overlay.
- Automatic regeneration after source edits.
- Undo/Redo, New/Open/Save As, and the native `.s3d` project format.
- FBX, GLB, OBJ, and PLY mesh export.
- Debug/Release builds and Windows `.cmd` scripts following the ed3d approach.
- Automated tests of the geometry core.

### Explicitly excluded

- Importing FBX/OBJ/GLTF and editing existing third-party meshes.
- Mesh Edit (directly editing generated vertices) and retopology of imported models.
- UVs, materials, textures (except one neutral utility material), baking, and painting.
- Rigging, animation, skinning, and physics.
- Boolean, Extrude, Revolve, Loft, Shell, Solidify, Bevel, Fillet, holes/interior loops, and a symmetry modifier.
- A full CAD constraint solver or automatic solution of geometric constraint systems.
- Automatic G1/G2 continuity between patches, bevel/pinch profiles, and an advanced tangent solver. **Manual boundary surface-direction controls are included in the MVP**, but they do not guarantee G1/G2 continuity.
- Arbitrary N-sided quadrangulation for N > 6 and global edge-flow optimization.
- Collaboration, servers, accounts, cloud projects, and AI features.

**Design for extensibility, but do not implement the excluded features speculatively.**

---

## 3. Technology and relationship to ed3d

Adopt the useful technical decisions already implemented in `ed3d` in a new repository:

| Area | Approach |
|---|---|
| Language | TypeScript, `strict: true` |
| Build | Vite, npm, lockfile |
| 3D | Three.js + WebGL2 |
| UI | Plain HTML/CSS/TypeScript; no mandatory large UI framework |
| Layout | Dark workspace with a default four-view layout and an optional single-view Workplane Sketch layout. The entity list is on the left and the Inspector is on the right |
| Camera | Right-drag to orbit, middle-drag to pan, and `F` to frame the selection. Perspective offers keyboard movement and Fly mouse look in both workspaces. The wheel zooms in the standard workspace and moves the active plane during Workplane Sketch drawing. `Ctrl+Wheel` zooms while sketching |
| History | Undo/Redo commands with sequential document revisions |
| Files | Local browser file reading/saving |
| Windows builds | `build-debug.cmd`, `build-release.cmd`, `run.cmd [debug\|release]` |

**Do not copy `src/main.ts` from ed3d in its entirety.** It integrates numerous unrelated AssetFixer tools. Surfer3D needs a small, fresh entry point with separate data, geometry, rendering, and UI layers. Do not pull in irrelevant dependencies (FBX, ZIP, UV, image processing, `patch-package` unless actually required).

Base npm commands: `npm run dev`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run build:debug`, `npm run preview`.

---

## 4. User interface

### 4.1 Layout

```text
┌────────────────────────────────────────────────────────────────────────────────────┐
│ Surfer3D   New  Open  Save  Undo  Redo  Export Mesh  [Workspace] [Units]           │
├────────────────────────────────────────────────────────────────────────────────────┤
│ Select   Vertex   Line   Bezier   Move   Connect   Create Surface   Delete         │
├────────────────┬───────────────────────────────────────────────┬───────────────────┤
│ Outline        │ Top                    │ Left                 │ Inspector         │
│ Scene Root     │                        │                      │ Selected Vertex   │
│   Object       │                        │                      │ X  Y  Z           │
│   Group        ├────────────────────────┼──────────────────────┤ Selected Edge     │
│                │ Front                  │ Perspective          │ Length / Handles  │
│                │                        │                      │ Surface Handles   │
│                │                        │                      │ Selected Surface  │
│                │                        │                      │ Shape / Topology  │
├────────────────┴───────────────────────────────────────────────┴───────────────────┤
│ Status / Errors                                                                    │
└────────────────────────────────────────────────────────────────────────────────────┘
```

- Left panel: object and group hierarchy. Start nested branches collapsed and reveal ancestors of selected descendants.
- **Standard workspace:** Show all four synchronized views of the same model. Top looks from `+Y` onto `XZ`, Left looks from `−X` onto `YZ`, and Front looks from `+Z` onto `XY`. These three views are orthographic. Left-click a view name to maximize that pane or restore the four-view layout. Use the fixed view-aligned planes for drawing in the axis-aligned views. The wheel zooms the active view, including while a drawing tool is selected.
- **Workplane Sketch:** Provide an explicit workspace switch that opens a single viewport with the camera selector, workplane controls, and depth status. Use the placement and snapping rules in §5.4. Both workspaces share the model and its edit history.
- Right-click a view name in either workspace to switch between Top and Bottom, Left and Right, Front and Back, or Perspective and Ortho. Keep the orbit target and match the framing at that target. Ortho uses an orthographic projection of the same orbit view as Perspective.
- Show the construction framework clearly in every view, including before any surfaces exist.
- Right panel: properties of the current selection, optional geometry selection by stable ID, edge and surface visibility, and a surface boundary summary.
- Side panels can be resized and collapsed; UI preferences are stored locally.

### 4.2 Framework visualization is a first-priority feature

- Vertices: high-contrast markers with a consistently readable size in screen pixels.
- Edges: clear lines with constant on-screen thickness. Plain `glLineWidth` is unreliable on Windows; use Three.js `Line2` or screen-space ribbons.
- Line appearance: neutral by default, brighter on hover, highly visible when selected, green for a valid closed contour, red for an error.
- Bézier control handles appear **only while editing their edge**, with thin connecting lines and recognizable markers.
- `Surface Direction` handles use **another color and marker shape** and appear **only for existing surfaces** (normally when selecting a patch or shared edge). Each is anchored at a point on the boundary edge; its offset indicates the local direction in which the surface leaves the edge.
- Selecting an edge without patches shows only its own shape handles (for a Bézier edge); **surface guides do not exist and cannot be created in advance**.
- An edge with one patch has one set of transverse guides; with two patches it has **two independent sets**, distinguished by color and Surface ID. Selecting the shared edge displays both sides; selecting a surface displays only that surface's guides.
- The selected Edge Inspector shows `Adjacent surfaces: 0/2`, `1/2`, or `2/2`, linked Surface IDs, and status `Free / Boundary / Shared`. The Vertex Inspector shows actual degree and incident-patch count, without an upper cap.
- A `Guide preview` toggle displays a short translucent ribbon beside an **existing** surface. It visualizes the local tangent direction and is not exported mesh geometry.
- Three visible handles near one endpoint of a Bézier edge (one longitudinal and two transverse) are a special case where that edge already has two surfaces. An interior node of a composite spline may need two longitudinal handles; the data model must not impose an artificial three-handle limit.
- Show grid and world XYZ axes, with a grid toggle. Draw positive axes as solid lines and their negative halves as dashed lines in the same respective colors. In Workplane Sketch, distinguish the active workplane from the zero references.
- In Workplane Sketch, highlight the two zero-coordinate lines on the active plane, for example `X=0` and `Y=0` on XY. Show the world origin `(0,0,0)` and the plane's offset along its normal.
- When drawing in Workplane Sketch, highlight on-plane vertices as snapping targets. Keep off-plane vertices visible and restrict snapping to the highlighted set.
- Show compact dimension labels for selected edges; hide unselected measurements to reduce clutter.
- Provide `X-ray` visibility for occluded edges. When patches exist, edges hidden behind them may be dimmed; in `Wire`, surfaces do not occlude the framework.
- Curve highlighting and picking must work on their discretized on-screen representation.
- Markers and lines remain distinguishable at extreme zoom levels and on high-DPI displays.

### 4.3 Display modes

Each standard viewport and the Workplane Sketch viewport has an independent display mode in its upper-right corner.

1. **Wireframe:** framework, vertices, splines, and measurements without surface fill.
2. **Shaded:** opaque shaded patches with object materials and optional highlighted outlines.
3. **Overlay:** surfaces + generated quad wireframe + construction edges.
4. **UV Checker:** shaded surfaces with the UV test texture.
5. **Studio:** a presentation view with a configurable model tint, three-point lighting, soft shadows, and screen-space ambient occlusion. Smooth seams use blended normals while sharp creases retain their original shading.

Right-click the display-mode selector or focus it and press **Shift+F10** to open that viewport's Studio settings. Set exposure and colors, toggle ambient occlusion and shadows, and choose a cyclorama, a flat floor, or no floor. The cyclorama curves from the XZ floor into a backdrop and turns with the view. The floor can sit at the bottom of the visible model or at world Y = 0. Studio hides the workplane grid and world axes by default. Settings are independent per viewport and live in the workspace session. The studio lights, backdrop, and tint are for presentation in the viewport.

Select one or more objects or groups and open **Material** in the Inspector. Set an RGB base color or load one PNG or JPEG base color texture. The Inspector indicates mixed colors and textures, and each edit updates the selection in one Undo step. Setting a color preserves each object's texture. Loading or removing a texture preserves each object's color. A selected group applies the edit to its descendants. Linked instances share their source material, so editing a selected instance updates its source and all linked copies. The color multiplies the texture, with white as the default texture tint. Materials use the project UV layout and appear in Shaded, Overlay, and Studio. Projects without saved UV settings use the default relaxed UV layout. The UV Checker shows the checker pattern. Texture files are embedded in the `.s3d` project. Each texture can be up to 8 MiB and 4096 × 4096 pixels.

While preparing a surface, its contour is highlighted. The preview must not replace the framework until confirmed. The preview may show the **computed** tangent direction, but editable guides appear only after `Create Surface / Apply`. `Guides` and `Guide preview` are overlays for existing patches available in `Wireframe` and `Overlay`.

### 4.4 Primary shortcuts

| Command | Action |
|---|---|
| `1` / `2` / `3` | Vertex / Edge / Surface selection |
| `G` | Move the selected vertices with one gizmo |
| `Esc` | Exit Fly when active or cancel the current unfinished tool |
| `Enter` | Confirm edit/creation |
| `Delete` | Delete selection, with confirmation for affected patches |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `F` | Frame selection |
| `N` | Show/hide Inspector |
| `Tab` in the active viewport | Switch between Standard and Workplane Sketch |
| `W/A/S/D` in the active Perspective view | Move forward, left, backward, or right relative to the camera heading |
| `Q/E` in the active Perspective view | Move down/up along world Y |

Shortcuts are fixed and documented in the MVP; no shortcut-remapping editor is needed.

### 4.5 Perspective fly navigation

The active Perspective viewport in either workspace accepts flight movement keys immediately. Offer a `Fly` control for mouse look. Release mouse capture on `Esc` or when switching views or workspaces. Outside Fly, the regular orbit, pan, and editing controls are available alongside keyboard movement.

`W/S` move forward and backward along the camera's horizontal heading. `A/D` strafe left and right. `Q` descends along world Y and `E` ascends along world Y, regardless of camera pitch. Use one movement speed in the MVP. Give text and number inputs priority over movement keys. Clear held keys on focus loss so the camera stops moving.

---

## 5. Framework creation and editing

In `Select`, left-drag a screen rectangle to replace the selection. `Shift` adds entities and `Ctrl` (`Cmd` on macOS) removes entities. These modifiers also apply to clicks. Keys `1`, `2`, and `3` filter vertices, edges, and surfaces. With no filter, the rectangle targets vertices when the framework is displayed and surfaces otherwise. It uses projected containment in the starting viewport, including across depth. `Esc` cancels an unfinished rectangle.

### 5.1 Vertices

- `Add Vertex`: click in a Standard orthographic pane, click on the active plane in Workplane Sketch, or enter coordinates.
- Internal coordinates use meters (`number` / double precision in JavaScript logic); display units can be m/cm/mm, with meters as the default.
- Selected vertex: editable `X`, `Y`, `Z` fields and a conventional move gizmo.
- For multiple selected vertices, place one move gizmo at their centroid. Translate every selected vertex by the same world-space offset. Validate the resulting framework and surfaces as one edit and record one Undo step per completed drag.
- Numeric input must support precise positioning regardless of camera orientation.
- Vertices have stable IDs independent of GPU buffer indices.

### 5.2 Edges

- `Line`: two clicks or selection of two existing vertices; reuse their shared Vertex IDs.
- `Bezier`: two endpoints plus two cubic Bézier control handles; handles can be manipulated directly in the scene or numerically.
- When an edge is selected, display type, start/end, and length. A straight edge can be given a new length while its start is fixed; its end moves **along the current direction**. A degenerate direction must be fixed by setting coordinates first.
- For Bézier, display a numerical approximation of arc length; enforcing an exact specified length is outside the MVP.
- Support edge deletion and explicit `Merge` of two vertices, checking that it cannot produce degenerate edges.
- **Visually crossing lines are not automatically connected in the graph.** A connection exists only through a shared vertex. Automatic 3D split-at-intersection is excluded for now.

### 5.3 Surface Direction Handles at boundaries

**Purpose:** a construction edge `E(t)` defines the exact 3D boundary but not a unique surface shape. Each **existing surface** stores its own direction of departure from each boundary edge. This is neither a new-edge drawing tool nor the workplane defined in §5.4.

#### Handle lifecycle

1. As long as only Vertices/Edges/Bézier curves exist, **no transverse Surface Handles exist**. The framework can be drawn and measured without false controls for nonexistent surfaces.
2. When the user creates the first patch `Surface A` referencing edge `E`, guides become available at the beginning and end of `E` (local `t=0` and `t=1`). Initial vectors are **computed from the patch's base shape**, not specified in advance. They may remain automatically computed until manually edited.
3. When a neighboring `Surface B` is created on the same construction edge, `B` obtains **its own independent** transverse handles, initially computed from `B`'s shape. `A`'s handles are neither replaced nor merged.
4. Deleting `Surface B` removes its guides. `A`'s data and the construction edge remain unchanged. The handles are not stored as global Vertex or Edge properties.
5. No more than two patches can reference a construction edge. At a junction with multiple edges, guides belong to the **(Surface, boundary Edge)** pair, not to a shared vertex in isolation.
6. Even when many patches meet at a vertex, each specific edge has no more than two guide sets, one for each adjacent patch.

#### Editing

- **Spline handles** modify the path of `E(t)`, affecting both adjacent patches. A cubic Bézier normally has one longitudinal control point at each endpoint; straight edges have none. Future composite splines must not be restricted by a rule that there is always exactly one longitudinal handle.
- A **patch's transverse handle** controls the direction and magnitude of its cross-boundary derivative without altering `E(t)` or the opposite patch. Each boundary-edge usage has endpoint handles at `t=0` and `t=1`, with an optional intermediate handle at `t=0.5`.
- With no selection, a shared edge may be displayed as a line only. Selecting the edge shows guide pairs for both sides. Selecting a Surface shows only its own guides. Use distinct colors or simple `A`/`B` labels.
- Commands: `Show Surface Handles`, `Edit Surface Direction`, `Add Mid Guide`, `Reset to Auto`. Edit handles using a 3D gizmo or numeric `X/Y/Z` offsets.
- **Reset to Auto** removes the user override and recomputes the initial direction from the current patch shape. It never adds guides to an edge that belongs to no patch.
- Handle offset length controls the magnitude of the transverse slope; direction controls tangent-plane orientation. Show these separately in the Inspector. The guide direction must have a nonzero component perpendicular to the edge tangent.
- In `Flat`, constrain handle changes to the plane. To move a guide out of plane, offer an explicit switch to `Guided`, **never switching without confirmation**.
- Conditions specified by two guides meeting at a patch corner may conflict. Show a warning instead of silently deforming the framework.

#### Geometric interpretation

For a fixed edge `E(t)` and a particular patch `S`, a handle defines `D_S(t)` relative to `E(t)`. Let `T(t)=normalize(E'(t))`. Its transverse component is `D⊥_S(t)=D_S(t)−T(t)·dot(T(t),D_S(t))`. The tangent plane along the boundary is spanned by `T` and `D⊥_S`; its normal is `normalize(cross(T,D⊥_S))`, taking boundary orientation into account. The vectors of `Surface A` and `Surface B` **need not coincide**, allowing a sharp crease without a geometric gap (C0 continuity, not necessarily G1).

**MVP limitation:** This controls local patch behavior near a boundary, not universal G1/G2 continuity. If the resulting mesh is too coarse, guide changes must affect the generated surface through suitable `Refinement`. Never display a seemingly functional handle that leaves exported geometry unchanged.

### 5.4 Workplane Sketch

Workplane Sketch is an optional workspace for drawing vertices, segments, and splines directly in a 3D viewport. Its active plane determines where new points are placed. The Standard workspace uses the orthographic drawing planes and camera controls in §4.1.

#### 5.4.1 Three axial planes

- `XY`: equation `Z=d`; normal is world Z; local grid runs along X and Y.
- `XZ`: `Y=d`; normal is world Y; grid runs along X and Z.
- `YZ`: `X=d`; normal is world X; grid runs along Y and Z.
- `d` is a **signed offset along the plane's world-axis normal, measured in meters**. Initially it is `0` for each plane. Switching planes preserves each plane's own offset during the current session.
- The default plane selection within Workplane Sketch is `Auto`. In Perspective, choose the plane most parallel to the screen by maximizing `abs(dot(viewDirection, planeNormal))`. Looking along Y chooses `XZ`, along Z chooses `XY`, and along X chooses `YZ`. Use the absolute direction score for either side of an axis.
- Avoid flickering near diagonal camera angles using hysteresis: change planes only when a candidate's score exceeds the current plane's score by at least `0.10` (lock this value down in tests). On an initial tie, use a deterministic priority order.
- In the six axis-aligned views, `Auto` follows the current view's plane. Use `Auto | XY | XZ | YZ` to choose between automatic selection and a fixed plane.
- In `Auto`, the plane switches during camera rotation as soon as the hysteresis threshold is crossed. The new plane applies to subsequent drawing input and preserves the existing framework coordinates.

#### 5.4.2 Moving the plane with the mouse wheel

- In `Vertex`, `Line`, and `Bezier` tools, ordinary `Wheel` moves **only the active plane** along its normal in quantized increments of `gridStep`. Model geometry does not move.
- `Wheel up` means one step **toward the viewer**; `Wheel down` means one step **away from the viewer**. Depending on which side of the axial plane the viewer is on, the signed world-axis offset may increase or decrease. Fast scrolling should move by a proportional number of discrete steps. Normalize wheel events for `deltaMode` and touchpads; do not interpret an arbitrary browser wheel event as hundreds of meters.
- In `Select`, `Move`, `Surface`, and other modes, `Wheel` keeps the usual camera zoom. In drawing mode `Ctrl+Wheel` (or `Cmd+Wheel` on macOS) zooms without moving the plane. No special meaning is required for `Shift+Wheel`.
- Keep the plane fixed during drawing and geometry drag gestures. Block wheel-driven offset changes during drawing, geometry drags, and camera drags. The plane can move between the two clicks that create a line or spline, so its endpoints can lie on different planes.
- Display the current plane and offset near the viewport/cursor, e.g. `XY · Z=+0.50 m`, `XZ · Y=0.00 m`, or `YZ · X=-0.20 m`, along with `Step=0.10 m`. Changing the grid step affects only future movement increments; never silently reset the current offset `d`.
- Allow numerical editing of `d` and a `Reset Plane to 0` button in a compact workplane panel. Plane movement changes workspace state, **not model geometry**, and therefore must not pollute model Undo/Redo history.

#### 5.4.3 Showing the origin

- Always show thin world X/Y/Z axes intersecting at the **world origin** `(0,0,0)`. Its marker must be distinguishable from a normal construction vertex.
- Highlight the two **zero-coordinate lines within the active plane**. For example, on `XY`, show `X=0` and `Y=0` intersecting at `(0,0,d)`. Apply the equivalent rule to the other axial planes.
- If `d ≠ 0`, show a short dashed connection from world origin `(0,0,0)` to the shifted plane's local origin `(0,0,d)` (using the appropriate normal axis). Label `Z=0` at world origin and `Z=+0.50 m` at the shifted XY plane. Never confuse the **world origin** with the **current grid's local origin**.
- Represent the zero-offset plane additionally using a muted reference cross or pair of axes, not another full-size grid covering the scene.
- In large scenes, provide `Frame Origin` / `Home` to refocus the camera on `(0,0,0)`. Reference-line thickness and marker sizes must not obscure the framework.

#### 5.4.4 Point placement and snap rules

1. Convert the cursor position to a camera ray and intersect it with the active plane. A degenerate or nearly parallel intersection must not create a point; show a warning instead (it should rarely occur in `Auto`).
2. In drawing mode, highlight **all existing construction vertices** whose distance to the active plane `abs(dot(P,n)-d)` is less than or equal to `planeEpsilon`. Use a world-space tolerance in meters: `max(documentEpsilon, min(gridStep*1e-4, 1e-3 m))`. Recalculate the set immediately when the active plane or offset changes.
3. `Vertex Snap` can target only these highlighted vertices, and only if the marker is sufficiently close to the cursor (nominally `10 px`, accounting for DPI and explicit hit-testing). A vertex that appears close in screen space but lies at another depth **must not participate**.
4. Priority: eligible vertex → active-plane grid point (if `Grid Snap` is enabled) → ray/plane intersection point. When multiple vertices are eligible, choose the closest in screen space and break ties deterministically by ID.
5. When snapping to a vertex, reuse its **existing Vertex ID** when creating an edge. Never create a coordinate duplicate. When snapping to the grid, create a new Vertex only if the active tool actually needs to create one.
6. Every unsnapped point is created **on the active plane**. Scrolling changes the depth for future points but not existing ones. The initial Bézier control points are placed on the current workplane and may later be moved freely in 3D when explicitly edited.
7. Before clicking, preview the pointer position, XYZ, snapping source (`Vertex #id` / `Grid` / `Plane`), and the length of an edge being extended.

`Snap to Vertex` is enabled by default; `Grid Snap` is a toggle. Highlighting an on-plane vertex does not create a topological link until the user actually selects that vertex with a drawing tool. Two edges crossing on screen do not become connected in the graph.

**Excluded from the MVP:** projecting drawn splines onto arbitrary existing 3D surfaces, oblique custom workplanes, surface-constrained sketching, or a full CAD constraint solver. This section refers **only to axial `XY/XZ/YZ` planes** movable along their normals.

### 5.5 Modifying an existing construction

- Moving a shared vertex updates connected edges and every surface that depends on them.
- Editing a Bézier handle affects its edge but must not disconnect adjacent patches.
- Editing a Surface Direction Handle regenerates **only its owning patch**. It does **not change construction-edge coordinates** or the independent guides on the other side. These changes participate in Undo/Redo.
- Deleting a vertex or edge used by surfaces requires explicit confirmation and deletes/marks all affected patches in **one Undo operation**. Never silently leave broken references.

---

### 5.6 Planar primitives

- `Primitive` supports circles, ellipses, rectangles, regular polygons, and stars. Set dimensions and rotation in the current display units and degrees. Set 3–128 segments for a circle or ellipse, 3–128 sides for a polygon, or 3–64 points and an inner radius percentage for a star.
- Preview the contour at the cursor in an axis-aligned Standard view or on the active Workplane Sketch plane. A pointer placement uses the active plane depth and the existing grid and vertex snap settings. An exact XYZ center can place the contour on a parallel plane at that coordinate.
- Create a closed chain of shared construction vertices and ordinary edges as one Undo step. Circles and ellipses use tangent cubic Bézier segments. Angled edges are straight. The resulting geometry uses the existing project format and editing tools.

### 5.7 Objects

- Partition the construction graph into connected components through shared vertex IDs. A component contains its vertices, edges, and surfaces. The lowest vertex ID anchors the object's ID. Optional custom names are stored in the S3D `objectNames` map keyed by object ID.
- Object mode supports single and additive selection from the Outline and viewport. Translate, rotate, or uniformly scale the selection with a gizmo or numeric input. Rotation and scale use the center of the selected vertex bounds. Transform vertices, relative Bézier and surface guide offsets, and bulge consistently.
- In `Objects`, left-drag to select individual parts and linked placements whose displayed geometry fits entirely inside the rectangle, including across depth. `Shift` adds and `Ctrl` (`Cmd` on macOS) removes. Dragging a transform handle still transforms the selection.
- A confirmed transformation validates the resulting graph and checks intersections within each construction object as one undoable edit. Independent objects can touch or overlap when positioned in Object mode. Geometry edits still reject new patch crossings and preserve existing contact between separate objects. Gizmo previews are transient.
- The Outline displays a hierarchy of construction objects and geometry-free groups. Drag a node onto a parent or the scene root. Reject cycles and retain world geometry when changing parents. Selecting a parent includes all descendant geometry in its gizmo and numeric transforms, with overlapping selections applied once. Ungrouping promotes children to the removed group's parent.
- Rename a node in place in the Outline. Scene hierarchy edits support Undo and Redo. Optional S3D fields `objectGroups`, `objectParents`, and `nextIds.group` store group IDs, child-to-parent links, and the next group counter. Read projects without these fields as a flat hierarchy.
- Transfer custom names and hierarchy links in the same undoable edit when a connected object gets a new anchor. On a split, prefer the part containing the old anchor, then the largest surviving part by vertex count. On a merge, prefer the surviving object's custom name, then the custom name with the lowest original anchor. Report distinct discarded names.
- Preview a radial array of one construction object about a world axis and center. A full circle distributes the requested placements including the source evenly. A partial sweep reaches the last placement. Apply as one undoable edit with new construction IDs and a group of copies.
- Optionally stitch explicitly picked open surface boundaries between neighboring radial placements, including the wraparound seam on a full circle. Match an equal number of line or Bézier edges along simple chains or loops and check endpoint and control-point gaps against the user tolerance. Report mismatched pairs in the preview. Preserve shared construction edges, patch winding, independent surface guides, and the two-surface limit. Test the assembled rotor for closed boundaries and positive volume.
- Mirror one construction object across an axis-aligned plane with a numeric offset. Reflect Bézier offsets and surface guides, reverse winding, and optionally share vertices and edges on the plane. Validate the completed mirror as one undoable edit.
- Create linked copies with independent scene transforms and shared construction geometry and UVs. Support linked radial placements, source selection, making a copy unique, and undoable removal. Store instance IDs and source references in S3D, migrate references when an anchor changes, and include placements in mesh exports and solid reports.

## 6. Creating a surface from a closed contour

### 6.1 Selecting a contour

The MVP workflow starts with **explicitly selecting the boundary edges** in Edge mode:

1. Select one edge, then add the other boundary edges with `Shift+click` in any order.
2. Assemble a directed boundary from the selected edges through shared Vertex IDs. Check that they form **one simple closed cycle**. The cycle and its default winding are independent of the selection order.
3. If valid, highlight the cycle and enable `Create Surface`.
4. Clicking it opens a new-patch preview with properties in the Inspector.
5. `Apply` creates the surface; `Cancel` changes nothing.

For speed, `Select Loop` may find and suggest simple cycles from a selected vertex/edge, **but it must not silently select an arbitrary “inside contour.”** In 3D, the notion of inside is ambiguous and there may be several possible cycles.

### 6.2 Pre-creation validation

- The cycle closes through **shared Vertex IDs**, not merely visual proximity.
- Its edges form one continuous chain without duplicated edges or self-intersecting branches.
- The cycle contains 3–6 edges. Reject empty, degenerate, or excessively short edges.
- **Strict invariant:** For every `Edge e`, the number of *distinct* Surfaces that use `e` as a boundary must be `<= 2`. Validate during `Preview`, just before `Apply`, while loading a document, and after any operation affecting relationships. This prevents an **edge-non-manifold** junction but does not, by itself, guarantee vertex-manifoldness.
- Vertices have **no limit** on incident Edges or Surfaces. Do not reject a contour solely because of high vertex valence. Complex vertex stars are allowed. An incomplete or disconnected face fan at a vertex may be reported separately, but must not be confused with edge over-occupancy.
- A single patch may not include the same edge twice (simple-cycle requirement).
- Check for obvious self-intersections and inverted generated faces. When uncertain, **do not treat a demonstrably invalid mesh as valid**.
- Do not create a duplicate surface on the same contour.
- If `Flat` is selected and the contour is nonplanar (including Bézier control points), report the maximum deviation from a best-fit plane and suggest another surface shape. Never silently deform the framework.

Errors must be actionable, for example: `Contour is open: gap between V12 and V18 = 0.004 m`, `7 edges: MVP supports 3–6`, `Flat requires coplanar boundary`, `Edge E9 already has 2 adjacent surfaces (S3, S7); remove one before creating S12`. On validation failure, disable `Apply` and leave the document unchanged.

### 6.3 Preserving connectivity

Each Surface stores an ordered list of `{edgeId, reversed, surfaceGuide?}`. The `surfaceGuide` stores **directions associated only with that patch's use of the edge**, computed automatically when no user override exists. Boundaries are never copied. An Edge has **no surface-direction profile of its own** before any patch exists; different Surfaces sharing the same edge own independent guide profiles.

The `Edge -> Surface` relationship is a **derived index** computed from `Surface.boundary`, not a second mutable field on the Edge. This prevents contradictory sources of truth after Undo/Redo or loading. The two nominal “sides” of an edge are references to two patches, **not a rigid `left/right` geometric classification**: a space curve has no unique plane defining left and right. Neighboring patches on a consistently oriented closed shell should traverse their shared boundary in compatible opposite directions.

---

## 7. Surface shape

Each patch has shape parameters **independent of its topology**.

| Setting | Behavior |
|---|---|
| `Flat` | A planar surface, allowed only when the entire boundary is coplanar. Guides must also lie in that plane; they cannot bend a strictly flat face. |
| `Guided` | Shape follows boundary curves and direction guides, without additional bulge. Without guides, use the default base interpolation. |
| `Convex` | Bulges outward relative to the oriented normal of the selected contour. |
| `Concave` | Bulges inward relative to that normal. |
| `Bulge` | Numeric convex/concave height in project units; `0` gives the base surface. |
| `Flip Normal` | Reverses patch orientation and the meaning of the bulge sign; does not alter the contour. |

- The shape **must interpolate its original boundary exactly**. No bulge setting may move the boundary away from construction edges.
- If a user moves a Surface Handle of an existing flat patch out of its plane, offer `Guided` (not `Flat`) and wait for confirmation; otherwise the patch stays flat.
- For `Convex/Concave`, construct the base interior surface from its boundary curves, then add a smooth scalar normal displacement that vanishes on the boundary.
- For four sides, use a Coons patch with consistent curve/corner ordering. For 3/5/6 sides, use parametric quad sectors around an interior point or a template-based decomposition into four-sided regions.
- Patches must be at least C0-continuous geometrically (exactly matching boundary positions). Guide handles allow tangent planes to be set manually, but **automatic G1/G2 continuity is not guaranteed in the MVP**; that would require coordinated neighboring derivatives and corner conflict handling.
- `Convex/Concave` parameters must work in live preview without destroying source curves.
- If the bulge magnitude creates self-intersections or obvious quad flips, block `Apply` and show diagnostics.

**Distinguish two kinds of handles:** Bézier handles belong to an Edge and modify **the construction edge's path**. `Surface Direction Handles` belong to a particular patch boundary and modify **the local departure direction of that surface**. One edge shared by two patches allows two independent transverse handles at the same boundary sample. Merely averaging shading normals does not implement this requirement.

### 7.1 How guides influence patch generation

1. First compute the exact boundary `E(t)` and the base patch of the selected type. Then apply cross-boundary tangent constraints according to its guides. **Never move boundary positions.**
2. For a four-sided patch, start from a Coons surface and apply a constrained Hermite/Coons correction to transverse derivatives along the guided sides. If the guides on adjacent sides conflict at a corner, report the conflict and disallow an invalid solution rather than silently ignoring one guide.
3. For 3-, 5-, and 6-sided regions using `Radial/Minimal`, map each exterior boundary segment to quad subpatches, then correct interior positions near the boundary to follow transverse directions. Exact polynomial G1 continuity between interior subpatches **is not required**; C0 seams, reasonable shapes, and nondegenerate quads are required.
4. When a particular patch's use of an edge has no saved `surfaceGuide`, compute its direction from **that patch's** base shape. `Reset to Auto` restores this behavior without touching the neighboring patch.
5. Apply `Bulge` **on top of already applied guides**. The continuous displacement and its first derivative must vanish at the boundary edges. Sample the result using the selected topology and refinement, keeping quad connectivity and shared boundary samples fixed as bulge changes. Test the boundary displacement and derivative numerically.
6. `Flat` allows only handles in the same plane as the boundary. Incompatible directions produce a warning with an option to reset the handle or explicitly change mode; do not silently ignore them.
7. A strong offset that introduces intersection, self-intersection, or inverted quads makes the result invalid. Flag the preview and disable `Apply`.
8. **Mesh resolution matters:** if a topology template contains no interior vertices, moving only boundary vertices cannot represent curvature caused by direction guides. Additional `Refinement` with new interior vertices and matching subdivision on shared boundaries is needed. Suggest increasing it. Do not show an impressive guide ribbon while leaving the exported geometry unchanged.

**Do not promise** that one handle at a single point defines one rigid plane along an entire curve. Guides specify local tangent planes and may form a twisted ribbon. A true planar patch requires compatible directions and a coplanar boundary.

---

## 8. Quad topology

### 8.1 Requirement

After selecting a contour, the user chooses a **quad-generation rule** and sees a live preview. Each Surface stores its topology template; it does not change spontaneously as the framework moves, provided the selected solution remains valid.

**Generated surfaces must consist only of quads.** GLB export triangulates them because glTF stores triangle primitives. The internal generator retains logical quad structure. Reconstructing editable quads from an exported GLB is not an MVP goal.

### 8.2 Proposed MVP templates

| Contour | `Minimal` | `Radial` | `Grid` |
|---|---|---|---|
| 3 edges | Partition the even-segment boundary polygon into quads using diagonals | Center + edge midpoints → 3 base quads | Not available |
| 4 edges | Fewest valid quads consistent with boundary subdivisions | Center + edge midpoints → 4 base quads | 2×2 Coons quad grid |
| 5 edges | Fewest valid quads consistent with **shared** boundary subdivisions | Center + edge midpoints → 5 base quads | Not available |
| 6 edges | Fewest valid quads consistent with boundary subdivisions | Center + edge midpoints → 6 base quads | Not available |

`Minimal` is not guaranteed to produce two quads for a pentagon. If each of its five construction edges is split in half to match neighboring patches, its boundary has **10 segments**. Without interior vertices the theoretical lower bound is **4 quads**. Two quads can be achieved with a different, uneven subdivision (six boundary segments after adding one split). Even the theoretically minimal 10-segment arrangement can produce 180° angles at midpoints of straight edges; reject such layouts based on quality. **Never promise the fewest possible faces without considering neighbor constraints and geometry.**

### 8.3 Minimum reliable T-junction prevention

Adopt **one shared subdivision rule for every construction edge** in the MVP:

- Every construction edge used by a surface has base samples at `t = 0, 0.5, 1` (two boundary segments).
- All adjacent surfaces obtain those coordinates **from one shared edge-geometry evaluation**.
- Further subdivisions introduced by `Refinement` are applied symmetrically to **all patches in the connected component**.
- A patch may not independently insert a boundary vertex without coordinating the neighboring patch.
- If `Minimal` cannot fill a contour at the available subdivisions without violating these rules, disable that option with an explanation. `Radial` remains the reliable baseline candidate for valid geometry.

This limits minimal-layout flexibility somewhat, but makes the generated mesh predictable and robust. **Do not implement sophisticated global quad remeshing automatically in the MVP.**

### 8.4 `Minimal` algorithm

Input: a boundary cycle with an **even** number of discrete boundary segments derived from shared construction edges.

- For a simple polygon that projects correctly to a reference plane, attempt a quad partition **without interior vertices** by clipping a valid four-vertex “quad ear” from four consecutive boundary vertices, then recursively processing the remaining even-sided polygon.
- Reject intersecting diagonals, degenerate quads, and inconsistent orientation.
- Bound candidate enumeration to a reasonable limit; rank candidates deterministically by shape quality (maximum aspect ratio, minimum angle, and lack of self-intersections).
- Strongly concave regions, boundaries that self-intersect in projection, or highly nonplanar regions may be rejected in favor of `Radial` instead of producing unusable geometry.
- Treat a quad with three consecutive collinear vertices (an angle close to 180°) as low quality. Do not accept such results simply to display a smaller face count. If the numerical minimum violates quality constraints, choose more quads or disable the template with an explanation.
- `Minimal` may have worse topology than `Grid`; **do not label it “best.”** It only searches for a valid low-face-count layout.

### 8.5 `Radial` algorithm

- Find the midpoint of every source edge **on its curve** (`Bezier(t=0.5)` for splines, not the midpoint of the chord).
- Find a valid interior reference point. For strongly concave boundaries, verify that segments to this point remain within the region. Never assume the arithmetic mean of corner vertices is always a valid “center.”
- Create N quad sectors (N = 3..6). Each sector follows `original corner → midpoint of next edge → center → midpoint of previous edge`, with consistently ordered vertices.
- If no valid center can be placed or the partition intersects itself, show an error instead of silently generating incorrect quads.
- A center pole of degree 3/5/6 is permitted, not automatically an error. Show valence in diagnostics.

### 8.6 Four-sided `Grid` algorithm

- Construct a four-sided Coons patch with two subdivisions on each of the four sides (2×2 base quads).
- Grid intersections at the boundary must use the shared edge t-positions.
- With `Refinement`, increase grid density for the entire connected component.

### 8.7 Refinement

- `Refinement = 0, 1, 2`: base grid, ×2, or ×4 subdivisions per direction where applicable.
- In the MVP, Refinement is **a shared parameter for a connected component**, not independent per-patch density. Otherwise shared boundaries would become inconsistent.
- New positions on source edges must be computed from the **original spline**, not by simple linear interpolation of its chord.
- The generated mesh must have matching positions across seams. Separate GPU vertices for shading normals are allowed along hard edges, but geometric gaps are not.

### 8.8 Result display

Surface Inspector: `Boundary`, `Shape`, `Bulge`, `Topology`, `Refinement` (link to the shared component parameter), `Surface Handle (Auto/Custom)` for the selected boundary, `Quad count`, and `Warnings`.

Viewport: contour hover/selection, surface fill, and quad wireframe. Choosing a topology or changing shape must never mutate the source construction framework or create implicit project objects.

---

## 9. Geometric correctness and numerical rules

- All validation uses world-space geometry, not only screen pixels.
- For on-plane `Vertex Snap`, first filter existing vertices using world-space `planeEpsilon`, **then** perform the screen-space hit-test. An off-plane point must never win because it is closer on screen.
- Automatic plane selection never modifies existing framework geometry. Hysteresis stabilizes switching near borderline camera angles.
- Snapping connects points through an explicit operation with a pixel threshold. The resulting relationship uses a **shared ID**, not coordinate equality (`x == x`).
- Geometry tests use a scale-aware `epsilon`, such as `max(1e-8 m, bboxDiagonal * 1e-7)`. Choose and pin concrete thresholds in tests.
- Never create zero-length edges, zero-area quads, NaN, or Infinity values.
- Neighboring patches sharing an edge use identical sets of boundary sample parameters and coincident positions within tolerance.
- Every construction edge must satisfy `adjacentSurfaces(edge).length` ∈ `{0,1,2}`. A count `>= 3` indicates an invalid document, not an exceptional allowed case.
- High-valence vertices are allowed. A *vertex-manifold* test (one face fan or ring) may warn about invalid junctions, but cannot replace the `<= 2` edge invariant or impose a limit on normal vertex degree.
- `Flat` validation considers **intermediate curve positions**, not just endpoints; its guides must lie in the same plane.
- Validate guide samples for finite coordinates, nonzero transverse components, lack of flips, valid `t` values, and no incompatible corner directions.
- **Shared boundaries remain on exactly the same edge** even when adjacent patches have different guide vectors. A hard construction crease is valid; a gap is not.
- `Create Surface` is transactional: the source document remains unchanged until `Apply`. On failure, no partially created patch may remain.
- Orient normals according to contour winding. For hard-surface modeling, use **hard boundaries by default** (split shading normals even along geometrically shared edges). Smooth continuity across neighboring patches is outside the MVP.
- The final model may have open boundaries and need not be a solid; report that status. For a closed shell, verify there are no open edges in the generated mesh.

---

## 10. Data model

The data structures must be independent of Three.js: the core must not contain `THREE.Mesh`, cameras, or canvases.

```ts
type Id = string;
type Vec3 = [number, number, number]; // unit: meter

type Vertex = {
  id: Id;
  position: Vec3;
};

type GuideSample = {
  t: 0 | 0.5 | 1;
  offset: Vec3; // world-space vector from E(t) to this patch's transverse handle
};

type GuideProfile = { samples: GuideSample[] }; // user-defined samples; absent field means Auto

type Edge = {
  id: Id;
  startVertexId: Id;
  endVertexId: Id;
  curve: 'line' | 'cubicBezier';
  // For cubicBezier only: two control points stored as local
  // offsets from the corresponding edge endpoint.
  controlFromStart?: Vec3;
  controlFromEnd?: Vec3;
};

type DirectedEdge = {
  edgeId: Id;
  reversed: boolean;
  surfaceGuide?: GuideProfile; // belongs to this Surface only; absent means Auto
};

type Surface = {
  id: Id;
  boundary: DirectedEdge[]; // one simple closed cycle of 3–6 edges
  shape: {
    mode: 'flat' | 'guided' | 'convex' | 'concave';
    bulgeMeters: number; // nonnegative magnitude; direction determined by mode
  };
  topology: 'minimal' | 'radial' | 'grid';
  normalFlipped: boolean;
  minimalPartition?: [number, number, number, number][] | null;
};

type Document = {
  format: 'Surfer3D';
  version: 1;
  project: { id: Id; name: string; units: 'm' | 'cm' | 'mm' };
  construction: { vertices: Vertex[]; edges: Edge[] };
  surfaces: Surface[];
  componentRefinement: Record<Id, 0 | 1 | 2>;
  nextIds?: { vertex: number; edge: number; surface: number };
};
```

The implementation will finalize types and connected-component identification, but **the meaning of these fields and the separation of source data from generated geometry must be preserved**.

### Required invariants

1. `Edge.startVertexId` and `Edge.endVertexId` must refer to existing, distinct vertices.
2. Every surface refers to existing edges; its `boundary` is ordered and closed.
3. **Edge-occupancy invariant:** for each `edgeId`, the number of distinct `surfaceId` values using it as a boundary must be within `0..2`. Repeating the same `edgeId` inside one `Surface.boundary` is forbidden.
4. **Vertex valence is unrestricted:** a `Vertex` may be the endpoint of arbitrarily many edges and the meeting point of many surfaces. Do not constrain `degree(Vertex)` to 2, 3, 4, 6, etc.
5. Mathematically, `edge degree <= 2` guarantees valid **edge adjacency only**, not vertex-manifoldness: two shells may still touch at exactly one vertex. Diagnose these cases separately (`Non-manifold vertex`) without imposing an artificial valence limit on valid vertices.
6. IDs remain stable after mesh regeneration.
7. Mesh caches can never become the sole source of state. Generate caches from the document.
8. Undo/Redo operates on the source document, not snapshots of a Three.js scene.
9. A user-authored `surfaceGuide` contains samples at `t=0` and `t=1`, with optional `t=0.5`. Without `surfaceGuide`, the UI shows computed Auto handles derived from that particular patch's shape.
10. `surfaceGuide` belongs to the **use of an `edgeId` by a particular Surface**. Editing it must not modify the shared Edge or any other surface. A guide profile cannot exist in the document without an owning Surface.

### Adjacency index and pre-commit validation

```ts
// Derive the index from all Surface boundaries whenever the document changes.
const adjacentSurfaceIds = new Map<Id, Set<Id>>();
for (const surface of document.surfaces) {
  for (const boundary of surface.boundary) {
    const users = adjacentSurfaceIds.get(boundary.edgeId) ?? new Set<Id>();
    users.add(surface.id);
    adjacentSurfaceIds.set(boundary.edgeId, users);
  }
}
for (const [edgeId, users] of adjacentSurfaceIds) {
  if (users.size > 2) throw new Error(`Edge ${edgeId} has ${users.size} surfaces`);
}
```

The code above shows only the minimum counting logic. A separate validator must also reject repeated edges within one boundary, missing references, and unclosed cycles. The implementation may cache the index, but must rebuild/validate it atomically before committing an operation. **Never store this cache in `.s3d` as a source of truth.**

### Document operations

- Commands: `AddVertex`, `MoveVertex`, `TranslateVertices`, `AddEdge`, `AddPrimitive`, `EditBezierHandle`, `SetSurfaceDirectionHandle`, `AddSurfaceMidGuide`, `ResetSurfaceDirectionToAuto`, `MergeVertices`, `DeleteEntity`, `CreateSurface`, `UpdateSurfaceSettings`. It must be impossible to call `SetSurfaceDirectionHandle` without an existing owning Surface.
- Workspace layout, active pane, camera and Fly controls, active axial plane, its three offsets `d`, grid step, and snap highlighting belong to workspace state. Updating them leaves the document and its Undo/Redo history intact.
- Save `.s3d` as UTF-8 versioned JSON for local file storage.
- `Open` validates references, types, values, and the `<= 2` invariant for all edges. It must not partially load a damaged document.
- `CreateSurface`, boundary changes, `MergeVertices`, deletion/restoration of objects, and Undo/Redo must preserve all constraints or roll back the entire operation. Deleting one of two surfaces frees an adjacency slot on the edge.
- The project must reopen after a page reload without losing curves, guides, patch parameters, or topology selections.

---

## 11. Application architecture

```text
surfer3d/
├── index.html
├── package.json
├── tsconfig.json
├── build-debug.cmd
├── build-release.cmd
├── run.cmd
├── src/
│   ├── main.ts                   # UI initialization and layer wiring
│   ├── core/
│   │   ├── model.ts              # Vertex, Edge, Surface, Document
│   │   ├── graph.ts              # adjacency, cycle detection and validation
│   │   ├── curves.ts             # line / cubic Bezier sampling
│   │   ├── surface-guides.ts     # per-Surface guides, tangent frames, interpolation
│   │   ├── patches.ts            # patch shapes, Coons, displacement
│   │   ├── topology.ts           # Minimal / Radial / Grid
│   │   ├── tessellate.ts         # coherent quad tessellation
│   │   └── validate.ts           # geometric and topological errors
│   ├── project/
│   │   ├── document.ts           # commands, revisions, Undo/Redo
│   │   └── file.ts               # S3D JSON read/write
│   ├── view/
│   │   ├── viewport.ts           # Three.js, cameras, rendering
│   │   ├── workplane.ts          # XY/XZ/YZ grids, zero axes, offset preview
│   │   ├── wire.ts               # lines, handles, markers, dimensions
│   │   ├── guide-preview.ts      # direction planes, ghost ribbons
│   │   ├── picking.ts            # selecting vertices/edges/patches
│   │   └── generated-mesh.ts     # core output → BufferGeometry
│   ├── tools/
│   │   ├── surface-guides-tool.ts # edit guides of existing patches
│   │   ├── frame-tools.ts        # framework drawing/editing
│   │   ├── plane-snap.ts         # ray→plane, snap filter, wheel offset, Auto plane
│   │   └── surface-tool.ts       # cycle selection and patch preview
│   ├── io/
│   │   └── mesh-export.ts        # Mesh export format selection
│   └── ui/
│       ├── workspace.ts
│       ├── inspector.ts
│       └── workspace.css
└── tests/
    ├── graph.test.ts
    ├── topology.test.ts
    ├── patches.test.ts
    └── document.test.ts
```

**Layers:**

1. `core`: deterministic pure functions, no DOM/WebGL/Three.js.
2. `project`: editable model, history, and serialization.
3. `view`: visualization and picking, without directly mutating domain data.
4. `tools/ui`: user commands and previews.
5. `io`: export from geometric data, not from currently highlighted scene objects.

Expensive regeneration can move into a Web Worker later; this is not a separate MVP requirement. First implement a correct synchronous geometry core without hidden side effects.

---

## 12. Saving and export

### Native project

- `New`, `Open .s3d`, and `Save Project` / `Save As` (the browser downloads a file).
- Center the editor dialogs for Save As, discarding changes, and deleting dependent surfaces. Keep keyboard focus inside the dialog while it is open and return focus when it closes. Escape cancels the action.
- Save the framework, Bézier handles, **only user-defined `surfaceGuide` values belonging to existing patches**, shape/topology settings, display units, and global refinement settings. Recompute Auto directions when loading.
- S3D version 1 identifies files with `"format": "Surfer3D"` and `"version": 1`. The metadata, construction vertices and edges, and patch parameters use the JSON structure in §10. Geometry coordinates and offsets use meters. The `units` field controls display.
- Component refinement is keyed by the lowest surface ID string in each connected group. Optional entity counters preserve reserved IDs. Optional Minimal partition indices preserve the selected layout. An explicit null partition records the triangular fallback.
- Show an `Unsaved` marker after changes and a standard unsaved-changes warning on page close/reload where supported by the browser.
- Open also reads legacy `.surfer3d` files with `schemaVersion: 3`. Saving a reopened legacy file writes S3D version 1. Reject unknown versions with a clear explanation.

### Mesh export

- Export **generated surfaces only**. Construction lines and helpers are not exported as polygons.
- The original geometry-only export remains supported. When a project has applied UV settings, FBX, GLB, and OBJ include the generated UV atlas. FBX indexes UVs per polygon corner and preserves shared mesh vertices across UV seams by default. PLY uses geometry and normals. One neutral material is acceptable.
- Binary FBX 7.4, text OBJ, and binary little-endian PLY retain quad polygons. Three.js `GLTFExporter` writes triangles for GLB. All four formats carry normals.
- Each connected component uses a shared local mesh origin for FBX and GLB and stores its offset in node transforms. OBJ stores world positions as decimal text. PLY stores world positions as 64-bit values and normals as 32-bit values.
- Use meters and the Three.js/glTF coordinate convention (Y-up). Verify orientation and scale on a simple test cube imported into Unity.
- Export must not modify the open project document.

### Local automation and UV extension

- A versioned local JSON recipe creates editable geometry and a scene hierarchy through the same geometry validators as the editor. The CLI reports recipe errors and geometric findings with stable IDs, supports dry runs and atomic output, and exposes project inspection and all four mesh exporters.
- Solid validation checks authored boundary loops and the stitched quad mesh. A failed required solid check prevents CLI build or export output.
- Spatial diagnostics locate patches strictly inside another closed shell and can require an object, group, or whole project to form one closed edge-connected shell. Linked placements are included. See [CLI spatial checks](CLI.md#spatial-mesh-checks).
- **Inspector → Mesh diagnostics** runs the same solid, monolithic, internal-surface, and project UV checks as the CLI, individually or together, in a background worker. Geometry checks can follow the current selection or cover the whole scene. Project UV always checks the entire atlas. Findings can select and frame the affected geometry or linked placement.
- New UV layouts in the editor default to relaxed charts. Compare oriented mesh normals along each shared construction edge, default to 45° for sharp cuts, and honor manually marked cuts. Relax each chart for angular distortion while retaining relative surface area. Add automatic cuts for wrapping or folded charts and report patches that need fallback UVs. One-per-patch and planar, cylindrical, or spherical projection modes remain available. Save settings in `.s3d` and report overlaps, degeneracy, bounds, and stretch. See [CLI and recipe usage](CLI.md).
- The **UV Editor** opens a 2D atlas beside the active 3D workspace. It displays saved UVs on open and offers generation, fit, zoom, pan, and selection of islands and their corresponding 3D patches. Checker display and atlas framing are workspace controls.
- In the UV Editor, left-drag in **Select** to select complete islands fully enclosed by a viewport-clipped rectangle. `Shift` adds and `Ctrl` subtracts. Middle-drag pans the atlas.
- **Pack** rearranges the generated islands within a square atlas using configurable resolution, minimum texel padding, and optional quarter-turns. Offer deterministic bounding-box packing and polygon packing that can use holes and concave spaces between occupied UV faces. Use a conservative search grid so polygon packing maintains at least the requested clearance. Keep one scale factor for the atlas, chart membership, and intrinsic UV shape. Save the method and settings in `.s3d`, report combined bounds coverage, and reject impossible packing requests without replacing the previous layout. Projects without a saved method use the original bounding-box packing.
- Edit selected UV islands with translation, rotation, uniform scale, or free-form deformation using a 3 × 3 lattice. Preview gestures in the atlas and commit them as single undoable edits. Persist manual coordinates per island and include them in the FBX, GLB, and OBJ exporters. Repacking preserves edited shapes. Regeneration restores derived coordinates, and incompatible geometry changes invalidate affected manual edits.
- If any patch is invalid, list the errors and do not silently export partially corrupted geometry as if the operation succeeded.

### Future feature — shared UV islands

- Allow users to opt in per group of repeated parts. Use one part as the UV source and stack matching islands from the other parts onto the same atlas space. Require a verified patch and vertex correspondence before sharing. Parts use independent islands by default.
- Preserve the sharing groups in `.s3d` and show them in the UV Editor. The UV check should recognize declared, matching overlaps and keep reporting overlaps with unrelated islands. Allow any part to return to independent UVs for unique markings, texture details, or baking.
- Track mesh instancing separately. UV sharing reuses atlas space across parts. Instancing reuses the mesh data and gives each instance its own transform.

---

## 13. Acceptance scenarios

### A0. Workplane Sketch, origin, and snapping while drawing

1. Open an empty scene and switch to Workplane Sketch. Verify that the X/Y/Z axes intersect at `(0,0,0)` and their negative halves are dashed in the respective axis colors. The Front view selects `XY` with `Z=0`, Top selects `XZ` with `Y=0`, and Left selects `YZ` with `X=0`.
2. Rotate the camera slowly near the XY/XZ selection boundary. The plane stays stable near the boundary and switches while the orbit button is still held once the hysteresis threshold is crossed. Verify that the new plane displays its own offset. Repeat with `XY` locked and verify that the plane stays on `XY`.
3. Select `Line`; use the wheel to offset `XY` to `+0.50 m` with `Step=0.10 m` (wheel direction depends on which side the camera occupies). The viewport displays `XY · Z=+0.50 m`, zero-coordinate axis lines, the world-origin marker, and a dashed segment showing the offset to the current plane.
4. Place a vertex at `(0.20, 0.30, 0.50)`; it is highlighted as lying on the current plane. Move the plane to `Z=0.60`. The vertex remains at `Z=0.50`, **is no longer highlighted**, and **cannot be snapped to**, even if it lies under the cursor in screen space.
5. Move the plane back to `Z=0.50`. The vertex is highlighted again and captures snapping within 10 px. A new edge references the original Vertex ID rather than creating an overlapping point.
6. Verify priority `Vertex > Grid > Plane`, highlighting of multiple on-plane vertices, choosing the nearest on-screen target, independent offsets of all three axial planes, and visibility of zero lines.
7. While drawing or dragging a point, attempt to rotate the camera and scroll. Verify that the plane and its offset stay fixed until the gesture ends. While orbiting, verify that the wheel leaves each plane's stored offset intact.
8. In `Select`, the wheel zooms; in `Line`, it moves the plane; `Ctrl+Wheel` in `Line` zooms. Undo restores model edits but does not step backward through workplane scrolling.
9. Automated tests cover Auto plane selection for ±X/±Y/±Z directions, hysteresis, ray/plane intersection, wheel-delta normalization, geometric snap filtering, and Vertex ID reuse.

### A1. Standard views and Perspective fly navigation

1. Open the app and verify that Top, Left, Front, and Perspective appear together. Create a vertex in an orthographic pane and verify that all four views display it. Click the Perspective name to maximize it and click again to restore. Right-click view names and verify all four pairs, including returning from Ortho to Perspective.
2. In a Standard orthographic pane, select `Line` and scroll. Verify that the view zooms and placement stays on the same drawing plane. Press `Tab` from the viewport to switch to Workplane Sketch and verify that scrolling with `Line` selected moves its active plane. Press `Tab` again to restore the Standard pane and confirm that the vertex retains its coordinates and ID. In an Inspector input, verify that `Tab` advances focus.
3. Activate Standard Perspective and verify `W/A/S/D` movement relative to camera heading before clicking `Fly`. Tilt the camera, then verify that `Q` and `E` move only along world Y. Enable `Fly` and verify mouse look. Repeat in Workplane Sketch Perspective.
4. Press `Esc`, switch views, or move focus away while flying. Verify that held keys stop moving the camera and that the Fly controls are available when Perspective is active. Verify that camera navigation preserves model geometry and edit history.

### A. Precise box framework

1. Create 8 vertices with specified coordinates and connect them with 12 straight edges.
2. Make a box measuring `2.0 × 1.0 × 0.5 m`.
3. Inspect the framework in Top, Left, Front, and Perspective, then switch workspaces. Verify that dimensions and shared vertex IDs remain correct.
4. Create six `Flat` surfaces, each from a four-edge contour. For at least one face, select a pair of opposite edges first and verify that the editor assembles the contour.
5. Obtain a visually closed, topologically coherent shell. Select `Grid` and inspect the generated mesh.
6. Change dimensions by moving selected construction vertices: all dependent surfaces update without gaps.

### B. Triangular contour

1. Create a closed contour of three straight edges.
2. Select `Radial` and obtain **3 base quads** using the center and edge midpoints.
3. Switch to `Minimal`; show a valid minimal partition for the current boundary subdivisions. The boundary remains unchanged.

### C. Pentagonal contour

1. Create a simple convex pentagon from five edges.
2. `Radial` produces **5 base quads**. The central degree-5 pole is visible in diagnostics.
3. `Minimal` shows another valid quad layout with the same boundary subdivisions, if one exists without poor angles. With 10 boundary segments, **4 quads are only a theoretical lower bound without interior vertices**, not a requirement to output such a layout regardless of quality. If the minimum fails quality tests, explain the limitation and suggest a valid alternative.
4. Changing the topology template does not change any source Vertex/Edge ID or framework position.

### D. Curves and surface shape

1. Create a four-sided contour and make one side a `Bezier` edge.
2. Edit its handles. The surface follows the exact boundary curve continuously.
3. `Convex` / `Concave` and `Bulge` change the interior shape while **boundaries stay on the framework**.
4. Selecting `Flat` for a nonplanar contour displays a warning; errors are not hidden.

### E0. Surface direction handles appearing with a patch

1. Create a straight edge without any surfaces. It has **no Surface Direction Handles**. For a Bézier edge at this stage, only its longitudinal shape handles are available.
2. Create a four-sided contour and choose `Create Surface`. Boundary edges of `Surface A` gain calculated `Auto` direction handles, one at the start and end of each edge. The document does not yet contain a user-authored `surfaceGuide`.
3. Select one boundary of `A` and drag its transverse handle; the guide becomes `Custom`. After explicitly switching to `Guided`, the patch changes shape while its boundary stays fixed. The spline's own shape is unaffected.
4. Create `Surface B` using the same edge on the opposite side. Selecting the edge now displays **two sets of independent** transverse guides. Editing `B` does not change `A`, or vice versa, and there is no seam gap.
5. Edit the longitudinal Bézier handle of the shared edge. **Both** surfaces follow the updated construction edge.
6. Add a midpoint handle (`t=0.5`) to `Surface A` and vary its local slope. `Reset to Auto` clears only `A`'s guide on the selected boundary, leaving `B` unaffected.
7. Delete `Surface B`; its handles disappear while `A`'s remain. Test a `Flat` conflict, a guide parallel to the edge, insufficient interior vertices, quad inversion, and corner-guide conflicts. Expect useful warnings and no corrupt Apply.
8. Save, reopen, and perform Undo/Redo. Surface-to-guide ownership and restored results remain correct; no document may contain orphaned direction guides.

### E. Shared boundary and high vertex valence

1. Create two neighboring surfaces referencing one construction edge. The Inspector shows `2/2` and both Surface IDs.
2. Both surfaces compute exactly matching boundary vertex positions on their common edge.
3. Edit the shared Bézier edge and `Refinement`: both surfaces regenerate coherently without T-junctions or gaps.
4. Attempt to create a third surface on the same edge: preview reports an error, `Apply` is disabled, and the document remains unchanged.
5. Delete one of the two patches. Occupancy returns to `1/2`, allowing a new second patch. The remaining surface and its guides are unchanged.
6. Create a vertex with 6–8 incident construction edges and several patches, while keeping every edge at `<= 2/2`: the document is valid, and there is no artificial Vertex-degree limit.
7. Create two distinct shells meeting at one vertex but sharing no edges. Although `edge <= 2` holds, diagnostics must distinguish this `Non-manifold vertex` from a normal high-valence vertex.
8. Attempt to load a `.s3d` file where three Surfaces reference the same Edge. Reject the load entirely, reporting the Edge ID and conflicting Surface IDs.

### F. Project reliability

1. Perform at least 20 operations, followed by 10 Undo and 10 Redo actions. Verify IDs and references.
2. Save `.s3d`, reload the page, and reopen it. Parameters, coordinates, and surfaces match the saved state. Open a legacy version 3 `.surfer3d` file and save it as S3D.
3. Export GLB, open it in an independent viewer and Unity. Orientation and scale are correct; there are no NaNs or missing surfaces.

### G. Negative cases

- Open contour: surface creation must be disabled.
- Self-intersecting/degenerate contour: show an understandable error and leave the document unchanged.
- Contour with seven edges: explain the current version's limit.
- Excessive `Bulge` causing inversions or intersections: block confirmation.
- Do not allow deletion of a referenced vertex without resolving dependent surfaces.

---

## 14. Implementation sequence: short, complete iterations

**E00 — Launch and project skeleton**  
Vite/TypeScript/Three.js, an empty viewport, camera primitives, the world origin and axes, the `XY/XZ/YZ` grid with camera-based Auto selection, readable framework lines, a basic UI shell styled similarly to ed3d, and Windows scripts. **Deliverable:** the app launches and clearly shows the active workplane as the camera rotates.

**E01 — Graph editing**  
Make the standard four-view workspace the default. Add the Workplane Sketch switch and Perspective Fly controls in both workspaces. Implement vertices, straight and Bézier edges, gizmos, numeric XYZ input, and picking. In Workplane Sketch, support wheel-driven plane offsets in grid increments, plane and offset status, zero lines, and snapping to vertices on the active plane. **Deliverable:** construct a dimensionally accurate wireframe box and a curved closed contour, verify both drawing workflows, and pass the Fly navigation checks in §13 A1.

**E02 — Closed contours and surfaces**  
Boundary assembly from edges selected in any order, graph validation, `Create Surface`, `Flat/Guided`, four-sided Coons/Grid, automatic creation/display of per-Surface handles, preview, and manual editing of guide directions. **Deliverable:** the cube acquires planar surfaces that follow the framework; when switched to `Guided`, handles of a specific patch alter its shape without moving its boundary.

**E03 — Three-, five-, and six-sided patches**  
`Radial` and constrained `Minimal`, shared boundary subdivisions, convex/concave and Bulge, **two independent guide sets on shared edges**, T-junction/degenerate-geometry validation. **Deliverable:** different contour types close with quads, and their topology rules can be switched.

**E04 — Complete functional MVP**  
Undo/Redo, complete Inspector, S3D save/load, mesh export, tests, Debug/Release, and README with startup commands and known limitations. **Deliverable:** create, save, reopen, edit, and export an object.

At every stage the agent must leave the project runnable. A new stage is not accepted until the previous stage's scenario passes manual reproduction and automated tests.

---

## 15. Definition of done for v0.1

The MVP is complete when:

- [x] The browser can build a measurable framework using shared vertices, straight edges, and Bézier curves.
- [x] In Wire mode, all lines, points, and controls are legible even before any surfaces exist.
- [x] The app opens in the Standard workspace with synchronized Top, Left, Front, and Perspective panes. The wheel zooms in Standard, and the user can switch to Workplane Sketch.
- [x] In either Perspective view, Fly supports mouse look, horizontal `W/A/S/D`, and world-Y `Q/E` at one movement speed.
- [x] In Workplane Sketch, Auto selects `XY/XZ/YZ` from the camera orientation without flicker. While drawing, the wheel moves the plane in grid steps and `Ctrl+Wheel` zooms. Existing framework geometry remains fixed.
- [x] In Workplane Sketch, world-zero axes and the zero-offset level are distinguishable, and the current plane and offset are labeled. On-plane vertices are highlighted, Vertex Snap uses a geometric tolerance, and the original Vertex ID is reused.
- [x] An edge **without surfaces** has no Surface Handles. Creating the first patch introduces its own guides; a second patch introduces independent guides. Editing them does not change the construction edge; deleting a patch deletes only its own guides.
- [x] A closed contour of 3–6 edges can be explicitly selected and converted into a validated surface.
- [x] `Flat/Guided/Convex/Concave` alters surface shape in supported modes without altering the construction boundary. `Bulge` preserves configured boundary directions.
- [x] `Minimal/Radial/Grid` produce genuinely different, valid quad layouts where applicable.
- [x] Two adjacent patches share boundaries without T-junctions or geometric cracks.
- [x] Each construction edge belongs to no more than two Surfaces. A third is blocked in both the UI and core. Deleting a Surface frees the edge without changing the remaining one.
- [x] Vertices with arbitrary numbers of incident edges and patches work correctly, without valence limits. Diagnostics distinguish over-occupied edges from non-manifold vertices.
- [x] Editing a construction edge updates every dependent surface.
- [x] Save/load preserves the parametric source document.
- [x] GLB export is validated in Unity.
- [x] Undo/Redo and invalid-geometry diagnostics work.
- [x] The project is independent of ed3d/AssetFixer and does not include its unrelated subsystems.

Acceptance combined Chrome WebGL2 workflows with the automated geometry, history, file, and navigation tests. The exported box was checked independently and imported into Unity 6000.3.9f1 with glTFast 6.12.1. Both checks found six surface meshes, 48 triangles, and dimensions of 2 × 1 × 0.5 m.

**End-state target:** A user can construct a precise low-poly hard-surface shell across the four standard views. Workplane Sketch gives them camera-based plane selection, wheel-driven depth placement, and on-plane snapping. Perspective Fly helps them inspect the model in either workspace. They can create surfaces from closed contours, edit each surface's direction along shared edges, and choose a quad layout.

---

## 16. Technical references for further research (not MVP commitments)

- Coons patches: interpolation of four boundaries.
- Takayama et al., *Pattern-Based Quadrangulation for N-Sided Patches* (2014): https://igl.ethz.ch/projects/patch-quad/
- Bessmeltsev et al., *Design-Driven Quadrangulation of Closed 3D Curves* (2012): https://www.cs.ubc.ca/labs/imager/tr/2012/Quadrangulation/
- SharpEdge (2026): https://cragl.cs.gmu.edu/sharpedge/

Do not copy research implementations without checking their licenses. For the MVP, use small, deterministic algorithms implemented and tested in-house.
