import { GLTFNode, Manifold } from 'manifold-3d/manifoldCAD';

type Settings = Record<string, number | string | boolean>;
type Options = Record<string, string>;

export function defineProject<T extends Settings>(
    defaults: T,
    parts: Record<string, (settings: T, selection: readonly string[]) => Manifold>,
) {
    function build(options: Options = {}) {
        const settings: Settings = { ...defaults };
        for (const [key, raw] of Object.entries(options)) {
            if (key === 'parts') {
                continue;
            }
            if (!Object.hasOwn(defaults, key)) {
                throw new Error(`Unknown parameter "${key}". Options: ${Object.keys(defaults).join(', ')}`);
            }
            switch (typeof defaults[key]) {
                case 'number':
                    if (!raw.trim() || !Number.isFinite(Number(raw))) {
                        throw new Error(`${key} must be a finite number.`);
                    }
                    settings[key] = Number(raw);
                    break;
                case 'boolean':
                    if (raw !== 'true' && raw !== 'false') {
                        throw new Error(`${key} must be true or false.`);
                    }
                    settings[key] = raw === 'true';
                    break;
                default:
                    settings[key] = raw;
            }
        }
        const names = options.parts === undefined || options.parts === 'all'
            ? Object.keys(parts) : [...new Set(options.parts.split(',').map(name => name.trim()))];
        for (const name of names) {
            if (!Object.hasOwn(parts, name)) {
                throw new Error(`Unknown part "${name}". Choose from: ${Object.keys(parts).join(', ')}`);
            }
        }
        return names.map(name => {
            const node = new GLTFNode();
            node.name = name;
            node.manifold = parts[name](settings as T, names);
            return node;
        });
    }
    return Object.assign(build, { partNames: Object.keys(parts), defaults });
}
