import { defineConfig } from 'vite';

// `npm run dev` forwards /api to the local API server (`npm run api`), so the
// shared wishes wall and team game work while developing too.
export default defineConfig({
  server: {
    proxy: { '/api': 'http://127.0.0.1:3417' }
  }
});
