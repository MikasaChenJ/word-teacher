import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { apiPlugin } from './server/api-plugin.ts'

// 地址和端口固定为 127.0.0.1:5180：没上完的课存在浏览器 localStorage 里，换端口或改用 localhost 就看不到了。
// WT_PORT 只给自动化测试用，让测试服务器和真实的服务互不干扰。
const port = Number(process.env.WT_PORT ?? 5180)

export default defineConfig({
  plugins: [react(), apiPlugin({ port })],
  server: { host: '127.0.0.1', port, strictPort: true },
  preview: { host: '127.0.0.1', port, strictPort: true },
  test: { include: ['tests/**/*.test.ts', 'server/**/*.test.ts', 'scripts/**/*.test.mjs'] },
})
