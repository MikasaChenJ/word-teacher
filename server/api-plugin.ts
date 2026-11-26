import type { Plugin, PreviewServer, ViteDevServer } from 'vite'
import { createApiHandler } from './api.ts'
import { createDataStore } from './data-store.ts'
import { createDictStore } from './dict-store.ts'
import { createVoiceStore } from './voice-store.ts'

/** 开发服务器和预览服务器都挂上本机 API（发音缓存、词典缓存、学生数据）。 */
export function apiPlugin({ port }: { port: number }): Plugin {
  const handler = createApiHandler({ voice: createVoiceStore(), dict: createDictStore(), data: createDataStore(), port })
  const mount = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use((req, res, next) => {
      handler(req, res).then(
        (handled) => {
          if (!handled) next()
        },
        () => {
          if (!res.headersSent) res.statusCode = 500
          res.end()
        },
      )
    })
  }
  return { name: 'wt-api', configureServer: mount, configurePreviewServer: mount }
}
