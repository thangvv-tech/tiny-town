import { defineConfig } from '@playwright/test';

const gl = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  use: { launchOptions: { args: gl }, viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, screenshot: 'only-on-failure' },
  webServer: [
    {
      command: 'node apps/server/src/main.ts',
      url: 'http://127.0.0.1:4040/api/health',
      reuseExistingServer: true,
      env: { SCENE_KIT_DB: 'data/e2e.sqlite', LOG_LEVEL: 'warn', MOCK_LIVE: 'on' },
    },
    { command: 'pnpm --filter @scene-kit/game exec vite --port 5173 --strictPort', url: 'http://localhost:5173', reuseExistingServer: true },
    { command: 'pnpm --filter @scene-kit/asset-studio exec vite --port 5174 --strictPort', url: 'http://localhost:5174', reuseExistingServer: true },
  ],
});
