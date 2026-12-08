"""Perth civil-day runtime ledger for the whole HVAC system."""
from .engine import PERTH, stamp

ACTIVE = {"heat", "cool"}


def account(memory, now, mode, since=None):
    now = now.astimezone(PERTH)
    end = now.timestamp()
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    day = now.date().isoformat()
    ledger = memory.setdefault("aircon_runtime", {})
    previous = ledger.get("at", end)
    if previous > end:
        return ledger
    used = ledger.get("seconds", 0) if ledger.get("date") == day else 0
    known = mode not in (None, "unknown", "unavailable")
    running = mode in ACTIVE if known else ledger.get("running", False)
    old = ledger.get("running", False)
    changed = stamp(since).timestamp() if since else end
    start = max(midnight, previous)
    if not ledger and running:
        start = min(end, max(midnight, changed))
    transition = max(start, min(end, changed))
    hour = now.replace(minute=0, second=0, microsecond=0).timestamp()
    hour_used = ledger.get("hour_seconds", 0) if ledger.get("hour") == hour else 0
    hour_used += max(0,transition-max(start,hour))*old + max(0,end-max(transition,hour))*running
    ledger.update(hour=hour,hour_seconds=hour_used)
    used += (transition - start) * old + (end - transition) * running
    ledger.update(date=day, seconds=used, at=end, running=running)
    return ledger
