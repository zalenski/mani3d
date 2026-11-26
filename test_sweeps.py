import math
import unittest

import numpy as np
from manifold3d import CrossSection, Error, Manifold
from mani3d import Mani3D, Shapes, X, Y, Z


class SweepTests(unittest.TestCase):
    def test_full_shapes_use_original_meshes(self):
        circle = CrossSection.circle(2, 24).translate((10, 0))
        for shape, original in [
            (Shapes.sphere(3, angle=360, chord=True, segments=24), Manifold.sphere(3, 24)),
            (Shapes.torus(10, 2, angle2=360, chord=True, segments=24), circle.revolve(24)),
        ]:
            a, b = shape.to_mesh(), original.to_mesh()
            np.testing.assert_array_equal(a.vert_properties, b.vert_properties)
            np.testing.assert_array_equal(a.tri_verts, b.tri_verts)

    def test_sweep_width_and_placement(self):
        for name, args in [('cyl', (3, 2*X)), ('cone', (0, 3, 2*X)),
                           ('cone', (3, 0, 2*X)), ('pipe', (3, 1, 2*X))]:
            full = getattr(Shapes, name)(*args, segments=72)
            for angle in (90, 270):
                shape = getattr(Mani3D(), name)(*args, mid=7*Z, toward=Y+Z, angle=angle,
                                               segments=72).part()
                self.assertEqual(shape.status(), Error.NoError)
                self.assertAlmostEqual(shape.volume(), full.volume()*angle/360)
                if angle == 90:
                    np.testing.assert_allclose(shape.bounding_box(), (-1, 0, 7, 1, 3, 10), atol=1e-8)

    def test_torus_profile_chord_and_sector(self):
        for angle2 in (60, 270):
            args = dict(toward=Y, angle=90, toward2=Z, angle2=angle2, segments=144)
            sector = Shapes.torus(10, 2, **args)
            segment = Mani3D().torus(10, 2, chord=True, **args).part()
            # An upward-facing profile is radially symmetric about the centerline.
            arc = math.radians(angle2)
            for shape, area in [(sector, 2*arc), (segment, 2*(arc-math.sin(arc)))]:
                self.assertEqual(shape.status(), Error.NoError)
                self.assertTrue(math.isclose(shape.volume(), 5*math.pi*area, rel_tol=0.003))
            self.assertAlmostEqual(segment.bounding_box()[2], 2*math.cos(arc/2), places=7)

    def test_spherical_cap_and_sector(self):
        radius = 8
        args = dict(axis=Y, toward=Z, angle=90, toward2=Y, angle2=60, segments=144)
        cap = Mani3D().sphere(radius, chord=True, **args).part()
        sector = Shapes.sphere(radius, **args)
        base = radius*math.cos(math.pi/6)
        height = radius-base
        self.assertAlmostEqual(cap.bounding_box()[1], base, places=7)
        self.assertAlmostEqual(sector.bounding_box()[1], 0)
        self.assertTrue(math.isclose(cap.volume(), math.pi*height**2*(radius-height/3)/4,
                                     rel_tol=0.01))
        self.assertTrue(math.isclose(sector.volume(), 2*math.pi*radius**2*height/12,
                                     rel_tol=0.01))

    def test_degenerate_directions_and_small_sweep(self):
        with self.assertRaises(ValueError):
            Shapes.cyl(3, X+Y, angle=90, toward=2*(X+Y))
        with self.assertRaises(ValueError):
            Shapes.torus(10, 2, toward=X, toward2=Y, angle2=90)
        shape = Shapes.torus(10, 2, angle=1, segments=12)
        self.assertEqual(shape.status(), Error.NoError)
        self.assertGreater(shape.volume(), 0)
