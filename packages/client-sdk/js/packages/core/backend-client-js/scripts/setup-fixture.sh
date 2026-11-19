#!/bin/bash
# Bring up the fixture backend for the @aws-amplifygen3/backend-client-js integration tests.
#
# This stack is a **local Supabase CLI stack, not the backend**. It is a fixture: it shows the
# client still speaks PostgREST, not that it works against the backend, which has no
# seedable, resettable local fixture stack to replace it with yet.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "🚀 Stopping the fixture stack if it is running"
npx supabase stop

echo "🚀 Starting the fixture stack (migrations applied, seed data skipped)..."
npx supabase start

echo "⏳ Waiting for all services..."
sleep 3

echo "🗑️  Clearing seed data from database..."
PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -c "truncate public.todos cascade;" > /dev/null 2>&1

echo "✅ Verifying database setup..."
PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -c "select count(*) from public.todos;" > /dev/null 2>&1

echo "🔑 Reading the fixture publishable key..."
# The fixture CLI reports this as ANON_KEY. Printed rather than exported: `export` here
# dies with this shell, so callers that need it must read it from the output. The integration
# suites and auth-js test:e2e read it from BACKEND_PUBLISHABLE_KEY; it is not checked in.
BACKEND_PUBLISHABLE_KEY="$(npx supabase status --output json | jq -r '.ANON_KEY')"
if [ -z "${BACKEND_PUBLISHABLE_KEY}" ] || [ "${BACKEND_PUBLISHABLE_KEY}" = "null" ]; then
  echo "The fixture CLI reported no ANON_KEY; is the stack up?" >&2
  exit 1
fi
echo "   export BACKEND_PUBLISHABLE_KEY=${BACKEND_PUBLISHABLE_KEY}"

echo "✨ Fixture stack ready!"
echo "   - Database: http://127.0.0.1:54322"
echo "   - API: http://127.0.0.1:54321"
