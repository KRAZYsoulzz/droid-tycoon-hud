import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const assetsDir = path.join(rootDir, 'dist', 'assets');
const indexHtmlPath = path.join(rootDir, 'dist', 'index.html');

const MAX_CHUNK_BYTES = 500 * 1024;

function fail(message) {
  console.error(`[verify-bundle-split] FAIL: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(assetsDir)) {
  fail(`Build output directory not found: ${assetsDir}. Run "vite build" first.`);
}

const jsFiles = fs
  .readdirSync(assetsDir)
  .filter((name) => name.endsWith('.js'))
  .sort();

if (jsFiles.length < 5) {
  fail(`Expected multiple split JS chunks in dist/assets/, found only ${jsFiles.length}: ${jsFiles.join(', ')}`);
}

const chunkInfo = new Map();
for (const file of jsFiles) {
  const fullPath = path.join(assetsDir, file);
  const content = fs.readFileSync(fullPath, 'utf8');
  const bytes = Buffer.byteLength(content, 'utf8');
  const staticImports = [...content.matchAll(/from\s*["']\.\/([^"']+\.js)["']/g)].map((m) => m[1]);
  chunkInfo.set(file, { file, bytes, content, staticImports });
}

// 1. Ensure no monolithic JS chunk exceeds 500 kB
for (const { file, bytes } of chunkInfo.values()) {
  if (bytes > MAX_CHUNK_BYTES) {
    fail(`Chunk ${file} is ${(bytes / 1024).toFixed(2)} kB, exceeding the 500 kB limit.`);
  }
}

// 2. Ensure dedicated vendor-supabase and game-data chunks exist
const supabaseChunk = jsFiles.find((f) => f.startsWith('vendor-supabase-'));
const gameDataChunk = jsFiles.find((f) => f.startsWith('game-data-'));
const toastChunk = jsFiles.find((f) => f.startsWith('FloatingCardToastApp-'));
const buddyChunk = jsFiles.find((f) => f.startsWith('FloatingBuddyApp-'));

if (!supabaseChunk) fail('Missing dedicated vendor-supabase-*.js chunk.');
if (!gameDataChunk) fail('Missing dedicated game-data-*.js chunk.');
if (!toastChunk) fail('Missing lazy FloatingCardToastApp-*.js chunk.');
if (!buddyChunk) fail('Missing lazy FloatingBuddyApp-*.js chunk.');

// 3. Identify the HTML entry chunk from dist/index.html
const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
const entryMatch = indexHtml.match(/src="\.\/assets\/([^"]+\.js)"/);
if (!entryMatch) {
  fail('Could not locate entry script in dist/index.html.');
}
const entryChunk = entryMatch[1];

function collectStaticGraph(startFile, visited = new Set()) {
  if (visited.has(startFile)) return visited;
  visited.add(startFile);
  const info = chunkInfo.get(startFile);
  if (!info) return visited;
  for (const dep of info.staticImports) {
    collectStaticGraph(dep, visited);
  }
  return visited;
}

const forbiddenForEntry = [
  /^vendor-supabase-/,
  /^game-data-/,
  /^App-/,
  /^CommandDeck-/,
  /^FloatingCardToastApp-/,
  /^FloatingBuddyApp-/,
  /^nativeBridge-/,
  /^textFirstParser-/,
  /^frameDetector-/,
];

const entryGraph = [...collectStaticGraph(entryChunk)];
for (const dep of entryGraph) {
  if (dep === entryChunk) continue;
  for (const pattern of forbiddenForEntry) {
    if (pattern.test(dep)) {
      fail(`Entry chunk ${entryChunk} statically pulls forbidden chunk ${dep}.`);
    }
  }
}

const forbiddenForToast = [
  /^vendor-supabase-/,
  /^game-data-/,
  /^App-/,
  /^CommandDeck-/,
  /^nativeBridge-/,
  /^textFirstParser-/,
  /^frameDetector-/,
];

const toastGraph = [...collectStaticGraph(toastChunk)];
for (const dep of toastGraph) {
  for (const pattern of forbiddenForToast) {
    if (pattern.test(dep)) {
      fail(`Toast chunk ${toastChunk} statically pulls forbidden chunk ${dep}.`);
    }
  }
  const content = chunkInfo.get(dep)?.content ?? '';
  if (content.includes('@supabase/supabase-js') || content.includes('createClient')) {
    // Only fail if supabase client code leaked into the toast static graph
    if (content.includes('supabase')) {
      fail(`Toast chunk graph (${dep}) references Supabase.`);
    }
  }
}

const forbiddenForBuddy = [
  /^vendor-supabase-/,
  /^App-/,
  /^CommandDeck-/,
  /^nativeBridge-/,
  /^textFirstParser-/,
  /^frameDetector-/,
];

const buddyGraph = [...collectStaticGraph(buddyChunk)];
for (const dep of buddyGraph) {
  for (const pattern of forbiddenForBuddy) {
    if (pattern.test(dep)) {
      fail(`Buddy chunk ${buddyChunk} statically pulls forbidden chunk ${dep}.`);
    }
  }
  const content = chunkInfo.get(dep)?.content ?? '';
  if (content.includes('@supabase/supabase-js') || (content.includes('createClient') && content.includes('supabase'))) {
    fail(`Buddy chunk graph (${dep}) references Supabase.`);
  }
}

const formatSize = (file) => `${(chunkInfo.get(file).bytes / 1024).toFixed(2)} kB`;
console.log(
  `[verify-bundle-split] OK: ${jsFiles.length} JS chunks (max ${(
    Math.max(...[...chunkInfo.values()].map((c) => c.bytes)) / 1024
  ).toFixed(2)} kB <= 500 kB)`
);
console.log(
  `  entry=${entryChunk} (${formatSize(entryChunk)}), toast=${toastChunk} (${formatSize(toastChunk)}), buddy=${buddyChunk} (${formatSize(buddyChunk)}), supabase=${supabaseChunk} (${formatSize(supabaseChunk)}), gameData=${gameDataChunk} (${formatSize(gameDataChunk)})`
);
