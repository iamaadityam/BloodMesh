def weighted_moving_average(values, window=7):
    values = list(values)[-window:]
    if not values:
        return 0.0
    weights = list(range(1, len(values) + 1))
    return sum(v * w for v, w in zip(values, weights)) / sum(weights)


def simple_exponential_smoothing(values, alpha=0.3):
    values = list(values)
    if not values:
        return 0.0
    level = float(values[0])
    for value in values[1:]:
        level = alpha * float(value) + (1 - alpha) * level
    return level


def chronological_backtest(values, minimum_train=7):
    values = list(values)
    errors = []
    actuals = []
    for split in range(minimum_train, len(values)):
        prediction = weighted_moving_average(values[:split])
        actual = float(values[split])
        errors.append(abs(actual - prediction))
        actuals.append(abs(actual))
    mae = sum(errors) / len(errors) if errors else 0.0
    denom = sum(actuals)
    return {"mae": mae, "wape": sum(errors) / denom if denom else 0.0, "observations": len(errors)}
