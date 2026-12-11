import '@google/model-viewer';
import { exportFilename, parseExportNumber } from './export.js';
import { inspection } from './inspection.js';

const viewer = document.querySelector('model-viewer');
const status = document.querySelector('output');
const panel = document.querySelector('aside');
const form = panel.querySelector('form');
const command = panel.querySelector('code');
const download = panel.querySelector('a[download]');
const copy = panel.querySelector('[data-copy]');
const exportNumber = panel.querySelector('[data-export-number]');
const exportError = panel.querySelector('[data-export-error]');
const exportPath = panel.querySelector('[data-export-path]');
const exportStatus = panel.querySelector('[data-export-status]');
const model = new URLSearchParams(location.search).get('model');
const projectResponse = await fetch('/project.json?' + requestQuery());
const { project, defaults, error } = await projectResponse.json();
if (!projectResponse.ok) {
    status.textContent = error;
    panel.hidden = false;
    throw new Error(error);
}
const filename = project.split('/').pop();
panel.querySelector('strong').textContent = filename;
viewer.alt = '3D model from ' + project;
document.title = project + ' · Manifold';
if (location.pathname === '/') {
    const initial = new URLSearchParams({ ...defaults, ...Object.fromEntries(new URLSearchParams(location.search)) });
    const url = new URL('view', location.href);
    url.search = initial.toString();
    history.replaceState(null, '', url);
}

function shellArg(value) {
    if (/^[\w./,=-]+$/.test(value)) {
        return value;
    }
    return "'" + value.replaceAll("'", "'\\''") + "'";
}

function options() {
    const query = new URLSearchParams(location.search);
    query.delete('model');
    return query;
}

function requestQuery(query) {
    const params = new URLSearchParams(query);
    if (model !== null) {
        params.set('model', model);
    }
    return params;
}

let exportCheck;
let altHeld = false;
let defaultExportParts;

async function checkExportFile(file, parts, number) {
    const previous = exportCheck?.file === file ? exportCheck : undefined;
    const check = { file, text: previous?.text ?? 'Checking out/…', pending: previous?.pending ?? true,
        exists: previous?.exists };
    exportCheck = check;
    try {
        const query = requestQuery({ number });
        if (parts !== null) {
            query.set('parts', parts);
        }
        const response = await fetch('/export-number.json?' + query);
        const { exists, error } = await response.json();
        if (!response.ok) {
            throw new Error(error);
        }
        check.exists = exists;
        check.text = exists ? 'File already exists. Hold Alt (Option on Mac) to add --overwrite.' : 'New file';
    } catch (error) {
        check.exists = undefined;
        check.text = 'Could not check the file. ' + error.message;
    }
    check.pending = false;
    if (exportCheck === check) {
        updateActions(options());
    }
}

function updateActions(query, recheck = false) {
    const parts = query.get('parts') ?? defaultExportParts;
    const exportQuery = new URLSearchParams(query);
    if (parts != null) {
        exportQuery.set('parts', parts);
    }
    const args = ['npm', 'run', 'export', '--', project];
    for (const [key, value] of exportQuery) {
        args.push('--' + key + '=' + value);
    }
    let number;
    if (exportNumber.validity.valid && exportNumber.value) {
        try {
            number = parseExportNumber(exportNumber.value);
        } catch {
            // An invalid revision disables both export actions below.
        }
    }
    if (number !== undefined) {
        args.push('--number=' + number);
    }
    const disabled = parts === undefined || parts === '' || number === undefined;
    const file = disabled ? undefined : exportFilename(filename, parts, number);
    if (disabled) {
        exportCheck = undefined;
    } else if (!panel.hidden && (recheck || exportCheck?.file !== file)) {
        checkExportFile(file, parts, number);
    }
    const check = exportCheck?.file === file ? exportCheck : undefined;
    if (check?.exists && altHeld) {
        args.push('--overwrite');
    }
    command.textContent = args.map(shellArg).join(' ');
    download.href = '/export.3mf?' + requestQuery(exportQuery);
    download.download = file ?? '';
    download.hidden = disabled;
    copy.disabled = disabled || Boolean(check?.pending);
    exportPath.hidden = disabled;
    exportPath.querySelector('samp').textContent = file ? 'out/' + file : '';
    exportStatus.hidden = !check;
    exportStatus.textContent = check?.exists && altHeld ? 'Overwrite enabled while Alt is held.' : check?.text ?? '';
}

function setAltHeld(held) {
    if (altHeld !== held) {
        altHeld = held;
        updateActions(options());
    }
}

let exportNumberEdited = false;
async function loadExportNumber() {
    if (exportNumberEdited) {
        updateActions(options(), true);
        return;
    }
    try {
        const response = await fetch('/export-number.json?' + requestQuery());
        const { latest, error } = await response.json();
        if (!response.ok) {
            throw new Error(error);
        }
        if (!exportNumberEdited) {
            exportNumber.value = Math.max(1, latest);
        }
        updateActions(options(), true);
        exportError.hidden = true;
    } catch (error) {
        exportError.textContent = error.message;
        exportError.hidden = false;
    }
}

exportNumber.oninput = () => {
    exportNumberEdited = true;
    updateActions(options());
};

function group(name) {
    const fields = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = name;
    fields.append(legend);
    return fields;
}

function control(fields, name, type) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = type;
    if (type === 'checkbox') {
        label.append(input, name);
    } else {
        label.append(name, input);
    }
    fields.append(label);
    return input;
}

let timer;
let revision = 0;
function changeOption(key, value, delay = 0) {
    const url = new URL(location.href);
    if (value === null) {
        url.searchParams.delete(key);
    } else {
        url.searchParams.set(key, value);
    }
    history.replaceState(null, '', url);
    updateActions(options());
    revision++;
    clearTimeout(timer);
    timer = setTimeout(refresh, delay);
}

function drawControls({ partNames = [], defaultParts = partNames, partOptions = [], defaults: settings = {}, quality = {} }) {
    const query = options();
    const fields = [];
    defaultExportParts = null;
    if (partNames.length) {
        const defaultsAreAll = defaultParts.length === partNames.length && defaultParts.every((name, i) => name === partNames[i]);
        defaultExportParts = defaultsAreAll ? 'all' : defaultParts.join(',');
        const parts = group('Parts');
        const raw = query.get('parts');
        const selected = raw === null ? defaultParts : raw === 'all' ? partNames : raw.split(',').map(s => s.trim());
        for (const name of partNames) {
            const input = control(parts, name, 'checkbox');
            input.value = name;
            input.checked = selected.includes(name);
            input.onchange = () => {
                const checked = [...parts.querySelectorAll(':checked')].map(el => el.value);
                changeOption('parts', checked.length === partNames.length ? 'all' : checked.join(','));
            };
        }
        fields.push(parts);
    }
    const qualityLabels = { 'quality-angle': 'Angle (°)', 'quality-length': 'Min edge (mm)' };
    for (const [title, values, labels] of [['Parameters', settings, {}], ['Circular quality', quality, qualityLabels]]) {
        if (!Object.keys(values).length) {
            continue;
        }
        const parameters = group(title);
        for (const [key, fallback] of Object.entries(values)) {
            const type = { number: 'number', string: 'text', boolean: 'checkbox' }[typeof fallback];
            const input = control(parameters, labels[key] ?? key, type);
            const value = query.get(key) ?? String(fallback);
            if (type === 'checkbox') {
                input.checked = value === 'true';
                input.onchange = () => {
                    if (partOptions.includes(key)) {
                        defaultExportParts = undefined;
                    }
                    changeOption(key, input.checked === fallback ? null : String(input.checked));
                    if (partOptions.includes(key)) {
                        loadControls(true);
                    }
                };
            } else {
                input.step = 'any';
                input.value = value;
                input.oninput = () => {
                    if (!input.validity.badInput) {
                        const raw = input.value;
                        changeOption(key, raw === '' || raw === String(fallback) ? null : raw, 180);
                    }
                };
                input.onblur = () => {
                    if (input.value === '') {
                        input.value = String(fallback);
                    }
                };
            }
        }
        fields.push(parameters);
    }
    form.replaceChildren(...fields);
    updateActions(query);
}

let schemaRequest = 0;
async function loadControls(reconcileParts = false) {
    const id = ++schemaRequest;
    try {
        const response = await fetch('/controls.json?' + requestQuery(options()));
        const schema = await response.json();
        if (!response.ok) {
            throw new Error(schema.error);
        }
        if (id === schemaRequest) {
            const raw = options().get('parts');
            if (reconcileParts && raw && raw !== 'all') {
                const names = raw.split(',').map(s => s.trim()).filter(name => schema.partNames.includes(name));
                if (names.join(',') !== raw) {
                    changeOption('parts', names.join(','));
                }
            }
            drawControls(schema);
        }
    } catch (error) {
        if (id === schemaRequest) {
            form.textContent = error.message;
            if (defaultExportParts === undefined) {
                defaultExportParts = null;
                updateActions(options());
            }
        }
    }
}

function openPanel() {
    if (panel.hidden) {
        panel.hidden = false;
        loadControls();
        loadExportNumber();
    }
}
function closePanel() {
    panel.hidden = true;
    viewer.focus();
}

function togglePanel() {
    if (panel.hidden) {
        openPanel();
    } else {
        closePanel();
    }
}

let cameraMoved = false;
const inspect = inspection(viewer, panel.querySelector('[data-section]'), () => { cameraMoved = true; });
let press;
viewer.addEventListener('pointerdown', event => {
    press = [event.clientX, event.clientY];
});
viewer.addEventListener('click', event => {
    if (press && Math.hypot(event.clientX - press[0], event.clientY - press[1]) < 4
        && !inspect.pick(event.clientX, event.clientY)) {
        togglePanel();
    }
});
window.addEventListener('keydown', event => {
    setAltHeld(event.altKey);
    if (!panel.hidden && event.key === 'Escape') {
        closePanel();
    } else if (event.key.toLowerCase() === 'p' && !event.ctrlKey && !event.metaKey && !event.altKey
        && !event.target.matches('input, textarea, [contenteditable]')) {
        event.preventDefault();
        togglePanel();
    }
});
window.addEventListener('keyup', event => setAltHeld(event.altKey));
window.addEventListener('blur', () => setAltHeld(false));
function refreshExportStatus() {
    if (!panel.hidden) {
        loadExportNumber();
    }
}
window.addEventListener('focus', refreshExportStatus);
import.meta.hot.on('exports-changed', refreshExportStatus);
form.onsubmit = event => event.preventDefault();
panel.querySelector('[data-close]').onclick = closePanel;
const recheckCopyDestination = () => updateActions(options(), true);
copy.addEventListener('pointerenter', recheckCopyDestination);
copy.addEventListener('focus', recheckCopyDestination);
copy.onclick = async event => {
    setAltHeld(event.altKey);
    try {
        await navigator.clipboard.writeText(command.textContent);
    } catch {
        const range = document.createRange();
        range.selectNodeContents(command);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
    }
};

let viewedParts;
let savedSection = 0;
let savedCamera;
viewer.addEventListener('load', () => {
    if (savedCamera) {
        inspect.restoreCamera(savedCamera);
    }
    inspect.setSection(savedSection);
});
viewer.addEventListener('camera-change', event => {
    if (event.detail.source === 'user-interaction') {
        cameraMoved = true;
    }
});

function replaceModel(src, parts) {
    const previous = viewer.getAttribute('src');
    if (!src || parts !== viewedParts) {
        savedCamera = undefined;
        savedSection = 0;
        cameraMoved = false;
    } else if (viewer.loaded) {
        savedCamera = cameraMoved ? inspect.saveCamera() : undefined;
        savedSection = inspect.fraction;
    }
    inspect.setSection(0);
    viewedParts = parts;
    if (src) {
        viewer.src = src;
    } else {
        viewer.removeAttribute('src');
    }
    if (previous) {
        URL.revokeObjectURL(previous);
    }
}

async function refresh() {
    const requested = ++revision;
    const query = options();
    updateActions(query);
    if (query.get('parts') === '') {
        replaceModel(null);
        status.textContent = 'Select a part to preview.';
        return;
    }
    status.textContent = 'Building model…';
    try {
        const response = await fetch('/preview.glb?' + requestQuery(query));
        if (!response.ok) {
            throw new Error(await response.text());
        }
        const model = await response.blob();
        if (requested === revision) {
            replaceModel(URL.createObjectURL(model), query.get('parts'));
            status.textContent = '';
        }
    } catch (error) {
        if (requested === revision) {
            status.textContent = error.message;
        }
    }
}

function reload() {
    clearTimeout(timer);
    if (!panel.hidden) {
        loadControls();
    }
    refresh();
}
window.addEventListener('popstate', reload);
import.meta.hot.on('model-changed', reload);
refresh();
