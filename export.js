export function exportFilename(filename, parts) {
    const extension = filename.lastIndexOf('.');
    const stem = extension > 0 ? filename.slice(0, extension) : filename;
    const selected = new Set((parts ?? '').split(',').map(name => name.trim()).filter(Boolean));
    const suffix = [...selected].map(name => '-' + name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')).join('');
    return stem + suffix + '.3mf';
}
