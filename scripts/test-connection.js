/**
 * Test APIVALE Gateway Connection
 * Usage:
 *   cp .env.example .env
 *   # Set APIVALE_API_KEY in .env (or pass APIVALE_API_KEY=... in the environment)
 *   node scripts/test-connection.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const PLACEHOLDER_KEYS = new Set([
  '',
  'sk-your-apivale-api-key-here',
  'sk-your-key-here',
]);

const LOOPBACK_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
]);

/**
 * Load key=value pairs from a single .env file.
 */
function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const loaded = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    loaded[key] = val;
  }
  return loaded;
}

// Read only one configuration source: an explicitly chosen APIVALE_ENV_FILE,
// or the template's own .env by default (never an unrelated cwd's .env).
const explicitEnvFile = process.env.APIVALE_ENV_FILE ? process.env.APIVALE_ENV_FILE.trim() : '';
if (explicitEnvFile && !fs.existsSync(explicitEnvFile)) {
  console.error(`[Aborted] Specified APIVALE_ENV_FILE does not exist: ${explicitEnvFile}`);
  process.exit(1);
}
const envFilePath = explicitEnvFile
  ? path.resolve(explicitEnvFile)
  : path.resolve(__dirname, '..', '.env');
const fileEnv = loadDotEnv(envFilePath);

function getConfig(name, fallback = '') {
  if (process.env[name] !== undefined && process.env[name] !== '') {
    return process.env[name].trim();
  }
  if (fileEnv[name] !== undefined && fileEnv[name] !== '') {
    return fileEnv[name].trim();
  }
  return fallback;
}

const apiKey = getConfig('APIVALE_API_KEY');
if (PLACEHOLDER_KEYS.has(apiKey)) {
  console.error(
    '[Aborted] APIVALE_API_KEY is missing or still set to a placeholder.\n' +
    'Set APIVALE_API_KEY in the template .env (or export APIVALE_API_KEY="sk-...") before running.\n' +
    'This script intentionally ignores OPENAI_API_KEY to prevent sending another provider\'s key to APIVALE.'
  );
  process.exit(1);
}

const rawBaseUrl = getConfig('APIVALE_BASE_URL', 'https://apivale.com/v1').replace(/\/+$/, '');
const model = getConfig('APIVALE_MODEL') || getConfig('DEFAULT_CHAT_MODEL', 'deepseek-v4.1-flash');

let endpointUrl;
try {
  endpointUrl = new URL(`${rawBaseUrl}/chat/completions`);
} catch (err) {
  console.error(`[Aborted] Invalid APIVALE_BASE_URL "${rawBaseUrl}": ${err.message}`);
  process.exit(1);
}

const isLoopback = LOOPBACK_HOSTS.has(endpointUrl.hostname.toLowerCase());
if (endpointUrl.protocol !== 'https:' && !(endpointUrl.protocol === 'http:' && isLoopback)) {
  console.error(
    `[Aborted] Remote endpoints must use HTTPS before sending bearer credentials (got "${endpointUrl.protocol}//${endpointUrl.host}").`
  );
  process.exit(1);
}

const payload = JSON.stringify({
  model,
  messages: [
    { role: 'system', content: 'You are a test ping agent. Answer in one sentence.' },
    { role: 'user', content: 'Verify connection and report model identity.' }
  ],
  max_tokens: 60,
  temperature: 0.2
});

const transport = endpointUrl.protocol === 'https:' ? https : http;
const options = {
  hostname: endpointUrl.hostname,
  port: endpointUrl.port || (endpointUrl.protocol === 'https:' ? 443 : 80),
  path: `${endpointUrl.pathname}${endpointUrl.search}`,
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`,
    'Content-Length': Buffer.byteLength(payload)
  }
};

console.log(`Connecting to ${endpointUrl.toString()} (model: ${model})...`);
const start = Date.now();

const req = transport.request(options, (res) => {
  let data = '';
  res.on('data', (chunk) => { data += chunk; });
  res.on('end', () => {
    const elapsed = Date.now() - start;
    console.log(`HTTP Status: ${res.statusCode} (${elapsed}ms)`);
    try {
      const json = JSON.parse(data);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const reply = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
        console.log('\n[Response]:');
        console.log(reply || JSON.stringify(json));
        console.log(`\nTokens Used: ${json.usage?.total_tokens || 'N/A'}`);
      } else {
        console.error('API Error:', json);
        process.exitCode = 1;
      }
    } catch (e) {
      console.error('Raw response:', data);
      process.exitCode = 1;
    }
  });
});

req.on('error', (e) => {
  console.error('Request failed:', e.message);
  process.exitCode = 1;
});

req.write(payload);
req.end();
