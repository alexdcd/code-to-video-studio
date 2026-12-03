# Versioned renders

Render a project from the repository root:

```bash
pnpm run render <project> "what changed"
```

The command chooses the next free `vNN` number and writes a master MP4 plus a `-redes.mp4` copy under the project's `renders/` directory.
It never reuses a version: the next number is one above the highest found in `renders/*.mp4` and in `renders/VERSIONES.txt`, so a deleted master does not free its number. After both files finish, it appends the version, local date, note, and active local `<audio src="...">` filenames with short SHA-256 hashes (`audio: ...`) to `renders/VERSIONES.txt`.

For changes on the same video in the same language and aspect ratio — such as swapping voiceovers, running extra voice processing, or updating script, music, or scenes — keep editing the same project and render the next `vNN` with a descriptive note instead of cloning the folder. Create a sibling variant only when two editions must stay independently editable (a different language, aspect ratio, or separate relaunch).

The social copy uses H.264, `slow`, CRF 22, a 16 Mb/s maximum rate, a 32 Mb buffer, `yuv420p`, fast start and AAC audio at 192 kb/s. If a
platform requires a smaller file, set `REDES_CRF` to a value from 18 to 24 for that render.

The renderer rejects symlinked output paths and render directories. The ledger must be a regular file with no hardlinks; this prevents appending
version history through a path that aliases a file outside the project.

Use `pnpm run web:encode <master.mp4>` to create a separate quality-focused web export from the master.
