const fs = require('fs');
const path = require('path');

const indexFile = path.join(__dirname, 'index.js');
const intentFile = path.join(__dirname, 'src', 'intentDetection.js');

const lines = fs.readFileSync(indexFile, 'utf8').split('\n');
let insideSection = false;
const sectionLines = [];
const newIndexLines = [];
let extractedFunctions = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (line.includes('// 5. INTENT DETECTION')) {
    insideSection = true;
    newIndexLines.push('// 5. INTENT DETECTION (Moved to src/intentDetection.js)');
    continue;
  }
  if (line.includes('// 6. CLOSINGAN HANDLER')) {
    insideSection = false;
    newIndexLines.push('// --- EXPORTS TO INJECT HERE INTENT ---');
    newIndexLines.push(line);
    continue;
  }
  if (insideSection) {
    sectionLines.push(line);
    const match = line.match(/^async function ([a-zA-Z0-9_]+)\(/) || line.match(/^function ([a-zA-Z0-9_]+)\(/);
    if (match) {
      extractedFunctions.push(match[1]);
    }
  } else {
    newIndexLines.push(line);
  }
}

const fileContent = `const config = require('./config');
const { log, summarizeBaileysError, statusName } = require('./logger');
const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ADMIN_URL, AI_URL, MAX_HISTORY, axiosConfig } = config;
const helpers = require('./helpers');
const { ${Array.from(new Set(fs.readFileSync(path.join(__dirname, 'src', 'helpers.js'), 'utf8').match(/module\.exports = {([^}]+)}/)[1].split(',').map(s=>s.trim()).filter(Boolean))).join(', ')} } = helpers;

` + sectionLines.join('\n') + `\n\nmodule.exports = {\n  ${extractedFunctions.join(',\n  ')}\n};\n`;

fs.writeFileSync(intentFile, fileContent);

const requireStatement = `const {\n  ${extractedFunctions.join(',\n  ')}\n} = require('./src/intentDetection');`;
const finalIndexContent = newIndexLines.join('\n').replace('// --- EXPORTS TO INJECT HERE INTENT ---', requireStatement);

fs.writeFileSync(indexFile, finalIndexContent);

console.log('Extracted ' + extractedFunctions.length + ' functions to src/intentDetection.js');
