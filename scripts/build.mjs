// Assembles the single-page app: src/page.html with src/core.js and src/app.js inlined, plus the sample photo.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
const page = readFileSync('src/page.html', 'utf8'), core = readFileSync('src/core.js', 'utf8'), app = readFileSync('src/app.js', 'utf8');
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', page.replace('/*CORE*/', () => core).replace('/*APP*/', () => app));
copyFileSync('assets/wall.jpg', 'dist/wall.jpg');
console.log('dist/index.html', readFileSync('dist/index.html').length, 'bytes');
