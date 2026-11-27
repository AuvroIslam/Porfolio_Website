/**
 * Post-build prerender: renders <App /> to static HTML and injects it into
 * build/index.html, so crawlers, link-preview bots and AI tools that don't run
 * JavaScript still see the full portfolio content.
 *
 * Uses only what CRA already ships (@babel/core + babel-preset-react-app,
 * react-dom/server) — no headless browser, so it also works on Vercel.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const BUILD = path.join(ROOT, 'build');
const INDEX_HTML = path.join(BUILD, 'index.html');

// babel-preset-react-app in "test" mode targets the current Node and emits CommonJS.
process.env.BABEL_ENV = 'test';
process.env.NODE_ENV = 'production';

const babel = require('@babel/core');

// Map source assets to the hashed URLs webpack emitted, so prerendered <img>
// tags point at the same files the live app uses.
const manifest = JSON.parse(
  fs.readFileSync(path.join(BUILD, 'asset-manifest.json'), 'utf8')
).files;

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.avif': 'image/avif', '.bmp': 'image/bmp',
};

function assetUrl(file) {
  const ext = path.extname(file);
  const base = path.basename(file, ext);
  // CRA keys media as "static/media/<name><ext>" -> "/static/media/<name>.<hash><ext>"
  const hit = manifest[`static/media/${base}${ext}`];
  if (hit) return hit;
  // Small images (< 10KB) are inlined by CRA as data URIs.
  const data = fs.readFileSync(file).toString('base64');
  return `data:${MIME[ext] || 'application/octet-stream'};base64,${data}`;
}

// Transpile our own JSX/ESM sources on the fly. Register .jsx BEFORE the asset
// hooks: Node resolves extensionless imports in registration order, so
// `import Header from './Header'` must find Header.jsx, not Header.css.
const defaultJs = Module._extensions['.js'];
const compile = (mod, filename) => {
  if (!filename.startsWith(SRC)) return defaultJs(mod, filename);
  const { code } = babel.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    // Same automatic JSX runtime CRA uses, so files without `import React` work.
    presets: [[require.resolve('babel-preset-react-app'), { runtime: 'automatic' }]],
  });
  mod._compile(code, filename);
};
Module._extensions['.js'] = compile;
Module._extensions['.jsx'] = compile;

for (const ext of Object.keys(MIME)) {
  Module._extensions[ext] = (mod, filename) => {
    const url = assetUrl(filename);
    mod.exports = url;
    mod.exports.default = url;
    if (ext === '.svg') mod.exports.ReactComponent = () => null;
  };
}
for (const ext of ['.css', '.scss', '.sass', '.less']) {
  Module._extensions[ext] = (mod) => { mod.exports = {}; };
}

// The "test" preset emits jsxDEV() calls, which production React doesn't export.
// Production jsx() takes the same leading (type, props, key) arguments.
require('react/jsx-dev-runtime').jsxDEV = require('react/jsx-runtime').jsx;

const React = require('react');
const { renderToString } = require('react-dom/server');
const App = require(path.join(SRC, 'App.js')).default;

const appHtml = renderToString(React.createElement(App));

const html = fs.readFileSync(INDEX_HTML, 'utf8');
const marker = '<div id="root"></div>';
if (!html.includes(marker)) {
  throw new Error(`prerender: "${marker}" not found in build/index.html`);
}
fs.writeFileSync(INDEX_HTML, html.replace(marker, `<div id="root">${appHtml}</div>`));

console.log(`prerender: injected ${(appHtml.length / 1024).toFixed(1)} KB of HTML into build/index.html`);
