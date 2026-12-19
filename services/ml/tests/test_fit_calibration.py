import numpy as np
import pandas as pd

from fit_calibration import fit_calibration, predict_from_model


def synthetic(n=120, seed=0):
    rng = np.random.default_rng(seed)
    d = pd.DataFrame(
        {
            "sex": rng.choice(["male", "female"], n),
            "region.jaw": rng.normal(70, 6, n),
            "region.chin": rng.normal(65, 8, n),
            "region.skin": np.nan,  # a region that was not measured must be ignored
        }
    )
    d["rating_mean"] = 3 + 0.08 * (d["region.jaw"] - 70) + 0.03 * (d["region.chin"] - 65)
    d["rating_mean"] += np.where(d["sex"] == "male", -0.4, 0.4) + rng.normal(0, 0.3, n)
    return d


def test_exported_model_reproduces_its_own_predictions():
    d = synthetic()
    model = fit_calibration(d, engine_version="0.9.5", regions_prefix="region.", seed=1)
    assert set(model["regionWeights"]) == {"jaw", "chin"}  # NaN region dropped
    row = d.iloc[0]
    expected = predict_from_model(model, {"jaw": row["region.jaw"], "chin": row["region.chin"]}, row["sex"])
    manual = (
        model["intercept"]
        + model["sexOffset"][row["sex"]]
        + sum(model["regionWeights"][k] * (row[f"region.{k}"] - model["referenceScore"][k]) for k in ("jaw", "chin"))
    )
    assert abs(expected - manual) < 1e-9
    assert model["engineVersion"] == "0.9.5"


def test_recovers_signal_and_reports_honest_cv():
    model = fit_calibration(synthetic(), engine_version="0.9.5", regions_prefix="region.", seed=1)
    assert model["regionWeights"]["jaw"] > model["regionWeights"]["chin"] > 0
    assert model["sexOffset"]["female"] > model["sexOffset"]["male"]
    assert 0.8 < model["cvR"] <= 1.0
    assert model["cvRBySex"]["male"] > 0.7
    assert model["cvRBySex"]["female"] > 0.7
    assert 0.2 < model["residualSd"] < 0.5
    assert model["n"] == 120
    assert model["engineVersion"] == "0.9.5"
