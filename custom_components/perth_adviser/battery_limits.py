"""Resolve the household's on-grid discharge floor for a planning cycle."""
import math


def percentage(value):
    if isinstance(value, bool):
        raise ValueError("Expected a reserve percentage")
    value = float(value)
    if not 0 <= value <= 100:
        raise ValueError("Reserve must be between 0 and 100 percent")
    return value


def battery_limits(settings, entity=None, state=None):
    capacity = float(settings["capacity"])
    if not math.isfinite(capacity) or capacity <= 0:
        raise ValueError("Battery capacity must be positive and finite")
    if entity:
        try:
            if state is None or state.attributes.get("unit_of_measurement") != "%":
                raise ValueError("Reserve percentage unavailable")
            percent = percentage(state.state)
        except (TypeError, ValueError):
            percent = None
        source = entity
    elif "reserve_percent" in settings:
        percent = percentage(settings["reserve_percent"])
        source = "settings.reserve_percent"
    else:
        percent = percentage(100 * settings["reserve"] / capacity)
        source = "settings.reserve"
    return dict(capacity_kwh=capacity, reserve_percent=percent,
                reserve_kwh=None if percent is None else capacity * percent / 100, source=source)
