"""Centered vector primitives and local builders for manifold3d (mm and degrees).

    plate = Shapes.box(40*X, 20*Y, 4*Z)
    drilled = plate - Shapes.cyl(2, 8*Z, mid=12*X)

    model = Mani3D(plate)
    model.cutter().mirror(X, also=True).cyl(2, 8*Z, mid=12*X)
    drilled_pair = model.part()
"""
from copy import copy
from itertools import accumulate
import math

import numpy as np
import manifold3d as mf
from manifold3d import CrossSection, Error, Manifold, Mesh64, OpType, get_circular_segments, triangulate


X, Y, Z = np.eye(3)
O = np.zeros(3)


class Deg:
    """Trigonometry in degrees. rad converts degrees to radians, deg converts back."""

    rad = staticmethod(math.radians)
    deg = staticmethod(math.degrees)
    sqrt = staticmethod(math.sqrt)

    @staticmethod
    def sin(angle):
        return math.sin(Deg.rad(angle))

    @staticmethod
    def cos(angle):
        return math.cos(Deg.rad(angle))

    @staticmethod
    def tan(angle):
        return math.tan(Deg.rad(angle))


deg = Deg()


# Model defaults shown by the preview; Manifold starts at 10 degrees and 1 mm.
circular_quality = (10.0, 1.0)


def quality(degrees=10.0, length=1.0):
    """Set circular resolution for subsequent shapes. Length is in millimetres.

    Positive length enables Manifold's adaptive sampling. Zero selects a fixed
    count per turn: round(360/degrees), with at least three segments.
    """
    global circular_quality
    if not math.isfinite(degrees) or degrees <= 0:
        raise ValueError("Quality angle must be finite and positive")
    if not math.isfinite(length) or length < 0:
        raise ValueError("Quality edge length must be finite and nonnegative")
    segments = max(3, round(360 / degrees)) if length == 0 else 0
    mf.set_circular_segments(segments)
    mf.set_min_circular_angle(degrees)
    mf.set_min_circular_edge_length(length)
    circular_quality = (degrees, length)


def add(*lengths):
    """Successive coordinates from a chain of offsets."""
    return tuple(accumulate(lengths))


def basis(a=X, b=Y, c=Z, mid=O):
    """Native Manifold 3x4 affine matrix with the given columns."""
    return np.column_stack((a, b, c, mid))


def translation(offset):
    return basis(mid=offset)


def _unit(v):
    length = np.linalg.norm(v)
    if not length:
        raise ValueError("Expected a nonzero direction")
    return np.asarray(v) / length


def _about(linear, point):
    return np.column_stack((linear, point - linear @ point))


def rotation(axis, degrees, about=O):
    """Right-handed rotation about a line through about, parallel to axis."""
    n = _unit(axis)
    x, y, z = n
    cross = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    sin, cos = deg.sin(degrees), deg.cos(degrees)
    return _about(cos*np.eye(3) + (1-cos)*np.outer(n, n) + sin*cross, about)


def rotate(shape, axis, degrees, about=O):
    return shape.transform(rotation(axis, degrees, about))


def scaling(factors, about=O):
    return _about(np.diag(np.broadcast_to(factors, (3,))), about)


def mirroring(normal=X, mid=O):
    """Reflection in the plane through mid with the given normal."""
    n = _unit(normal)
    return _about(np.eye(3) - 2*np.outer(n, n), mid)


def _frame(axis, mid, toward=None):
    z = _unit(axis)
    if toward is None:
        toward = X if abs(z[0]) < 0.9 else Y
    reference = _unit(toward)
    radial = reference - z*np.dot(reference, z)
    if np.linalg.norm(radial) < 1e-12:
        raise ValueError("toward must have a component perpendicular to the axis")
    x = _unit(radial)
    return basis(x, np.cross(z, x), z, mid)


def _check_angle(angle):
    if not 0 < angle <= 360:
        raise ValueError("Sweep angles must be in (0, 360] degrees")


def _circle_profile(radius, segments, frame, toward2, angle2, chord):
    """Closed profile in (outward, axial) coordinates at the sweep midpoint."""
    if angle2 == 360:
        return CrossSection.circle(radius, segments)
    _check_angle(angle2)
    center = 0.0
    if toward2 is not None:
        direction = _unit(toward2)
        outward, axial = np.dot(direction, frame[:, 0]), np.dot(direction, frame[:, 2])
        if math.hypot(outward, axial) < 1e-12:
            raise ValueError("toward2 must have a component in the radial-axial plane")
        center = math.degrees(math.atan2(axial, outward))
    # Include the exact midpoint and both ends, even for a very short chord.
    per_turn = segments or get_circular_segments(radius)
    half_steps = max(1, math.ceil(per_turn * angle2 / 720))
    angles = np.deg2rad(np.linspace(center - angle2/2, center + angle2/2, 2*half_steps + 1))
    arc = radius * np.column_stack((np.cos(angles), np.sin(angles)))
    return CrossSection([arc if chord else np.vstack(((0, 0), arc))])


def _sweep(profile, angle, segments, frame):
    _check_angle(angle)
    if profile.is_empty():
        return Manifold()
    if angle == 360:
        return profile.revolve(segments).transform(frame)
    # revolve takes divisions for this sweep; mani3d takes segments per full turn.
    per_turn = segments or get_circular_segments(profile.bounds()[2])
    divisions = max(3, int(per_turn * angle / 360))
    solid = profile.revolve(divisions, angle).rotate(-angle/2 * Z)
    return solid.transform(frame)


def _solid(vertices, triangles):
    mesh = Mesh64(np.ascontiguousarray(vertices, dtype=np.float64),
                  np.ascontiguousarray(triangles, dtype=np.uint64))
    solid = Manifold(mesh)
    if solid.status() != Error.NoError or solid.volume() <= 0:
        raise ValueError(f"Expected a closed, outward-wound solid ({solid.status()})")
    return solid


class Shapes:
    """Construct standalone Manifold solids with full edge and axis vectors.

    Angles are full openings in degrees. The projected world vector toward
    bisects the sweep. Its default is projected X (Y for nearly X-aligned axes).
    At that meridian, toward2 bisects the profile arc in the outward/axis plane
    and defaults to outward. chord closes the arc directly across its ends.
    """

    @staticmethod
    def box(a, b, c, mid=O):
        """Parallelepiped spanned by three full edge vectors."""
        return Manifold.cube(center=True).transform(basis(a, b, c, mid))

    @staticmethod
    def cone(r1, r2, axis, mid=O, *, toward=None, angle=360, segments=0):
        """r1 is at mid-axis/2, r2 at mid+axis/2. Either can be zero."""
        height = np.linalg.norm(axis)
        if angle == 360:
            solid = Manifold.cylinder(height, r1, r2, segments, center=True)
            return solid.transform(_frame(axis, mid))
        if r2 < 0:
            r2 = r1  # Manifold's default upper radius.
        if r1 < 0 or max(r1, r2) == 0:
            raise ValueError("Expected nonnegative radii with at least one positive radius")
        half = height/2
        profile = CrossSection([[(0, -half), (r1, -half), (r2, half), (0, half)]])
        return _sweep(profile, angle, segments, _frame(axis, mid, toward))

    @staticmethod
    def cyl(radius, axis, mid=O, *, toward=None, angle=360, segments=0):
        return Shapes.cone(radius, radius, axis, mid, toward=toward, angle=angle, segments=segments)

    @staticmethod
    def pipe(outer, inner, axis, mid=O, *, toward=None, angle=360, segments=0):
        if not 0 < inner < outer:
            raise ValueError("Expected 0 < inner radius < outer radius")
        height = np.linalg.norm(axis)
        if angle != 360:
            profile = CrossSection.square((outer - inner, height)).translate((inner, -height/2))
            return _sweep(profile, angle, segments, _frame(axis, mid, toward))
        segments = segments or get_circular_segments(outer)
        outside = Manifold.cylinder(height, outer, outer, segments, center=True)
        inside = Manifold.cylinder(height, inner, inner, segments, center=True)
        return (outside - inside).transform(_frame(axis, mid))

    @staticmethod
    def sphere(radius, mid=O, *, axis=Z, toward=None, angle=360, toward2=None, angle2=360,
               chord=False, segments=0):
        """Sweep the nonnegative radial half of a meridian profile around axis."""
        if angle == angle2 == 360:
            return Manifold.sphere(radius, segments).translate(mid)
        frame = _frame(axis, mid, toward)
        per_turn = segments or get_circular_segments(radius)
        # Put vertices at both poles of a full meridian circle.
        profile_segments = 4*math.ceil(per_turn/4) if angle2 == 360 else per_turn
        profile = _circle_profile(radius, profile_segments, frame, toward2, angle2, chord)
        if angle2 != 360:
            meridian = CrossSection.square((radius, 2*radius)).translate((0, -radius))
            profile = profile ^ meridian
        return _sweep(profile, angle, segments, frame)

    @staticmethod
    def torus(radius, tube, normal=Z, mid=O, *, toward=None, angle=360, toward2=None,
              angle2=360, chord=False, segments=0):
        """Sweep a tube of radius tube along a centerline of radius radius."""
        frame = _frame(normal, mid, None if angle == angle2 == 360 else toward)
        profile = _circle_profile(tube, segments, frame, toward2, angle2, chord)
        return _sweep(profile.translate((radius, 0)), angle, segments, frame)

    @staticmethod
    def poly(vertices, faces):
        """Closed polyhedron with planar faces, wound CCW as seen from outside.

        Each face contains indices into vertices. Shared corners use the same
        index. Faces may be concave; the closing index may be omitted.
        """
        vertices = np.asarray(vertices, dtype=float)
        triangles = []
        for face in faces:
            indices = np.asarray(face)
            if indices.ndim != 1 or len(indices) < 3 or not np.issubdtype(indices.dtype, np.integer):
                raise ValueError("Each face needs at least three integer vertex indices")
            if indices[-1] == indices[0]:
                indices = indices[:-1]
            if np.any(indices < 0) or np.any(indices >= len(vertices)):
                raise ValueError("Face vertex index out of range")
            points = vertices[indices] - vertices[indices[0]]
            normal = _unit(np.cross(points, np.roll(points, -1, axis=0)).sum(axis=0))
            if np.max(np.abs(points @ normal)) > 1e-10 * np.max(np.abs(points)):
                raise ValueError("Polyhedron faces must be planar")
            plane = _frame(normal, O)[:, :2]
            triangles.extend(indices[triangulate([points @ plane])])
        if not triangles:
            raise ValueError("Polyhedron needs faces")
        return _solid(vertices, triangles)

    @staticmethod
    def wedge(a1, b1, c, a2, b2, mid=O):
        """Convex hull of two parallelograms centered at mid-c/2 and mid+c/2.

        Either end can collapse to a ridge or a point.
        """
        half_axis = np.asarray(c, dtype=float)/2
        corners = []
        for center, a, b in ((-half_axis, a1, b1), (half_axis, a2, b2)):
            u, v = np.asarray(a)/2, np.asarray(b)/2
            corners.extend((center-u-v, center+u-v, center+u+v, center-u+v))

        solid = Manifold.hull_points(corners)
        if solid.is_empty() or solid.volume() <= 0:
            raise ValueError("Wedge must enclose a volume")
        return solid.translate(mid)


# Short module-level names for the same constructors.
box = Shapes.box
cone = Shapes.cone
cyl = Shapes.cyl
pipe = Shapes.pipe
sphere = Shapes.sphere
torus = Shapes.torus
poly = Shapes.poly
wedge = Shapes.wedge


class Mani3D:
    """Chainable builder. Local branches share the solid and own their placements."""

    def __init__(self, part=None):
        self._solid = [part]
        self._placements = (basis(),)
        self._operation = OpType.Add

    def part(self):
        shape = self._solid[0]
        return Manifold() if shape is None else shape

    def o(self):
        return copy(self)

    def cutter(self):
        branch = self.o()
        branch._operation = OpType.Subtract
        return branch

    def commoner(self):
        branch = self.o()
        branch._operation = OpType.Intersect
        return branch

    def transforms(self, *matrices, also=False):
        """Compose each parent placement with each local 3x4 transform.

        The local transform acts first on a point. With also=True the original
        placements and the new copies all receive subsequent operations.
        """
        if not matrices:
            raise ValueError("Supply at least one transform")
        placements = []
        for parent in self._placements:
            for local in matrices:
                local = np.asarray(local, dtype=float)
                if local.shape != (3, 4):
                    raise ValueError("Expected a Manifold 3x4 affine matrix")
                placement = parent[:, :3] @ local
                placement[:, 3] += parent[:, 3]
                placements.append(placement)
        self._placements = (self._placements if also else ()) + tuple(placements)
        return self

    transform = transforms
    add = staticmethod(add)
    quality = staticmethod(quality)
    translation = staticmethod(translation)
    rotation = staticmethod(rotation)
    scaling = staticmethod(scaling)
    mirroring = staticmethod(mirroring)

    def move(self, offset, also=False):
        return self.transforms(translation(offset), also=also)

    def rotate(self, axis, degrees, about=O, *, also=False):
        return self.transforms(rotation(axis, degrees, about), also=also)

    def scale(self, factors, about=O, *, also=False):
        return self.transforms(scaling(factors, about), also=also)

    def mirror(self, normal=X, mid=O, *, also=False):
        return self.transforms(mirroring(normal, mid), also=also)

    def shear(self, a, b, c, offset=O, *, also=False):
        return self.transforms(basis(a, b, c, offset), also=also)

    def _combine(self, shape, operation):
        if isinstance(shape, Mani3D):
            shape = shape.part()
        copies = [shape.transform(matrix) for matrix in self._placements]
        tool = Manifold.batch_boolean(copies, OpType.Add)
        current = self._solid[0]
        if current is None:
            if operation != OpType.Subtract:
                self._solid[0] = tool
        else:
            self._solid[0] = Manifold.batch_boolean([current, tool], operation)
        return self

    def fuse(self, shape):
        return self._combine(shape, self._operation)

    def cut(self, shape):
        return self._combine(shape, OpType.Subtract)

    def common(self, shape):
        return self._combine(shape, OpType.Intersect)

    def box(self, a, b, c, mid=O):
        return self.fuse(Shapes.box(a, b, c, mid))

    def cyl(self, radius, axis, mid=O, *, toward=None, angle=360, segments=0):
        return self.fuse(Shapes.cyl(radius, axis, mid, toward=toward, angle=angle, segments=segments))

    def cone(self, r1, r2, axis, mid=O, *, toward=None, angle=360, segments=0):
        return self.fuse(Shapes.cone(r1, r2, axis, mid, toward=toward, angle=angle, segments=segments))

    def pipe(self, outer, inner, axis, mid=O, *, toward=None, angle=360, segments=0):
        return self.fuse(Shapes.pipe(outer, inner, axis, mid, toward=toward, angle=angle, segments=segments))

    def sphere(self, radius, mid=O, *, axis=Z, toward=None, angle=360, toward2=None, angle2=360,
               chord=False, segments=0):
        return self.fuse(Shapes.sphere(radius, mid, axis=axis, toward=toward, angle=angle,
                                      toward2=toward2, angle2=angle2, chord=chord, segments=segments))

    def torus(self, radius, tube, normal=Z, mid=O, *, toward=None, angle=360, toward2=None,
              angle2=360, chord=False, segments=0):
        return self.fuse(Shapes.torus(radius, tube, normal, mid, toward=toward, angle=angle,
                                     toward2=toward2, angle2=angle2, chord=chord, segments=segments))

    def wedge(self, a1, b1, c, a2, b2, mid=O):
        return self.fuse(Shapes.wedge(a1, b1, c, a2, b2, mid))

    def poly(self, vertices, faces):
        return self.fuse(Shapes.poly(vertices, faces))
