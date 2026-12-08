#!/bin/sh
set -e

echo "==> Applying database migrations"
./node_modules/.bin/prisma migrate deploy

echo "==> Seeding demo shop if the database is empty"
if [ -f ./scripts/seed-if-empty.ts ]; then
  ./node_modules/.bin/tsx ./scripts/seed-if-empty.ts
else
  echo "ERROR: ./scripts/seed-if-empty.ts is missing in this image; an empty database would start without the demo shop. Refusing to start." >&2
  exit 1
fi

echo "==> Starting app"
exec npm start