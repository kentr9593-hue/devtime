/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Tests read index.css to check the theme colors match the code.
  test: { css: true },
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: { port: 1420, strictPort: true, proxy: { '/api': 'http://127.0.0.1:7420' } },
  build: { target: 'safari15', outDir: 'dist', emptyOutDir: true },
});
