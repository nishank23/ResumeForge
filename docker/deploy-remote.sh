#!/usr/bin/env bash
# Runs on the GitHub runner. Starts the VM deployment as a systemd unit that writes to the
# VM journal, then polls it over short IAP sessions. On 2026-12-04 the SSH session dropped
# mid-deploy; the unit's output was still piped to it, so the backup's final line hit a
# closed pipe and stopped the release. Nothing on the VM now depends on this connection.
set -Eeuo pipefail

release_id=${1:-}
[[ "$release_id" =~ ^[a-f0-9]{40}-[0-9]+-[0-9]+$ ]] || { echo 'Usage: deploy-remote.sh RELEASE_ID' >&2; exit 2; }
unit="resumeforge-deploy-$release_id"
poll_seconds=${DEPLOY_POLL_SECONDS:-30}
# Load, backup check, an 8-minute app wait and a full rollback fit well inside 60 minutes.
deadline_seconds=${DEPLOY_DEADLINE_SECONDS:-3600}
max_missed_polls=${DEPLOY_MAX_MISSED_POLLS:-10}

vm() {
  gcloud compute ssh resumeforge-demo --tunnel-through-iap --ssh-key-expire-after=1h --command="$1"
}

# RemainAfterExit keeps the finished unit loaded, so its real result stays readable.
if ! vm "sudo systemd-run --unit=$unit --property=RemainAfterExit=yes /bin/bash \"\$HOME/.resumeforge/releases/$release_id/deploy-cloud.sh\" \"\$HOME/.resumeforge/releases/$release_id\" '$release_id'"; then
  echo 'The start command did not confirm; checking whether the deployment unit exists.' >&2
fi

value() { sed -n "s/^$1=//p" <<<"$state" | head -n 1; }
started=$SECONDS
missed=0
status=''
while :; do
  if (( SECONDS - started > deadline_seconds )); then
    echo "Deployment still running after ${deadline_seconds}s. Inspect VM unit $unit; it was not stopped." >&2
    exit 1
  fi
  if ! state=$(vm "systemctl show $unit -p LoadState -p ActiveState -p SubState -p ExecMainStatus" 2>/dev/null); then
    missed=$((missed + 1))
    if (( missed > max_missed_polls )); then
      echo "Lost contact with the VM. The deployment may still be running in unit $unit." >&2
      exit 1
    fi
    sleep "$poll_seconds"
    continue
  fi
  missed=0
  load=$(value LoadState) active=$(value ActiveState) sub=$(value SubState) code=$(value ExecMainStatus)
  if [[ "$load" != loaded ]]; then
    echo "Deployment unit $unit was not found on the VM." >&2
    exit 1
  fi
  if [[ "$active" == active && "$sub" == exited ]]; then
    status=$code
    break
  fi
  if [[ "$active" == failed || "$active" == inactive ]]; then
    status=${code:-1}
    [[ "$status" != 0 ]] || status=1
    break
  fi
  sleep "$poll_seconds"
done

# The same release output the pipe used to stream; failed app logs stay root-only on the VM.
# IAP/OS Login sometimes refuses one session (2026-12-05: "Permission denied (publickey)").
for attempt in 1 2 3; do
  vm "sudo journalctl -u $unit -o cat --no-pager" && break
  (( attempt < 3 )) || echo "Could not read the deployment log. Inspect VM unit $unit." >&2
  sleep "$poll_seconds"
done
vm "sudo systemctl stop $unit; sudo systemctl reset-failed $unit" >/dev/null 2>&1 || true
[[ "$status" == 0 ]] || { echo "Deployment failed with status $status." >&2; exit 1; }
echo "Deployment unit $unit finished."
