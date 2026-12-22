import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.ts';

import path from 'node:path';

export default defineConfig(({ mode }) => {
  const rootDir = path.resolve(__dirname, '../..');
  const rootEnv = loadEnv(mode, rootDir, '');
  const localEnv = loadEnv(mode, __dirname, '');
  const rawMax =
    localEnv.MAX_CONFERENCES_TR ??
    rootEnv.MAX_CONFERENCES_TR ??
    process.env.MAX_CONFERENCES_TR ??
    '5';
  const parsedMax = Number.parseInt(rawMax, 10);
  const maxConferencesTr = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 5;

  return {
    plugins: [
      react(),
      crx({ manifest }),
    ],
    define: {
      __MAX_CONFERENCES_TR__: JSON.stringify(maxConferencesTr),
    },
    resolve: {
      alias: {
        '@cmt-autofill/contracts': path.resolve(__dirname, '../../packages/contracts/src/index.ts'),
      },
    },
  };
});
