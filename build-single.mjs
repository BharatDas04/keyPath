// Builds dist/keypath.html: one self-contained page (CSS + JS inlined, worker inlined as text),
// for hosts that serve a single HTML file inside a sandboxed frame (e.g. a claude.ai artifact).
// Usage: node build-single.mjs <path-to-esbuild-binary>
import fs from 'fs';
import { execFileSync } from 'child_process';

const esbuild = process.argv[2] || 'esbuild';
const bundle = (entry, fmt) => execFileSync(esbuild, [entry, '--bundle', `--format=${fmt}`, '--target=safari15', '--minify'], { encoding: 'utf8', maxBuffer: 1 << 26 });
const esc = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

// import.meta.url only appears in the module-worker fallback path, which the single file never takes
const app = esc(bundle('js/app.js', 'iife'));
const worker = esc(bundle('js/worker.js', 'iife'));
const css = fs.readFileSync('styles.css', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script type="module"')).trim();

const out = `<title>KeyPath</title>
<style>${css}</style>
${body}
<script type="text/plain" id="kp-worker-src">${worker}</script>
<script>${app}</script>
`;
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/keypath.html', out);
console.log('dist/keypath.html', (out.length / 1024).toFixed(0) + ' KB');
