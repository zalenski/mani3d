function modelStem(filename) {
    const extension = filename.lastIndexOf('.');
    return extension > 0 ? filename.slice(0, extension) : filename;
}

export function parseExportNumber(value) {
    const number = Number(value);
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number)) {
        throw new Error('--number must be a positive whole number.');
    }
    return number;
}

export function latestExportNumber(filename, files) {
    const prefix = modelStem(filename) + '-r';
    let latest = 0;
    for (const file of files) {
        if (file.startsWith(prefix)) {
            const match = /^([1-9]\d*)(?:-.+)?\.3mf$/i.exec(file.slice(prefix.length));
            if (match && Number.isSafeInteger(Number(match[1]))) {
                latest = Math.max(latest, Number(match[1]));
            }
        }
    }
    return latest;
}

export function exportFilename(filename, parts, number) {
    const selected = new Set((parts ?? '').split(',').map(name => name.trim()).filter(Boolean));
    const suffix = [...selected].map(name => '-' + name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')).join('');
    const revision = number === undefined ? '' : '-r' + number;
    return modelStem(filename) + revision + suffix + '.3mf';
}
