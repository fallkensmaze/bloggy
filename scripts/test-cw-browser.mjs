// Prueba /decodificador-morse en Chrome de verdad (audio, worklet y Worker).
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { runBrowserHarness } from './browser-harness.mjs'

const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><pre id="cw-result" hidden>RUNNING</pre><script type="module" src="/scripts/cw-browser-checks.jsx"></script></body></html>'
const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0, hmr: false }, plugins: [react(), { name: 'cw-test-harness', configureServer(vite) {
  vite.middlewares.use(async (req, res, next) => {
    if (req.url !== '/__cw_test__') return next()
    try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml('/__cw_test__', html)) }
    catch (e) { next(e) }
  })
} }] })
try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}/__cw_test__`
  for (const width of [1200, 500]) {
    console.log(`CW en Chrome: ${await runBrowserHarness({ chrome: process.env.CW_CHROME || 'google-chrome', url, resultId: 'cw-result', width, timeout: 150000, args: ['--autoplay-policy=no-user-gesture-required'] })}`)
  }
} finally {
  await server.close()
}
