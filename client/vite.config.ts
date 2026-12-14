import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // 로컬 개발: /api 요청을 Express(4000)로 전달 — 운영에서는 Nginx 가 같은 역할
    proxy: { '/api': 'http://127.0.0.1:4000' },
  },
})
