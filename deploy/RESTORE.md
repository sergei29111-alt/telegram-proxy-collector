# Восстановление из бэкапа

Приложение каждый день в 03:30 МСК кладёт копию базы в `backups/board-ГГГГ-ММ-ДД.db.gz`
(папка `backups/` в корне репозитория на сервере). Хранится 14 последних ежедневных копий
и 8 последних воскресных. Перед каждой миграцией делается копия `board-premigrate-….db.gz`.
Каждая копия проверяется `PRAGMA integrity_check`; если бэкап не удался, бот пишет владельцу.

Копия на том же диске не спасёт при потере сервера, поэтому у провайдера тоже должны быть
включены бэкапы.

## Сделать копию прямо сейчас

```bash
cd /opt/team-board
docker compose --env-file .env exec app node dist/server/jobs/run-job.js backup
ls -lh backups/
```

## Восстановить

Все команды — из корня репозитория на сервере (`/opt/team-board`).

```bash
cd /opt/team-board
ls -lh backups/                                   # выбрать нужный файл

# 1. Остановить приложение (Caddy можно не трогать)
docker compose --env-file .env stop app

# 2. Отложить текущую базу, а не удалять её
mkdir -p data/broken-$(date +%F-%H%M)
mv data/board.db* data/broken-$(date +%F-%H%M)/ 2>/dev/null || true

# 3. Распаковать копию на место базы
gunzip -c backups/board-2026-12-02.db.gz > data/board.db
chown 1000:1000 data/board.db

# 4. Запустить и проверить
docker compose --env-file .env start app
sleep 5
curl -s https://$(grep ^DOMAIN= .env | cut -d= -f2)/healthz   # {"ok":true,"db":true}
```

После этого откройте доску в браузере и убедитесь, что задачи на месте. Изменения, сделанные
после времени копии, потеряны.

## Откат обновления

Если новая версия не работает: вернуть предыдущий коммит (`git checkout <коммит>`),
восстановить базу из копии `board-premigrate-…` по шагам выше и пересобрать:
`docker compose --env-file .env up -d --build`.
