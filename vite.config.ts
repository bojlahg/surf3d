import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  cacheDir: mode === 'material-studio' ? 'node_modules/.vite-material-studio' : undefined,
  build: { rolldownOptions: { input: ['index.html', 'material-studio.html'] } },
}));
