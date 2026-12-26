import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// While developing, "npx vite web" shows the screens and passes API calls to "npm run dev".
export default defineConfig({ plugins: [react()], server: { proxy: { '/api': 'http://localhost:3000' } } });
