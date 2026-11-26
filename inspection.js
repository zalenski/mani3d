// model-viewer owns the camera, orbit controls and render loop. Its Three.js
// scene lets the inspection tools use the same geometry and gold material.
import { $scene } from '@google/model-viewer/lib/model-viewer-base.js';
import { $controls } from '@google/model-viewer/lib/features/controls.js';
import { DoubleSide, MathUtils, Matrix4, Raycaster, Vector3 } from 'three';

function depthRange(scene) {
    const view = new Matrix4();
    let front = Infinity;
    let back = -Infinity;
    scene.model.traverseVisible(mesh => {
        if (!mesh.isMesh) {
            return;
        }
        const p = mesh.geometry.attributes.position;
        const e = view.multiplyMatrices(scene.camera.matrixWorldInverse, mesh.matrixWorld).elements;
        for (let i = 0; i < p.count; i++) {
            const depth = -(e[2]*p.getX(i) + e[6]*p.getY(i) + e[10]*p.getZ(i) + e[14]);
            front = Math.min(front, depth);
            back = Math.max(back, depth);
        }
    });
    return [front, back];
}

function sectionMaterial(original) {
    const material = original.clone();
    material.side = DoubleSide;
    // For a closed solid, a back face is the first visible surface exactly
    // where the near plane passes through material. Holes keep their depth.
    material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
            'if (!gl_FrontFacing) { outgoingLight = vec3(0.95, 0.34, 0.055); }\n#include <opaque_fragment>');
    };
    return material;
}

export function inspection(viewer, slider, onZoom) {
    const scene = viewer[$scene];
    const controls = viewer[$controls];
    const camera = scene.camera;
    const raycaster = new Raycaster();
    const originalMaterials = new Map();
    const sectionMaterials = new Map();
    let fraction = 0;
    let cutDepth = 0;

    function setSection(value) {
        fraction = MathUtils.clamp(value, 0, 1);
        slider.value = String(fraction);
        if (fraction > 0 && !originalMaterials.size && scene.model) {
            const forSection = material => {
                if (!sectionMaterials.has(material)) {
                    sectionMaterials.set(material, sectionMaterial(material));
                }
                return sectionMaterials.get(material);
            };
            scene.model.traverseVisible(mesh => {
                if (mesh.isMesh) {
                    originalMaterials.set(mesh, mesh.material);
                    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(forSection) : forSection(mesh.material);
                }
            });
        } else if (fraction === 0) {
            for (const [mesh, material] of originalMaterials) {
                mesh.material = material;
            }
            for (const material of sectionMaterials.values()) {
                material.dispose();
            }
            originalMaterials.clear();
            sectionMaterials.clear();
            cutDepth = 0;
        }
        scene.queueRender();
    }

    // Change the near plane only for this draw. Framing, picking and the
    // viewer's own projection updates can still use the ordinary camera.
    let ordinaryNear;
    scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
        if (drawCamera === camera && fraction > 0 && scene.model) {
            const [front, back] = depthRange(scene);
            ordinaryNear = camera.near;
            cutDepth = MathUtils.lerp(front, back, fraction);
            if (fraction === 1) {
                cutDepth += (back - front)*1e-5;
            }
            camera.near = MathUtils.clamp(cutDepth, ordinaryNear, camera.far*0.99999);
            camera.updateProjectionMatrix();
        }
    };
    scene.onAfterRender = () => {
        if (ordinaryNear !== undefined) {
            camera.near = ordinaryNear;
            camera.updateProjectionMatrix();
            ordinaryNear = undefined;
        }
    };

    function pick(x, y) {
        camera.updateMatrixWorld();
        raycaster.setFromCamera(scene.getNDC(x, y), camera);
        const forward = camera.getWorldDirection(new Vector3());
        const cosine = forward.dot(raycaster.ray.direction);
        raycaster.near = Math.max(camera.near, cutDepth)/cosine;
        const hit = scene.model && raycaster.intersectObject(scene.model).find(hit => hit.object.visible);
        if (hit && fraction > 0) {
            const localRay = raycaster.ray.direction.clone().transformDirection(hit.object.matrixWorld.clone().invert());
            if (hit.face.normal.dot(localRay) > 0) {
                return raycaster.ray.at(raycaster.near, new Vector3());
            }
        }
        return hit?.point;
    }

    function zoom(x, y, delta) {
        const tangent = Math.tan(MathUtils.degToRad(camera.fov/2));
        const maxFov = viewer.getMaximumFieldOfView();
        const nextFov = MathUtils.clamp(MathUtils.radToDeg(2*Math.atan(tangent*Math.exp(delta*0.002))),
            viewer.getMinimumFieldOfView(), maxFov);
        const nextTangent = Math.tan(MathUtils.degToRad(nextFov/2));
        const scale = nextTangent/tangent;
        const forward = camera.getWorldDirection(new Vector3());
        const { radius } = controls.getCameraSpherical();
        const underPointer = pick(x, y);
        const depth = underPointer ? forward.dot(underPointer.clone().sub(camera.position)) : radius;
        const point = underPointer ?? raycaster.ray.at(depth/forward.dot(raycaster.ray.direction), new Vector3());
        // Move laterally just enough to keep this point under the same pixel.
        const shift = point.clone().sub(camera.position).addScaledVector(forward, -depth).multiplyScalar(1-scale);
        // When zooming in, bring the orbit pivot toward the feature as well.
        const newRadius = MathUtils.clamp(radius + (depth-radius)*Math.max(0, 1-scale),
            controls.options.minimumRadius, controls.options.maximumRadius);
        shift.addScaledVector(forward, newRadius-radius);
        // The orbit pivot is the world origin in model-viewer's scene.
        const target = scene.target.worldToLocal(shift);
        // Ease the pivot and section back over the last fifth of the visible span.
        // Apply only this wheel step's share.
        const widest = Math.tan(MathUtils.degToRad(maxFov/2));
        const start = 0.8*widest;
        if (delta > 0 && nextTangent > start) {
            const remaining = span => MathUtils.smoothstep(widest - span, 0, widest - start);
            const keep = nextFov === maxFov ? 0 : remaining(nextTangent)/remaining(tangent);
            target.lerpVectors(scene.boundingBox.getCenter(new Vector3()), target, keep);
            if (fraction > 0) {
                setSection(fraction*keep);
            }
        }
        scene.setTarget(target.x, target.y, target.z);
        controls.setOrbit(undefined, undefined, newRadius);
        controls.setFieldOfView(nextFov);
        scene.jumpToGoal();
        controls.jumpToGoal();
        camera.updateMatrixWorld();
        scene.queueRender();
        onZoom();
    }

    viewer.addEventListener('wheel', event => {
        if (!viewer.loaded || !scene.model) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewer.clientHeight : 1;
        // Some browsers turn Shift + vertical wheel into a horizontal delta.
        const delta = MathUtils.clamp((event.deltaY || event.deltaX)*unit, -300, 300);
        if (event.shiftKey) {
            setSection(fraction - delta/2000);
        } else {
            zoom(event.clientX, event.clientY, delta);
        }
    }, { capture: true, passive: false });

    slider.oninput = () => setSection(Number(slider.value));
    function saveCamera() {
        return { orbit: controls.getCameraSpherical(), target: scene.getDynamicTarget(), fov: camera.fov };
    }
    function restoreCamera({ orbit, target, fov }) {
        controls.setOrbit(orbit.theta, orbit.phi, orbit.radius);
        controls.setFieldOfView(fov);
        scene.setTarget(target.x, target.y, target.z);
        viewer.jumpCameraToGoal();
    }
    return { pick, setSection, saveCamera, restoreCamera, get fraction() { return fraction; } };
}
