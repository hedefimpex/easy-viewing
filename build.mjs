import * as esbuild from 'esbuild';
import { cp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';

await rm('dist', { recursive: true, force: true });
await esbuild.build({
  entryPoints: ['src/renderer/app.js'],
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome130',
  minify: true,
  define: { global: 'globalThis' },
  // Bu kütüphanelerin Node dalları tarayıcıda hiç çalışmaz.
  external: ['fs', 'path', 'crypto', 'module'],
});

const assets = {
  'src/renderer/index.html': 'index.html',
  'src/renderer/style.css': 'style.css',
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs': 'pdf.worker.min.mjs',
  'node_modules/pdfjs-dist/cmaps': 'cmaps',
  'node_modules/pdfjs-dist/standard_fonts': 'standard_fonts',
  'node_modules/pdfjs-dist/wasm': 'wasm',
  'node_modules/occt-import-js/dist/occt-import-js.wasm': 'occt-import-js.wasm',
  'node_modules/occt-import-js/dist/occt-import-js.js': 'occt-import-js.js',
  'node_modules/occt-import-js/dist/occt-import-js-worker.js': 'occt-import-js-worker.js',
};
for (const [from, to] of Object.entries(assets)) await cp(from, `dist/${to}`, { recursive: true });

execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:size=320x240:rate=25', '-f', 'lavfi', '-i', 'anullsrc',
  '-t', '0.3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', 'dist/warmup.mp4']);
