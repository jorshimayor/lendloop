#!/bin/sh
# Loads the workflow files from n8n/workflows into the running n8n container
# and switches them on. Safe to run again: each file has a fixed id, so a
# second import updates the same three workflows instead of adding copies.
set -eu

docker compose exec n8n n8n import:workflow --separate --input=/workflows

# The error handler has no trigger of its own to activate; n8n calls it by id.
for id in lendloopLoanEvent1 lendloopOverdue001; do
  docker compose exec n8n n8n publish:workflow --id="$id"
done

# n8n registers webhooks and schedules for CLI-activated workflows at startup.
docker compose restart n8n
echo "Workflows imported. Editor: http://localhost:5678"
