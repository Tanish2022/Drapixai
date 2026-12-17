const fs = require('node:fs');
const path = require('node:path');

function checkPublicAssets(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const name = entry.name;
    if (entry.isSymbolicLink() || (name.startsWith('.') && !(entry.isDirectory() && name === '.well-known')) ||
        /(?:\.(?:env|pem|key|p12|pfx|bak|sql|sqlite3?)$|^id_(?:rsa|ed25519)$)/i.test(name)) {
      throw new Error('Private or linked file in public assets: ' + name);
    }
    if (entry.isDirectory()) checkPublicAssets(path.join(directory, name));
  }
}

function checkPublicEnvironment(environment) {
  if (['DEBUG', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NEXTAUTH_DEBUG'].some(name => environment[name] && environment[name] !== '0' && environment[name] !== 'false')) {
    throw new Error('Disable verbose debug flags before building or running the production web application.');
  }
  for (const name of Object.keys(environment)) {
    if (name.startsWith('NEXT_PUBLIC_') && /(?:SECRET|PASSWORD|TOKEN|CREDENTIAL|API_KEY|PRIVATE_KEY|DATABASE_URL)/.test(name)) {
      throw new Error('Private configuration has a browser-visible name: ' + name);
    }
  }
}

module.exports = { checkPublicAssets, checkPublicEnvironment };
