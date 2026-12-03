import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: mode === 'material-engine' ? './' : undefined,
  cacheDir: mode === 'material-studio' ? 'node_modules/.vite-material-studio' : undefined,
  build: mode === 'material-engine' ? {
    outDir: 'dist-material-engine',
    lib: { entry: 'src/material-studio/engine.ts', formats: ['es'], fileName: 'material-engine' },
    rolldownOptions: { external: [/^three(?:\/|$)/] },
  } : { rolldownOptions: { input: ['index.html', 'material-studio.html'] } },
}));
