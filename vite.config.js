import path from 'node:path';
import { buildModel, runPython } from './build.js';

export function previewPlugin(project, defaults) {
    const entry = path.resolve(project);
    return {
        name: 'manifold-preview',
        configureServer(server) {
            // Serialize builds because ManifoldCAD shares its geometry context.
            let previous = Promise.resolve();
            let cached;
            server.middlewares.use('/project.json', (_request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.end(JSON.stringify({ project, defaults }));
            });
            server.middlewares.use('/controls.json', async (request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.setHeader('Cache-Control', 'no-store');
                try {
                    if (entry.endsWith('.py')) {
                        const options = Object.fromEntries(new URL(request.url, 'http://localhost').searchParams);
                        response.end(await runPython(entry, options, 'describe'));
                    } else {
                        const { default: model } = await server.ssrLoadModule(entry);
                        response.end(JSON.stringify({ partNames: model?.partNames, defaults: model?.defaults }));
                    }
                } catch (error) {
                    response.statusCode = 500;
                    response.end(JSON.stringify({ error: error.message }));
                }
            });
            function serveModel(format) {
                return async (request, response) => {
                    const query = new URL(request.url, 'http://localhost').searchParams;
                    const options = Object.fromEntries(query);
                    const key = JSON.stringify([format, options]);
                    if (cached?.key !== key) {
                        const result = previous.then(() => buildModel(entry, options, format));
                        previous = result.catch(() => {});
                        cached = { key, result };
                    }
                    response.setHeader('Cache-Control', 'no-store');
                    try {
                        const bytes = await cached.result;
                        response.setHeader('Content-Type', format === '3mf' ? 'model/3mf' : 'model/gltf-binary');
                        response.end(bytes);
                    } catch (error) {
                        response.statusCode = 400;
                        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
                        response.end(error.message);
                    }
                };
            }
            server.middlewares.use('/preview.glb', serveModel('glb'));
            server.middlewares.use('/export.3mf', serveModel('3mf'));
            server.watcher.on('all', (event, file) => {
                if (['add', 'change', 'unlink'].includes(event) && /\.(?:[cm]?[jt]s|py)$/.test(file)) {
                    cached = undefined;
                    server.ws.send({ type: 'custom', event: 'model-changed' });
                }
            });
        },
    };
}

export default { plugins: [previewPlugin('main.ts', {})] };
