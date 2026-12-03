// npm run db:migrate | db:seed — миграции и сид применяются и при старте сервера.
import { loadConfigOrExit, openContext } from '../server/bootstrap.js';

const config = loadConfigOrExit();
const ctx = await openContext(config, { info: (o, m) => console.log(m, JSON.stringify(o)) });
ctx.sqlite.close();
console.log(`База готова: ${config.DATABASE_PATH}`);
