import { fileURLToPath } from 'node:url'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig } from 'vite'

// Spike only. Serves frontend/ on its own port so the benchmark page at /spike/
// runs without the app, the backend or a sign-in.
//   npm run spike        http://localhost:5174/spike/, this computer only
//   npm run spike:https  https://<this computer's address>:5175/spike/, reachable
//                        from phones on the same network. A phone only gives a page
//                        the camera over https, so this adds a self-signed
//                        certificate: accept the warning once on the phone. Stop the
//                        server when the test is done.
const https = !!process.env.SPIKE_HTTPS

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  publicDir: fileURLToPath(new URL('./public', import.meta.url)), // filled by spike/setup.mjs
  plugins: https ? [basicSsl()] : [],
  server: { host: https, port: https ? 5175 : 5174, strictPort: true },
})
