import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{server,shared,web,scripts}/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
