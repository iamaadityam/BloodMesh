from backend.app.forecasting.methods import (
    chronological_backtest,
    simple_exponential_smoothing,
    weighted_moving_average,
)


def test_constant_and_zero_forecasts():
    assert weighted_moving_average([4] * 10) == 4
    assert simple_exponential_smoothing([0, 0, 0]) == 0
    assert chronological_backtest([0] * 12)["wape"] == 0


def test_rising_and_noisy_forecasts_are_finite_and_chronological():
    for series in ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [4, 1, 5, 2, 6, 3, 7, 4, 8]):
        result = chronological_backtest(series, minimum_train=4)
        assert result["observations"] == len(series) - 4
        assert result["mae"] >= 0 and result["wape"] >= 0
