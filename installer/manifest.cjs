const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'dist', 'win-unpacked');

function removalCommands(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join('\\');
      if (/["$\r\n]/.test(relative)) throw new Error('Unsupported installer path: ' + relative);
      const target = '"$INSTDIR\\' + relative + '"';
      return entry.isDirectory() ? [...removalCommands(absolute), 'RMDir ' + target] : ['Delete ' + target];
    });
}

fs.writeFileSync(path.join(__dirname, 'remove-package.nsh'), removalCommands(root).join('\n') + '\n');
