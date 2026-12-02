#!/usr/bin/env bash
# Обновление на сервере. Запускать из корня репозитория: ./deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# Набор compose-файлов можно задать в .env (COMPOSE_FILE), иначе — основной.
if ! grep -q '^COMPOSE_FILE=.' .env; then export COMPOSE_FILE=deploy/docker-compose.yml; fi
compose() { docker compose --env-file .env "$@"; }

git pull --ff-only
compose up -d --build
docker image prune -f >/dev/null

echo "Ждём, пока приложение ответит…"
for _ in $(seq 1 30); do
  if compose exec -T app \
    node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "Готово: /healthz отвечает."
    exit 0
  fi
  sleep 2
done
echo "Приложение не ответило за минуту. Логи: docker compose --env-file .env logs app --tail 50" >&2
exit 1
