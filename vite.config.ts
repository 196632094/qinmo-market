import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://localhost:2500',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:2500',
        changeOrigin: true,
      }
    }
  }
})
