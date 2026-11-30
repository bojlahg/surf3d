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

## Straight-edge framework

Use the **View** menu to switch between Perspective, Front, Right, and Top. Right-drag to orbit in perspective, middle-drag to pan, and scroll to zoom. **Frame origin** resets the camera in the current view. `Home` and `F` do the same when the viewport has focus.

In **Auto**, the workplane follows the camera after an orbit gesture ends. Use the **Workplane** menu to lock `XY`, `XZ`, or `YZ`. Each plane keeps its own offset. In **Vertex** and **Line**, scroll to move the plane by the configured step and use `Ctrl+Wheel` to zoom. Change depth between line clicks to draw between different levels. Vertex snap reuses existing vertices on the active plane. Grid snap rounds new positions to the grid.

Use **Vertex** to place a point or enter exact coordinates in the Inspector. **Line** takes two viewport clicks. **Connect** joins two existing vertices selected in the viewport or Outline. Select a vertex to edit its coordinates, or use **Move** to drag it by its axes. Select an edge to set its length while keeping its start fixed. **Undo** and **Redo** operate on the framework and preserve the current workplane.

To verify the checkpoint, build a box with dimensions `2 × 1 × 0.5 m` from eight vertices and twelve edges. Inspect the frame from Front, Right, and Top. Draw a line between two workplane depths, verify that moving the active plane changes vertex snap eligibility, and undo the line while keeping the current workplane offset.
