#!/bin/sh
# Loads the workflow files from n8n/workflows into the running n8n container
# and publishes (activates) them. Safe to run again: each file has a fixed id,
# so a second import updates the same three workflows instead of adding copies.
set -eu

docker compose exec n8n n8n import:workflow --separate --input=/workflows

# The error handler comes first and must be published too: n8n will not call
# an unpublished error workflow.
for id in lendloopErrors01 lendloopLoanEvent1 lendloopOverdue001; do
  docker compose exec n8n n8n publish:workflow --id="$id"
done

echo "Workflows imported and published. n8n picks them up within a few seconds."
echo "Editor: http://localhost:5678"
