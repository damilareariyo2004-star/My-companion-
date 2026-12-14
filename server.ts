import path from 'node:path';
import express, { type Request, type Response } from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/createApp.js';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const { app, dispatchDueNotifications } = createApp();

  if (process.env.VERCEL !== '1') {
    setInterval(() => {
      void dispatchDueNotifications();
    }, 15_000);
  }

  if (!IS_PROD) {
    if (process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                if (
                  (id.endsWith('/vite/dist/client/client.mjs') || id.includes('@vite/client')) &&
                  code.includes('async connect(handlers) {')
                ) {
                  return {
                    code: code
                      .replace('async connect(handlers) {', 'async connect(handlers) { return;')
                      .replace('await wsTransport.disconnect();', '/* HMR WebSocket disabled */')
                      .replace('wsTransport.send(data);', '/* HMR WebSocket disabled */'),
                    map: null,
                  };
                }
                return undefined;
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : undefined,
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Companion server listening on port ${PORT}`);
  });
}

void startServer();
