import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

const base = {
  BOT_TOKEN: '123456:ABC-def_ghi',
  BOT_USERNAME: '@team_board_bot',
  OWNER_TG_ID: '42',
};

function problems(env: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(env);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems;
    throw e;
  }
  return [];
}

describe('loadConfig', () => {
  it('подставляет значения по умолчанию', () => {
    const c = loadConfig(base);
    expect(c.PORT).toBe(3000);
    expect(c.NODE_ENV).toBe('development');
    expect(c.TELEGRAM_API_ROOT).toBe('https://api.telegram.org');
    expect(c.BOT_USERNAME).toBe('team_board_bot');
  });

  it('без BOT_TOKEN не стартует и называет переменную', () => {
    const { BOT_TOKEN: _, ...env } = base;
    expect(problems(env)).toEqual(['BOT_TOKEN: не задана']);
  });

  it('пустая строка считается незаданной', () => {
    expect(problems({ ...base, BOT_TOKEN: '' })).toEqual(['BOT_TOKEN: пустое значение']);
    expect(loadConfig({ ...base, PORT: '' }).PORT).toBe(3000);
  });

  it('собирает все ошибки сразу', () => {
    expect(problems({})).toEqual([
      'BOT_TOKEN: не задана',
      'BOT_USERNAME: не задана',
      'OWNER_TG_ID: не задана',
    ]);
  });

  it('в production требует PUBLIC_URL и DOMAIN', () => {
    expect(problems({ ...base, NODE_ENV: 'production' })).toEqual([
      'PUBLIC_URL: обязательна в production',
      'DOMAIN: обязательна в production',
    ]);
  });

  it('убирает слэш в конце адреса ретранслятора', () => {
    const c = loadConfig({ ...base, TELEGRAM_API_ROOT: 'https://relay.example.ru/secret/' });
    expect(c.TELEGRAM_API_ROOT).toBe('https://relay.example.ru/secret');
  });

  it('текст ошибки не содержит значений переменных', () => {
    try {
      loadConfig({ ...base, BOT_TOKEN: 'not-a-token' });
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('not-a-token');
      expect((e as Error).message).toContain('BOT_TOKEN: неверный формат токена');
    }
  });
});
