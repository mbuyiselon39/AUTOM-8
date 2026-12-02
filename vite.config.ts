import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [react(), tailwindcss()],
    resolve: {
        alias: {
            '@autom8': path.resolve(__dirname, 'src/client'),
            '@flowiseai/agentflow': path.resolve(__dirname, 'packages/agentflow/src'),
            '@': path.resolve(__dirname, 'packages/agentflow/src')
        }
    },
    server: {
        port: 3000,
        host: '0.0.0.0',
        allowedHosts: true
    },
    build: {
        outDir: 'dist/client',
        emptyOutDir: true
    }
})
