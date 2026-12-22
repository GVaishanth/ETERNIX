import os from 'node:os';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Test workers are bounded by memory as well as CPUs. On a 2 GB sandbox, several workers ran out of memory and the OOM
// killer ended the run (exit 137); one worker passed the full suite. A worker needs about 2.5 GB, so 2 GB gives 1
// worker, 8 GB gives 3, and more memory or CPUs raise the count up to the CPU count.
const TEST_WORKER_MEMORY_BYTES = 2.5e9;
const testWorkers = Math.max(1, Math.min(os.availableParallelism(), Math.floor(os.totalmem() / TEST_WORKER_MEMORY_BYTES)));

// Dev/preview servers bind to 0.0.0.0 so the sandbox live-preview proxy can reach them.
// allowedHosts must include the preview domain, or Vite rejects the proxied Host header.
const PREVIEW_ALLOWED_HOSTS = ['.e2b.app', 'localhost', '127.0.0.1'];

// Static hosting (Part 11). The production build uses a relative base, so the same `dist/` works at a domain root
// (https://host/) and at a project subpath such as GitHub Pages (https://user.github.io/<repo>/). Root-absolute asset
// URLs (/assets/...) would break on a subpath. The dev server keeps the root base.
//
// Two pages. index.html is the ETERNIX front page (landing, GARAGE showroom, loading steps). Its ENTER GAME action
// opens play.html, which is the game with its loading screen and React entry (src/main.tsx). The front page's loader
// imports the game's own modules to check readiness, so the front page bundle includes them. It does not mount the game.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        home: 'index.html',
        play: 'play.html',
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: PREVIEW_ALLOWED_HOSTS,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
    allowedHosts: PREVIEW_ALLOWED_HOSTS,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The city and pursuit tests run slowly on the 2-CPU sandbox under full-suite load; the default 5 s is too tight.
    testTimeout: 30_000,
    pool: 'threads',
    maxWorkers: testWorkers,
    minWorkers: 1,
  },
}));
