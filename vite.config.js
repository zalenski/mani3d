import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { buildModel, readExportNumber, runPython } from './build.js';
import { exportFilename, parseExportNumber } from './export.js';

async function pythonFiles(root, directory = '') {
    const entries = await readdir(path.join(root, directory), { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
        const name = path.posix.join(directory, entry.name);
        if (entry.isFile() && name.endsWith('.py')) {
            files.push(name);
        } else if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
            files.push(...await pythonFiles(root, name));
        }
    }
    return files;
}

export function previewPlugin(project, defaults = {}) {
    return {
        name: 'manifold-preview',
        configureServer(server) {
            const root = server.config.root;
            const out = path.join(root, 'out');
            let models;
            function listModels() {
                models ??= pythonFiles(root).then(files => files.sort((a, b) => a.localeCompare(b))).catch(error => {
                    models = undefined;
                    throw error;
                });
                return models;
            }
            async function selection(request) {
                const query = new URL(request.url, 'http://localhost').searchParams;
                const model = query.get('model');
                query.delete('model');
                if (model !== null && !(await listModels()).includes(model)) {
                    throw new Error(`Unknown model: ${model}`);
                }
                const name = model ?? project;
                if (!name) {
                    throw new Error('Choose a model first.');
                }
                return { name, entry: path.resolve(root, name), options: Object.fromEntries(query),
                    defaults: model === null ? defaults : {} };
            }
            server.middlewares.use((request, _response, next) => {
                const url = new URL(request.url, 'http://localhost');
                if (!project && (url.pathname === '/' || url.pathname === '/view') && !url.searchParams.has('model')) {
                    request.url = '/models.html';
                }
                next();
            });
            // Serialize builds because ManifoldCAD shares its geometry context.
            let previous = Promise.resolve();
            let cached;
            server.middlewares.use('/models.json', async (_request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.setHeader('Cache-Control', 'no-store');
                try {
                    response.end(JSON.stringify(await listModels()));
                } catch (error) {
                    response.statusCode = 500;
                    response.end(JSON.stringify({ error: error.message }));
                }
            });
            server.middlewares.use('/project.json', async (request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.setHeader('Cache-Control', 'no-store');
                try {
                    const selected = await selection(request);
                    response.end(JSON.stringify({ project: selected.name, defaults: selected.defaults }));
                } catch (error) {
                    response.statusCode = 404;
                    response.end(JSON.stringify({ error: error.message }));
                }
            });
            server.middlewares.use('/controls.json', async (request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.setHeader('Cache-Control', 'no-store');
                try {
                    const { entry, options } = await selection(request);
                    if (entry.endsWith('.py')) {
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
            server.middlewares.use('/export-number.json', async (request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.setHeader('Cache-Control', 'no-store');
                try {
                    const { entry, options } = await selection(request);
                    if (options.number === undefined) {
                        response.end(JSON.stringify({ latest: await readExportNumber(out, entry) }));
                    } else {
                        const number = parseExportNumber(options.number);
                        const filename = exportFilename(path.basename(entry), options.parts, number);
                        const file = await lstat(path.join(out, filename)).catch(error => {
                            if (error.code !== 'ENOENT') {
                                throw error;
                            }
                        });
                        response.end(JSON.stringify({ exists: file !== undefined }));
                    }
                } catch (error) {
                    response.statusCode = 400;
                    response.end(JSON.stringify({ error: error.message }));
                }
            });
            function serveModel(format) {
                return async (request, response) => {
                    response.setHeader('Cache-Control', 'no-store');
                    try {
                        const { entry, options } = await selection(request);
                        const key = JSON.stringify([entry, format, options]);
                        if (cached?.key !== key) {
                            const result = previous.then(() => buildModel(entry, options, format));
                            previous = result.catch(() => {});
                            cached = { key, result };
                        }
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
                if ((event === 'add' || event === 'unlink') && path.dirname(file) === out && /\.3mf$/i.test(file)) {
                    server.ws.send({ type: 'custom', event: 'exports-changed' });
                }
                if (event === 'add' || event === 'unlink' || event === 'addDir' || event === 'unlinkDir') {
                    models = undefined;
                }
                if (['add', 'change', 'unlink'].includes(event) && /\.(?:[cm]?[jt]s|py)$/.test(file)) {
                    cached = undefined;
                    server.ws.send({ type: 'custom', event: 'model-changed' });
                }
            });
        },
    };
}

export default { plugins: [previewPlugin()] };
