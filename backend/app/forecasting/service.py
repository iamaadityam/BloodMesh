"""Deterministic short-term demand forecast (weighted moving average) with honest evaluation."""

from __future__ import annotations

from datetime import timedelta

from backend.app.forecasting.methods import chronological_backtest, weighted_moving_average

WINDOW = 7


def naive_backtest(values, minimum_train=WINDOW):
    """Last-value baseline over the same held-out days, so WMA accuracy has a reference."""
    errors, actuals = [], []
    for split in range(minimum_train, len(values)):
        errors.append(abs(values[split] - values[split - 1]))
        actuals.append(abs(values[split]))
    denom = sum(actuals)
    return {
        "mae": sum(errors) / len(errors) if errors else 0.0,
        "wape": sum(errors) / denom if denom else 0.0,
        "observations": len(errors),
    }


def forecast_series(
    units: list[int],
    start_day,
    stock_units: int,
    expiring: list[tuple[float, int]],
    horizon_days: int = 7,
    history_days: int = 30,
) -> dict:
    """Return history, one-step-ahead WMA fit, forward forecast and inventory sufficiency.

    ``expiring`` is a list of (hours_to_expiry, units) for usable stock at the institution.
    """
    units = [int(u) for u in units]
    n = len(units)
    history = []
    for i in range(max(0, n - history_days), n):
        fitted = weighted_moving_average(units[:i], WINDOW) if i >= WINDOW else None
        history.append(
            {
                "day": (start_day + timedelta(days=i)).date().isoformat(),
                "actual": units[i],
                "wma": None if fitted is None else round(fitted, 2),
            }
        )
    rolling = list(units)
    forecast = []
    end = start_day + timedelta(days=n)
    for d in range(horizon_days):
        value = weighted_moving_average(rolling, WINDOW)
        forecast.append(
            {"day": (end + timedelta(days=d)).date().isoformat(), "wma": round(value, 2)}
        )
        rolling.append(value)
    daily = forecast[0]["wma"] if forecast else 0.0
    horizon_demand = sum(f["wma"] for f in forecast)
    days_of_cover = round(stock_units / daily, 1) if daily > 0 else None
    # Potential wastage: walk expiry buckets FEFO against forecast demand.
    wasted = 0.0
    consumed_by = 0.0
    for hours, qty in sorted(expiring):
        usable_demand = max(0.0, daily * max(hours, 0) / 24 - consumed_by)
        used = min(qty, usable_demand)
        consumed_by += used
        if hours <= horizon_days * 24:
            wasted += qty - used
    if days_of_cover is not None and days_of_cover < 1:
        risk = "HIGH"
    elif days_of_cover is not None and days_of_cover < 3:
        risk = "MEDIUM"
    else:
        risk = "LOW"
    wma_eval = chronological_backtest(units, WINDOW)
    naive_eval = naive_backtest(units, WINDOW)
    return {
        "method": f"Weighted moving average (window {WINDOW}, linear weights)",
        "history": history,
        "forecast": forecast,
        "daily_forecast_units": round(daily, 2),
        "horizon_demand_units": round(horizon_demand, 1),
        "stock_units": stock_units,
        "days_of_cover": days_of_cover,
        "shortage_risk": risk,
        "projected_shortfall_units": max(0, round(horizon_demand - stock_units)),
        "potential_wastage_units": round(wasted),
        "evaluation": {
            "held_out_days": wma_eval["observations"],
            "wma_mae": round(wma_eval["mae"], 3),
            "wma_wape": round(wma_eval["wape"], 3),
            "naive_mae": round(naive_eval["mae"], 3),
            "naive_wape": round(naive_eval["wape"], 3),
            "note": "One-step-ahead chronological backtest on synthetic history; "
            "naive = yesterday's value. Not evidence of real-world accuracy.",
        },
    }
