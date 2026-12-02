#!/usr/bin/env bash
# Обновление на сервере. Запускать из корня репозитория: ./deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only
docker compose --env-file .env -f deploy/docker-compose.yml up -d --build
docker image prune -f >/dev/null

echo "Ждём, пока приложение ответит…"
for _ in $(seq 1 30); do
  if docker compose --env-file .env -f deploy/docker-compose.yml exec -T app \
    node -e "fetch('http://localhost:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "Готово: /healthz отвечает."
    exit 0
  fi
  sleep 2
done
echo "Приложение не ответило за минуту. Логи: docker compose -f deploy/docker-compose.yml logs app --tail 50" >&2
exit 1
