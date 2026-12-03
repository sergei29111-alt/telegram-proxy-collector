import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { CONTENT_SECURITY_POLICY } from './security.js';
import { testContext } from './test-utils.js';

let close: (() => Promise<unknown>) | undefined;

async function app(webDir?: string) {
  const a = await buildApp({
    ctx: testContext(),
    webDir: webDir ?? join(tmpdir(), 'no-web'),
    logger: false,
  });
  close = () => a.close();
  return a;
}

afterEach(async () => {
  await close?.();
});

describe('сервер', () => {
  it('/healthz отвечает {"ok":true,"db":true}', async () => {
    const res = await (await app()).inject('/healthz');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, db: true });
  });

  it('ставит заголовки безопасности и не запрещает фрейм', async () => {
    const res = await (await app()).inject('/healthz');
    expect(res.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'self' https://web.telegram.org");
    expect(res.headers['x-frame-options']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('неизвестный API отвечает ошибкой в общем формате', async () => {
    const res = await (await app()).inject('/api/nothing');
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Не найдено' } });
  });

  it('отдаёт собранный фронт и index.html для путей SPA', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Доска</title>');
    writeFileSync(join(dir, 'app.js'), 'console.log(1)');
    const a = await app(dir);

    const root = await a.inject('/');
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('Доска');

    const asset = await a.inject('/app.js');
    expect(asset.headers['content-type']).toContain('javascript');

    const spa = await a.inject('/archive');
    expect(spa.statusCode).toBe(200);
    expect(spa.body).toContain('Доска');

    const api = await a.inject('/api/nothing');
    expect(api.statusCode).toBe(404);
  });
});
