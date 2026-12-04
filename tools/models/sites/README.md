# K4 art: vote props, site kit, landmarks

Headless Blender scripts on the shared `tools/lowpoly.py` kit. Output is tracked (none of it is a likeness).

| Script | Writes | What |
|---|---|---|
| `tools/models/vote_props.py` | `public/models/events/{bill,chair,gavel,can}.glb` + `.json` | vote props (v-props). No ballot box, ever. `pen`, `receipt` come with K8. |
| `landmarks.py` | `public/models/sites/{ny_bridge,pa_mill,nv_sign}.glb` + `.json` | one landmark per opening site (NY, PA, NV) |
| `kit.py` | `public/models/sites/{pine,saguaro,joshua_tree,desert_rock,scrub,fence,site_sign,bus_stop,phone_booth,site_trailer}.glb` + `.json` | site kit (w-kit) |
| `check.py` | nothing | budgets, sidecars, stand match, footprints (plain Python 3 + node) |
| `build.sh` | all of the above, then runs `check.py` | `tools/models/sites/build.sh [out-root] [previews-dir\|none]` |

Each script: `Blender -b --factory-startup -P <script> -- [--out DIR] [--previews DIR|none] [--only a,b]`.
Builds are byte-for-byte repeatable on one Blender version (recorded in each sidecar under `built`).

## For the client (C2, C3, C4)

- **Frame**: metres, y up, x to the model's right, the front faces +z, origin at the base centre on the ground.
- **Props** are authored at pile L = 1: scale the whole GLB by the pile's `L`. Sidecar `stand` equals
  `PROP_SHAPES[id].parts` in `shared/props.js` (the dirt floor the server uses), and `check.py` proves the mesh
  sits on it. Node `Title` (empty) marks the label; `title_spot` = `{at, normal, w, h}` at L = 1, where the client
  paints the event title.
- **Landmarks**: node `Landmark`; node `Glow` (if listed in `glow`) can be drawn unlit (furnace light, bulbs, neon
  star). `footprint` = `[[x0, x1, z0, z1, h], ...]`: solid ground blocks to keep the pile, mounds, spawn and paths
  out of. Footprints in the model's own frame; turn them with the model.
- **Kit**: `use` = site ids the piece suits (`*` = any). `fence` tiles along x every `tile.step` (3.5 m).
  `site_sign` has a `Title` node and `title_spot` for the senator's name.
- Every model: one material, one 128 x 128 palette texture with at most 64 colours, triangle budgets 1,500 (prop,
  kit) and 4,000 (landmark).
