import { Manifold } from 'manifold-3d/manifoldCAD';

export function cutSphereFromCube(side: number, radius: number, segments: number) {
    const cube = Manifold.cube([side, side, side], true);
    const sphere = Manifold.sphere(radius, segments);
    return cube.subtract(sphere);
}
