// Ручной запуск задания: npm run job -- <backup|cleanup|digest|weekly|due>
// Дайджест и сводка уходят сразу, без проверки sent_log; «срок завтра» не повторяет уже отправленное.
// В контейнере: docker compose exec app node dist/server/jobs/run-job.js backup
import { loadConfigOrExit, openContext } from '../bootstrap.js';
import { createBot } from '../bot/bot.js';
import { JOBS, type JobName } from './scheduler.js';

const name = process.argv[2] as JobName | undefined;
if (!name || !(name in JOBS)) {
  console.error(`Укажите задание: ${Object.keys(JOBS).join(', ')}`);
  process.exit(2);
}

const config = loadConfigOrExit();
const log = {
  info: (obj: object, msg: string) => console.log(msg, JSON.stringify(obj)),
  error: (obj: object, msg: string) => console.error(msg, JSON.stringify(obj)),
};
const ctx = await openContext(config, log);
const bot = createBot(config, log as never);
ctx.telegram = bot.api;

try {
  await JOBS[name]({
    ctx,
    backupDir: config.BACKUP_DIR,
    log: log as never,
    notifyOwner: (text) => bot.api.sendMessage(Number(config.OWNER_TG_ID), text),
  });
  console.log(`Задание ${name} выполнено`);
} catch {
  process.exitCode = 1;
} finally {
  ctx.sqlite.close();
}
