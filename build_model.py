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


def render(settings, builders, names, fmt):
    import numpy as np
    import trimesh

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
        options = json.loads(raw_options)
        if fmt == "describe":
            options = {key: options[key] for key in project.get("part_options", []) if key in options}
        requested = options.pop("parts", None)
        if quality_defaults.keys() & options.keys():
            mani3d.quality(float(options.pop("quality-angle", degrees)),
                           float(options.pop("quality-length", length)))
        settings = project["defaults"].copy()
        for key, raw in options.items():
            if key not in settings:
                raise ValueError(f"Unknown parameter {key!r}. Options: {', '.join(settings)}")
            settings[key] = parse_value(key, raw, settings[key])
        catalog = project["parts"]
        builders = catalog(settings) if callable(catalog) else catalog
        default_names = project.get("default_parts", list(builders))
        if fmt == "describe":
            data = json.dumps({"partNames": list(builders), "defaultParts": default_names,
                               "partOptions": project.get("part_options", []),
                               "defaults": project["defaults"], "quality": quality_defaults}).encode()
        else:
            names = default_names
            if requested == "all":
                names = list(builders)
            elif requested is not None:
                names = list(dict.fromkeys(s.strip() for s in requested.split(",")))
            data = render(settings, builders, names, fmt)
    sys.stdout.buffer.write(data)


if __name__ == "__main__":
    main()
