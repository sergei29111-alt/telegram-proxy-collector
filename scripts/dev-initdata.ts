// Подписанный initData для локальной разработки Mini App:
//   npx tsx scripts/dev-initdata.ts <telegram user id> [start_param]
// Строку положить в VITE_DEV_INIT_DATA (web/.env.local). Подписывается токеном из .env —
// используйте тестового бота, не боевого.
import { signInitData } from '../server/auth/sign-init-data.js';
import { loadConfigOrExit } from '../server/bootstrap.js';

const id = Number(process.argv[2]);
if (!Number.isSafeInteger(id) || id <= 0) {
  console.error('Укажите Telegram ID: npx tsx scripts/dev-initdata.ts 123456789 [task_5]');
  process.exit(2);
}
const config = loadConfigOrExit();
const fields: Record<string, string> = {
  user: JSON.stringify({ id, first_name: 'Разработчик', allows_write_to_pm: true }),
  auth_date: String(Math.floor(Date.now() / 1000)),
};
if (process.argv[3]) fields.start_param = process.argv[3];
console.log(signInitData(fields, config.BOT_TOKEN));
