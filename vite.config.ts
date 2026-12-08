import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { devvit } from '@devvit/start/vite';

export default defineConfig({
  plugins: [react(), tailwind(), devvit()],
  build: {
    // Sound clips are fetched as files. Small ones would otherwise be inlined as
    // data: URLs, which a strict content security policy can refuse to fetch.
    assetsInlineLimit: (file) => (file.endsWith('.mp3') ? false : undefined),
  },
});
