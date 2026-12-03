# Доска задач команды

Канбан-доска для команды селлера WB/Ozon: одна страница в браузере и в Telegram Mini App, плюс бот в супергруппе команды. План и решения — в [docs/PLAN.md](docs/PLAN.md), правила разработки — в [CLAUDE.md](CLAUDE.md).

Сейчас готов этап 1: доска в браузере, вход через бота, настройки владельца, архив, ночные бэкапы. Mini App — этап 2, задачи из группы и сводки — этап 3.

## Локальный запуск

Нужен Node.js 26 LTS (подойдёт 24 LTS).

```bash
npm ci
cp .env.example .env   # заполнить BOT_TOKEN, BOT_USERNAME, OWNER_TG_ID (лучше токен тестового бота)
npm run dev            # сервер на :3000, фронт на http://localhost:5173
```

Проверки: `npm run lint && npm test && npm run build`. Собранное приложение: `npm start`.

Без обязательных переменных сервер не стартует и перечисляет, каких не хватает.

## Развёртывание

### Что делает владелец

1. **Сервер (задача 0.1).** VPS в России: 1 vCPU, 2 ГБ RAM, 20–30 ГБ NVMe, Ubuntu 24.04, публичный IPv4. Включить бэкапы у провайдера. Вход по SSH только по ключу, открыты порты 22, 80 и 443.
2. **Домен.** A-запись `board.<домен>` → IP сервера. Проверка: `ping board.<домен>` показывает IP сервера.
3. **Бот (задача 0.2).** В @BotFather: `/newbot` → получить токен; `/setprivacy` → Disable (чтобы бот понимал `/задача` и `#задача`); добавить бота в группу команды; затем `/setjoingroups` → Disable, чтобы его нельзя было добавить в чужие группы.
4. **ID.** Свой Telegram ID и ID группы (вида `-100…`) можно узнать у @userinfobot или @getidsbot (переслать сообщение из группы).

Токен никому не пересылать, он хранится только в `.env` на сервере.

### Первая установка на сервере

```bash
# Docker
curl -fsSL https://get.docker.com | sh

# Код
git clone -b <ветка> https://github.com/<владелец>/<репозиторий>.git board && cd board
mkdir -p data backups && sudo chown 1000:1000 data backups   # контейнер работает от пользователя node (uid 1000)

# Настройки
cp .env.example .env && chmod 600 .env
nano .env   # NODE_ENV=production, DOMAIN, PUBLIC_URL, BOT_TOKEN, BOT_USERNAME, GROUP_CHAT_ID, OWNER_TG_ID,
            # COMPOSE_FILE=deploy/docker-compose.yml (или вариант с прокси, см. ниже)

# Запуск
docker compose --env-file .env up -d --build
```

Проверка: `https://board.<домен>/healthz` отвечает `{"ok":true}`, сертификат валидный, бот отвечает на `/start`. Контейнеры поднимаются сами после перезагрузки сервера (`restart: unless-stopped`).

### Вход и доступ

Вход в браузере — через бота: «Войти через Telegram» → бот спрашивает подтверждение → браузер входит. Первым входит владелец из `OWNER_TG_ID`. Остальные нажимают ту же кнопку, получают «Доступа пока нет», а владелец одобряет их в «Настройки → Запросы доступа».

### Доска в Telegram (Mini App)

1. В @BotFather: бот → Bot Settings → Configure Mini App → Enable, адрес — `PUBLIC_URL` со слешем на конце.
2. После запуска бот сам выставляет команды и кнопку меню «Доска» в личке.
3. `/board` в группе отвечает кнопкой «Открыть доску» — сообщение закрепить в General и в «Задачнике».

Если у сотрудника на телефоне включён VPN и доска висит на белом экране, VPN не пускает к российскому
серверу: в VPN-приложении добавьте IP сервера в исключения («Раздельное туннелирование» / «Российские
сайты напрямую»). Проверено 03.12 на iPhone.

Вход в Mini App — по подписи initData, без кнопок. SDK Telegram лежит локально: `web/public/telegram-web-app.js`.
Для разработки: `npx tsx scripts/dev-initdata.ts <ваш Telegram ID>` и строку — в `VITE_DEV_INIT_DATA` в `web/.env.local` (подписывается токеном из `.env`, нужен тестовый бот).

### Бэкапы

Каждый день в 03:30 МСК — копия в `backups/`, ошибки приходят владельцу в личку. Как восстановиться — [deploy/RESTORE.md](deploy/RESTORE.md).

### Обновление и логи

```bash
./deploy/update.sh                                         # git pull + пересборка + проверка /healthz
docker compose --env-file .env logs app --tail 100
```

## Связь с Telegram (задача 0.7)

Telegram в России работает с перебоями, поэтому связь сервера с Bot API проверяется отдельно.

```bash
# на сервере, три раза в разное время дня
curl -sS -m 10 -o /dev/null -w '%{http_code} %{time_total}s\n' "https://api.telegram.org/bot$(grep ^BOT_TOKEN= .env | cut -d= -f2)/getMe"
```

- Стабильно `200` быстрее 2 секунд — работаем напрямую, `TELEGRAM_API_ROOT` не задаём.
- Нет, но на сервере уже есть локальный HTTP-прокси с выходом за рубеж — бот ходит через него: в `.env` `TELEGRAM_PROXY=http://127.0.0.1:8118` и `COMPOSE_FILE=deploy/docker-compose.yml:deploy/docker-compose.hostnet.yml` (контейнеры в сети хоста, чтобы видеть его localhost; открыть в файрволе 80 и 443).
- Нет и прокси нет — нужен ретранслятор: маленький VPS за рубежом (`deploy/relay/`). На нём `DOMAIN=relay.<домен> RELAY_SECRET=<длинная случайная строка> docker compose up -d`, а в `.env` основного сервера `TELEGRAM_API_ROOT=https://relay.<домен>/<RELAY_SECRET>`. Через ретранслятор идут только запросы бота, база остаётся в России.

**Результат проверки (03.12.2026):** сервер в России, напрямую `api.telegram.org` не отвечает (таймаут 10 с). Через локальный HTTP-прокси сервера `127.0.0.1:8118` — ответ за 0,17–0,18 с, стабильно. Бот работает через `TELEGRAM_PROXY` в варианте `docker-compose.hostnet.yml`. Доска: https://135-106-196-159.sslip.io (сертификат Let's Encrypt). Осталось: сутки стабильной работы бота.
