#!/bin/sh
# Vercel's build (vercel.json). A production deploy applies the database migrations first, the way Render's
# pre-deploy step did; preview deploys (other branches) never change the database. Migrations only add things, so
# rolling back to an earlier deploy still works on the migrated database.
set -e
if [ "$VERCEL_ENV" = "production" ]; then
  npm run db:migrate
fi
npm run build
