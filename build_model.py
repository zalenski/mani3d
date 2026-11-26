"""Load one model in a fresh interpreter and send its description or geometry to Node."""
import contextlib
import json
import math
from pathlib import Path
import runpy
import sys

import mani3d


def parse_value(key, raw, default):
    if isinstance(default, bool):
        if raw not in ("true", "false"):
            raise ValueError(f"{key} must be true or false.")
        return raw == "true"
    if isinstance(default, (int, float)):
        value = float(raw)
        if not math.isfinite(value):
            raise ValueError(f"{key} must be a finite number.")
        return value
    return raw


def render(project, options, fmt):
    import numpy as np
    import trimesh

    settings = project["defaults"].copy()
    builders = project["parts"]
    requested = options.pop("parts", "all")
    names = list(builders) if requested == "all" else list(dict.fromkeys(s.strip() for s in requested.split(",")))
    for key, raw in options.items():
        if key not in settings:
            raise ValueError(f"Unknown parameter {key!r}. Options: {', '.join(settings)}")
        settings[key] = parse_value(key, raw, settings[key])
    for name in names:
        if name not in builders:
            raise ValueError(f"Unknown part {name!r}. Choose from: {', '.join(builders)}")

    scene = trimesh.Scene()
    # The viewer needs metres and Y-up. The shared 3MF writer needs CAD coordinates.
    transform = None
    material = None
    if fmt == "glb":
        transform = np.array([[.001, 0, 0, 0], [0, 0, .001, 0], [0, -.001, 0, 0], [0, 0, 0, 1]])
        # Match ManifoldCAD's polished yellow metal in the TypeScript preview.
        material = trimesh.visual.material.PBRMaterial(
            name="Gold", baseColorFactor=[255, 255, 0, 255], metallicFactor=1.0, roughnessFactor=0.2
        )
    for name in names:
        shape = builders[name](settings, names)
        if shape.is_empty():
            raise ValueError(f"Part {name!r} is empty.")
        mesh = shape.to_mesh()
        vertices = mesh.vert_properties[:, :3]
        indices = np.arange(len(vertices))
        indices[mesh.merge_from_vert] = mesh.merge_to_vert
        solid = trimesh.Trimesh(vertices=vertices, faces=indices[mesh.tri_verts], process=False)
        if material is not None:
            solid.visual = trimesh.visual.TextureVisuals(material=material)
        scene.add_geometry(solid, geom_name=name, node_name=name, transform=transform)
    return scene.export(file_type="glb")


def main():
    entry, fmt, raw_options = sys.argv[1:]
    sys.path.insert(0, str(Path(entry).resolve().parent))
    with contextlib.redirect_stdout(sys.stderr):
        project = runpy.run_path(entry)
        degrees, length = mani3d.circular_quality
        quality_defaults = {"quality-angle": degrees, "quality-length": length}
        if fmt == "describe":
            data = json.dumps({"partNames": list(project["parts"]), "defaults": project["defaults"],
                               "quality": quality_defaults}).encode()
        else:
            options = json.loads(raw_options)
            if quality_defaults.keys() & options.keys():
                mani3d.quality(float(options.pop("quality-angle", degrees)),
                               float(options.pop("quality-length", length)))
            data = render(project, options, fmt)
    sys.stdout.buffer.write(data)


if __name__ == "__main__":
    main()
