import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// `vite build --mode review` makes the private review copy: relative URLs, no import server, no
// offline worker. The hosting page finds it by this description.
const reviewPage = {
  name: 'review-page',
  transformIndexHtml: (html: string) =>
    html.replace(
      '</title>',
      '</title>\n    <meta name="claude:search" content="Mealbook review copy: personal recipe book, weekly meal prep, shopping list and cooking steps" />',
    ),
};

export default defineConfig(({ mode }) => ({
  root: 'apps/web',
  base: mode === 'review' ? './' : '/',
  plugins: mode === 'review' ? [react(), reviewPage] : [react()],
  resolve: {alias: {'@domain': fileURLToPath(new URL('./packages/meal-domain/src', import.meta.url))}},
  server: {host:'0.0.0.0', port:3000, strictPort:true, allowedHosts:true},
  build: {outDir: mode === 'review' ? '../../dist-review' : '../../dist', emptyOutDir:true},
}));
