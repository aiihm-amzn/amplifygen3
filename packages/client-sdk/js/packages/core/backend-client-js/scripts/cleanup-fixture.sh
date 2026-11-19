#!/bin/bash
# Tear down the integration-test fixture backend started by setup-fixture.sh.
#
# The fixture is a local Supabase CLI stack, not a real backend.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "🧹 Stopping the fixture stack..."

npx supabase stop

echo "✨ Cleanup complete!"
