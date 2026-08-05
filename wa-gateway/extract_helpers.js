const fs = require('fs');
const path = require('path');

const indexFile = path.join(__dirname, 'index.js');
const helpersFile = path.join(__dirname, 'src', 'helpers.js');

const lines = fs.readFileSync(indexFile, 'utf8').split('\n');
let insideHelpers = false;
const helpersLines = [];
const newIndexLines = [];
let helperFunctions = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (line.includes('// 4. HELPERS')) {
    insideHelpers = true;
    newIndexLines.push('// 4. HELPERS (Moved to src/helpers.js)');
    continue;
  }
  if (line.includes('// 5. INTENT DETECTION')) {
    insideHelpers = false;
    newIndexLines.push('// --- EXPORTS TO INJECT HERE ---');
    newIndexLines.push(line);
    continue;
  }
  if (insideHelpers) {
    helpersLines.push(line);
    const match = line.match(/^async function ([a-zA-Z0-9_]+)\(/) || line.match(/^function ([a-zA-Z0-9_]+)\(/);
    if (match) {
      helperFunctions.push(match[1]);
    }
  } else {
    newIndexLines.push(line);
  }
}

const helpersContent = `const config = require('./config');
const { log, summarizeBaileysError, statusName } = require('./logger');

` + helpersLines.join('\n') + `\n\nmodule.exports = {\n  ${helperFunctions.join(',\n  ')}\n};\n`;

fs.writeFileSync(helpersFile, helpersContent);

const requireStatement = `const {\n  ${helperFunctions.join(',\n  ')}\n} = require('./src/helpers');`;
const finalIndexContent = newIndexLines.join('\n').replace('// --- EXPORTS TO INJECT HERE ---', requireStatement);

fs.writeFileSync(indexFile, finalIndexContent);

console.log('Extracted ' + helperFunctions.length + ' functions to src/helpers.js');
