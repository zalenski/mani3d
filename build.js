import { bundleFile } from 'manifold-3d/lib/bundler';
import { evaluate, cleanup } from 'manifold-3d/lib/worker';
import { toArrayBuffer } from 'manifold-3d/lib/export-model';
import { to3dmodelSimple, fileForContentTypes, FileForRelThumbnail } from '@jscadui/3mf-export';
import { strToU8, zipSync } from 'fflate';
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { latestExportNumber } from './export.js';

export async function readExportNumber(directory, filename) {
    try {
        const files = await readdir(directory, { withFileTypes: true });
        return latestExportNumber(path.basename(filename), files.filter(file => file.isFile()).map(file => file.name));
    } catch (error) {
        if (error.code === 'ENOENT') {
            return 0;
        }
        throw error;
    }
}

export function runPython(entry, options, format) {
    const script = fileURLToPath(new URL('./build_model.py', import.meta.url));
    const child = spawn('python', ['-B', script, entry, format, JSON.stringify(options)], {
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    return new Promise((resolve, reject) => {
        const output = [];
        const errors = [];
        child.stdout.on('data', chunk => output.push(chunk));
        child.stderr.on('data', chunk => errors.push(chunk));
        child.on('error', reject);
        child.on('close', code => {
            if (code !== 0) {
                reject(new Error(Buffer.concat(errors).toString().trim() || 'Python build interrupted.'));
            } else {
                resolve(Buffer.concat(output));
            }
        });
    });
}

function named3mf(doc) {
    // Remove the glTF metre/Y-up wrapper. Its children are in CAD millimetres/Z-up.
    const nodes = doc.getRoot().listScenes()[0].listChildren()[0].listChildren();
    const flat = nodes.every(node => node.getName() && !node.listChildren().length
        && node.getMesh()?.getExtension('EXT_mesh_manifold'));
    if (!flat || !nodes.length) {
        return toArrayBuffer(doc, { extension: '3mf' });
    }
    return writePartMeshes(nodes);
}

function writePartMeshes(nodes) {
    // PrusaSlicer takes object names from meshes referenced by build items.
    const meshes = nodes.map((node, i) => {
        const mesh = node.getMesh();
        const primitive = mesh.getExtension('EXT_mesh_manifold');
        const triangles = mesh.listPrimitives()[0];
        const indices = (primitive ?? triangles).getIndices().getArray().slice();
        const seams = primitive?.getMergeIndices()?.getArray();
        if (seams) {
            const merged = primitive.getMergeValues().getArray();
            for (let j = 0; j < seams.length; j++) {
                indices[seams[j]] = merged[j];
            }
        }
        const name = node.getName().replaceAll('&', '&amp;').replaceAll('"', '&quot;')
            .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        return {
            id: String(i + 1), name, transform: node.getMatrix().map(n => n.toFixed(10)),
            vertices: triangles.getAttribute('POSITION').getArray(),
            indices,
        };
    });
    const modelPath = '3D/3dmodel.model';
    const relationships = new FileForRelThumbnail();
    relationships.add3dModel(modelPath);
    return zipSync({
        [modelPath]: strToU8(to3dmodelSimple(meshes, { title: 'Manifold model', application: 'ManifoldCAD' }, 9)),
        [relationships.name]: strToU8(relationships.content),
        [fileForContentTypes.name]: strToU8(fileForContentTypes.content),
    });
}

export async function buildModel(entry, options, format) {
    if (entry.endsWith('.py')) {
        const bytes = await runPython(entry, options, format);
        if (format === '3mf') {
            // The Python runner sends named meshes in CAD coordinates for printing.
            const doc = await new NodeIO().readBinary(bytes);
            return Buffer.from(writePartMeshes(doc.getRoot().listNodes().filter(node => node.getMesh())));
        }
        return bytes;
    }
    let code = await bundleFile(entry);
    if (Object.keys(options).length) {
        // The evaluator normally calls the bundle's default export with no arguments.
        // Bind the requested options while retaining ManifoldCAD's entry-file context.
        code += `
            {
                const build = module.exports.default;
                if (!Array.isArray(build?.partNames)) {
                    throw new Error("This model has no configurable parts or parameters.");
                }
                module.exports = { default: () => build(JSON.parse(${JSON.stringify(JSON.stringify(options))})) };
            }`;
    }
    try {
        const doc = await evaluate(code, { doNotBundle: true });
        const bytes = format === '3mf' ? await named3mf(doc) : await toArrayBuffer(doc, { extension: 'glb' });
        return Buffer.from(bytes);
    } finally {
        cleanup();
    }
}
