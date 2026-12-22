import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      input: {
        pet: resolve(__dirname, 'pet.html'),
        panel: resolve(__dirname, 'panel.html'),
        hud: resolve(__dirname, 'hud.html'),
        tray_menu: resolve(__dirname, 'tray-menu.html'),
      },
    },
  },
});
