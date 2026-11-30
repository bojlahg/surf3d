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
| `npm test` | Run the construction graph, edit history, and workplane tests. |
| `npm run build` or `build-release.cmd` | Build the minified app in `dist/`. |
| `npm run build:debug` or `build-debug.cmd` | Build readable JavaScript and source maps in `dist-debug/`. |
| `run.cmd` or `run.cmd release` | Serve the release build on `127.0.0.1:4183` and open it in the browser. |
| `run.cmd debug` | Serve the debug build on `127.0.0.1:4184` and open it in the browser. |

The Windows scripts install locked dependencies on a fresh checkout. `run.cmd` builds the requested version when its output is missing. Rebuild it to pick up source changes. Press **Ctrl+C** to stop the server.

## Framework editing

The **Standard** workspace opens with synchronized Top, Left, Front, and Perspective views. Click a pane to activate it. Click its name to maximize it or restore the four-pane layout. Right-click a view name in either workspace to switch between Top and Bottom, Left and Right, Front and Back, or Perspective and Ortho. Perspective and Ortho share the same viewing direction and framing at the orbit target. Draw in the axis-aligned panes, middle-drag to pan, and scroll to zoom. Right-drag in Perspective or Ortho to orbit. **Frame origin** or `Home` resets the active camera. `F` frames the selection.

Switch to **Workplane Sketch** for a single viewport and an adjustable drawing plane. In **Auto**, the workplane switches as you rotate the camera. Use the **Workplane** menu to lock `XY`, `XZ`, or `YZ`. Each plane keeps its own offset. In **Vertex**, **Line**, and **Bézier**, scroll to move the plane by the configured step and use `Ctrl+Wheel` to zoom. Change depth between clicks to draw between different levels. Vertex snap reuses existing vertices on the active plane. Grid snap rounds new positions to the grid.

With Perspective active in either workspace, move horizontally with `W/A/S/D`. Use `Q` to descend and `E` to ascend along world Y. Click **Fly** for mouse look. If the browser blocks pointer lock, drag in the viewport to look around. Press `Esc` to exit Fly.

Use **Vertex** to place a point or enter exact coordinates in the Inspector. **Line** takes two viewport clicks. **Connect** joins two existing vertices selected in the viewport or Outline. Select a vertex to edit its coordinates, or use **Move** to drag it by its axes. Select a straight edge to set its length while keeping its start fixed. **Undo** and **Redo** operate on the framework and preserve the current workplane.

Use **Bézier** to place two endpoints. Select a blue handle in the viewport or in the Inspector. Drag its axis gizmo or enter exact coordinates to change the curve. The Inspector reports an approximate length. The path keeps its shared endpoint IDs when you edit a handle.

To verify the checkpoint, build a box with dimensions `2 × 1 × 0.5 m` from eight vertices and twelve edges. Inspect the frame from Front, Right, and Top. Draw a line between two workplane depths, verify that moving the active plane changes vertex snap eligibility, and undo the line while keeping the current workplane offset.

## Four-sided surfaces

Select one boundary edge and Shift-click the other three in any order. You can select edges in the viewport or in the Outline. The editor assembles the contour through shared vertices. Choose **Create Surface** to preview the four-quad Grid, pick **Flat** or **Guided**, and click **Apply**. Repeat for all six sides of a box to close the shell. Every edge then shows two adjacent surfaces in the Inspector.

Select a surface or one of its boundary edges to show its direction handles. Select a handle in the viewport or choose its boundary edge and position in the Inspector. Use the gizmo or enter an offset, add a midpoint guide, or reset the edge's guides to Auto. Apply **Guided** to the surface to use directions that leave its plane. A shared edge keeps the same shape on both patches while each patch uses its own directions.

Use **Display** to switch between the framework, surface fill, and quad overlay. **Guide preview** shows how the selected patch leaves its boundary. Undo and Redo restore surface settings and guides with the rest of the model history.
