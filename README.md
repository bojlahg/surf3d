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
| `npm test` | Run the workplane selection tests. |
| `npm run build` or `build-release.cmd` | Build the minified app in `dist/`. |
| `npm run build:debug` or `build-debug.cmd` | Build readable JavaScript and source maps in `dist-debug/`. |
| `run.cmd` or `run.cmd release` | Serve the release build on `127.0.0.1:4183` and open it in the browser. |
| `run.cmd debug` | Serve the debug build on `127.0.0.1:4184` and open it in the browser. |

The Windows scripts install locked dependencies on a fresh checkout. `run.cmd` builds the requested version when its output is missing. Rebuild it to pick up source changes. Press **Ctrl+C** to stop the server.

## E00 workspace

Use the **View** menu to switch between Perspective, Front, Right, and Top. Right-drag to orbit in perspective, middle-drag to pan, and scroll to zoom. **Frame origin** resets the camera in the current view. `Home` and `F` do the same when the viewport has focus.

In **Auto**, the workplane follows the camera after an orbit gesture ends. Use the **Workplane** menu to lock `XY`, `XZ`, or `YZ`, and **Grid** to show or hide the grid. Framework editing begins in E01.
