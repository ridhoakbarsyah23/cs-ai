const fs = require('fs');
const path = require('path');

const indexFile = path.join(__dirname, 'index.js');
const targetFile = path.join(__dirname, 'src', 'closingHandler.js');

const lines = fs.readFileSync(indexFile, 'utf8').split('\n');
let insideSection = false;
const sectionLines = [];
const newIndexLines = [];
let extractedFunctions = [];

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (line.includes('// 6. CLOSINGAN HANDLER')) {
    insideSection = true;
    newIndexLines.push('// 6. CLOSINGAN HANDLER (Moved to src/closingHandler.js)');
    continue;
  }
  if (line.includes('// 7. ORDER FLOW')) {
    insideSection = false;
    newIndexLines.push('// --- EXPORTS TO INJECT HERE CLOSING ---');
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
const intentDetection = require('./intentDetection');
const { ${Array.from(new Set(fs.readFileSync(path.join(__dirname, 'src', 'intentDetection.js'), 'utf8').match(/module\.exports = {([^}]+)}/)[1].split(',').map(s=>s.trim()).filter(Boolean))).join(', ')} } = intentDetection;

` + sectionLines.join('\n') + `\n\nmodule.exports = {\n  ${extractedFunctions.join(',\n  ')}\n};\n`;

fs.writeFileSync(targetFile, fileContent);

const requireStatement = `const {\n  ${extractedFunctions.join(',\n  ')}\n} = require('./src/closingHandler');`;
const finalIndexContent = newIndexLines.join('\n').replace('// --- EXPORTS TO INJECT HERE CLOSING ---', requireStatement);

fs.writeFileSync(indexFile, finalIndexContent);

console.log('Extracted ' + extractedFunctions.length + ' functions to src/closingHandler.js');
