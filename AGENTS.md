# Project instructions

## Language

- Write all project documentation and code comments in English.
- Communicate with the user in Russian throughout the chat, including progress updates and final replies.

## Git workflow

- Before starting each task, inspect `git status --short --branch` and run `git pull --ff-only` on the current branch. Preserve existing changes. If the pull fails, report the blocker and avoid rewriting history.
- When a task changes the repository, run the relevant checks, review the diff, stage only task-related files, commit them, and push the commit to the branch's upstream. Verify the push and report any checks or Git operations that could not be completed.
- Use concise English commit messages. Keep commits focused, preserve unrelated changes, and avoid force-pushing.

## Project scope and architecture

- Follow `docs/Surfer3D_TZ_v0.5.md` as the primary technical specification. Verify each stage against its acceptance criteria and keep the project runnable at every stage.
- Use strict TypeScript, Vite, and Three.js with WebGL2. Keep the interface in HTML, CSS, and TypeScript. Process assets locally and pin dependencies with the lockfile.
- Keep construction vertices, edges, and surface parameters as the source of truth. Give them stable IDs and regenerate derived meshes from that data. Keep the geometry core independent of Three.js and the DOM.
- Validate document edits before committing undoable commands. Enforce the two-surface limit for each construction edge. Keep surface direction handles on the individual surface boundary, with an independent set for each adjacent surface.
- Keep workplane and camera state separate from the document and its Undo/Redo history. Save parametric projects as `.s3d`, read legacy `.surfer3d` projects, and export FBX, GLB, OBJ, and PLY from generated geometry.

## Documentation and verification

- Use comments to explain invariants and decisions that are hard to infer from the code.
- Verify changes through the affected workflow. Use automated tests for geometry and document invariants and check the 3D workspace in a browser.
- Keep package lockfiles and curated fixtures in version control. Record fixture sources and redistribution permissions. Keep local settings, caches, and generated output out of commits.
