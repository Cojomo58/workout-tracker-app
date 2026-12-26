import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwindcss(), react()],
  base: '/workout-tracker-app/',
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler|react-is)[\\/]/, priority: 20 },
            { name: 'supabase', test: /node_modules[\\/]@supabase/, priority: 15 },
          ],
        },
      },
    },
  },
});
