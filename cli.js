import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildModel } from './build.js';
import { exportFilename } from './export.js';

async function main() {
    const [command, ...args] = process.argv.slice(2);
    if (args.includes('--help')) {
        console.log('npm run dev -- [model.py|model.ts] [--parts a,b] [--key value] [--port 5173]\n' +
            'npm run export -- [model.py|model.ts] [--parts a,b] [--key value] [--out model.3mf]');
        return;
    }
    const flags = Object.create(null);
    for (const arg of args) {
        if (arg.startsWith('--')) {
            const key = arg.slice(2).split('=')[0];
            if (!/^[a-zA-Z][\w-]*$/.test(key)) {
                throw new Error(`Invalid option: ${arg}`);
            }
            flags[key] = { type: 'string' };
        }
    }
    const { positionals, values } = parseArgs({ args, options: flags, allowPositionals: true });
    if (positionals.length > 1) {
        throw new Error('Pass one project file. Use --key value for settings.');
    }
    const project = positionals[0] ?? (command === 'export' ? 'main.ts' : undefined);
    if (project) {
        await access(project);
    }
    const { out, port, host, ...options } = values;
    if (command === 'export') {
        if (port || host) {
            throw new Error('--port and --host are preview options.');
        }
        const destination = out ?? path.join('out', exportFilename(path.basename(project), options.parts));
        if (path.extname(destination).toLowerCase() !== '.3mf') {
            throw new Error('Choose a .3mf output file.');
        }
        const bytes = await buildModel(path.resolve(project), options, '3mf');
        await mkdir(path.dirname(destination), { recursive: true });
        const temp = destination + '.' + randomUUID() + '.tmp';
        try {
            await writeFile(temp, bytes, { flag: 'wx' });
            await rename(temp, destination);
        } finally {
            await rm(temp, { force: true });
        }
        console.log(destination);
        return;
    }
    if (out !== undefined) {
        throw new Error('--out is an export option.');
    }
    if (port !== undefined && (!/^\d+$/.test(port) || Number(port) > 65535)) {
        throw new Error('--port must be an integer between 0 and 65535.');
    }
    const { createServer } = await import('vite');
    const { previewPlugin } = await import('./vite.config.js');
    const server = await createServer({
        configFile: false,
        plugins: [previewPlugin(project, options)],
        server: { host, port: port === undefined ? undefined : Number(port) },
    });
    try {
        await server.listen();
    } catch (error) {
        await server.close();
        throw error;
    }
    server.printUrls();
    server.bindCLIShortcuts({ print: true });
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
