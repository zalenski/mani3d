# Manifold

From the repo root, run `cd manifold` and `npm ci`. For Python models, set up the local pyenv environment once:

```sh
pyenv virtualenv 3.14.0 manifold
python -m pip install -r requirements.txt
```

The [.python-version](.python-version) file selects `manifold` in this directory. Preview or export with the same options:

```sh
npm run dev # Browse Python files in this directory tree
npm run dev -- 2026/groddnet-2026-03.py --parts grace,plate --spacing 2.4
npm run export -- 2026/groddnet-2026-03.py --parts grace,plate --spacing 2.4 # Starts at out/groddnet-2026-03-r1-grace-plate.3mf
npm run export -- 2026/groddnet-2026-03.py --parts grace,plate --spacing 2.4 --out kitchen.3mf
```

Use the [Python model](2026/groddnet-2026-03.py) or its [TypeScript counterpart](2026/groddnet-2026-03.ts). Saving a model or helper in this directory tree rebuilds the view. Click the background or press **P** to toggle the side panel. **All models** returns to the Python file list. Part checkboxes and parameter edits update the model, URL and export command as you work.

Scroll to zoom around the pointer. The last part of zooming out eases the selected parts back to the center and gradually removes the section cut. Hold **Shift** and scroll up to cut into the model from the camera side, or scroll down to restore it. The panel’s **Section** slider controls the same plane at any zoom. Cuts affect only the preview.

A Python model exposes `defaults` (setting names and values) and `parts` (named functions accepting the settings and selected names and returning a Manifold). Only selected parts are built. With no selection, the runner builds `default_parts` if the model defines it, otherwise all parts. Use `--parts all` for the full catalog. Each part becomes a named PrusaSlicer object.

CLI exports go to `out/` by default. The name is `<model>-r<number>-<parts>.3mf`. The default is the highest revision for the model across its numbered exports in `out/`, or 1. Choose a revision manually with `--number 4`. Different part selections can share a revision. Replacing an existing file requires `--overwrite`, including when `--out` sets the exact path. `--parts all` adds `-all`, and omitting `--parts` omits the part suffix.

The preview panel prefills **Revision** from `out/` and shows the exact relative path and whether it exists. Hold **Alt** (**Option** on Mac) while copying a command for an existing file to include `--overwrite`. The browser handles saving its downloads.

Call `mani3d.quality(5, 0.25)` at module level to set the model's circular resolution (degrees, mm). Use `quality(360/96, 0)` for 96 segments per turn. The **Circular quality** fields override these defaults when building parts, as do `--quality-angle 3.75 --quality-length 0` on either command. Explicit segment counts on individual primitives take precedence.
