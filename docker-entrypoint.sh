#!/bin/sh
set -e

echo "==> Applying database migrations"
./node_modules/.bin/prisma migrate deploy

echo "==> Seeding demo shop if the database is empty"
if [ -f ./scripts/seed-if-empty.ts ]; then
  ./node_modules/.bin/tsx ./scripts/seed-if-empty.ts
fi

echo "==> Starting app"
exec npm start