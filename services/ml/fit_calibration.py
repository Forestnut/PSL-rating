"""Fit the FaceLab calibration: region scores (+ sex) -> mean human rating.

Usage:  python fit_calibration.py features.csv ../../packages/domain/src/scoring/calibration-london.json ENGINE_VERSION
Needs numpy, pandas, scikit-learn, scipy. The result is plain data read by packages/domain.
"""
import json
import sys

import numpy as np
import pandas as pd
from scipy.stats import pearsonr
from sklearn.linear_model import RidgeCV
from sklearn.model_selection import RepeatedKFold, RepeatedStratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ALPHAS = np.logspace(-2, 4, 25)


def _design(d, columns):
    return np.hstack([d[columns].to_numpy(float), (d["sex"] == "male").to_numpy(float)[:, None]])


def _model():
    return make_pipeline(StandardScaler(), RidgeCV(alphas=ALPHAS))


def fit_calibration(d, engine_version, regions_prefix="region.", seed=0, folds=5, repeats=20):
    columns = [c for c in d.columns if c.startswith(regions_prefix) and d[c].notna().all() and d[c].std() > 0]
    names = [c[len(regions_prefix):] for c in columns]
    X, y = _design(d, columns), d["rating_mean"].to_numpy(float)
    sex_labels = (d["sex"] == "male").to_numpy(int)

    # Stratified cross-validation when both sexes have enough samples per fold.
    _, counts = np.unique(sex_labels, return_counts=True)
    if len(counts) == 2 and int(counts.min()) >= folds:
        cv = RepeatedStratifiedKFold(n_splits=folds, n_repeats=repeats, random_state=seed)
        splits = cv.split(X, sex_labels)
    else:
        cv = RepeatedKFold(n_splits=folds, n_repeats=repeats, random_state=seed)
        splits = cv.split(X)

    oof = np.zeros((repeats, len(y)))
    for i, (train, test) in enumerate(splits):
        m = _model().fit(X[train], y[train])
        oof[i // folds, test] = m.predict(X[test])
    cv_r = float(np.mean([pearsonr(o, y)[0] for o in oof]))
    rmse = float(np.mean([np.sqrt(np.mean((o - y) ** 2)) for o in oof]))

    cv_r_by_sex = {}
    for s in ("male", "female"):
        mask = (d["sex"] == s).to_numpy()
        if int(mask.sum()) >= 3 and float(np.std(y[mask])) > 0:
            vals = [float(pearsonr(o[mask], y[mask])[0]) for o in oof if float(np.std(o[mask])) > 0]
            cv_r_by_sex[s] = float(np.mean(vals)) if vals else None
        else:
            cv_r_by_sex[s] = None

    pipe = _model().fit(X, y)
    scaler, ridge = pipe.steps[0][1], pipe.steps[1][1]
    raw = ridge.coef_ / scaler.scale_  # back to rating points per raw unit
    p_male = float(X[:, -1].mean())
    sex_coef = float(raw[-1])
    # Percentiles compare predictions with predictions (they are narrower than real ratings).
    mean_oof = oof.mean(axis=0)
    by_sex = {s: pd.Series(mean_oof[(d["sex"] == s).to_numpy()]) for s in ("male", "female")}
    return {
        "id": "london-v1",
        "engineVersion": engine_version,
        "trainedOn": "Face Research Lab London Set (DeBruine & Jones 2017, CC BY 4.0)",
        "n": int(len(y)),
        "scale": {"min": 1, "max": 7},
        "intercept": float(y.mean()),
        "regionWeights": {n: float(w) for n, w in zip(names, raw[:-1])},
        "referenceScore": {n: float(d[c].mean()) for n, c in zip(names, columns)},
        "sexOffset": {"male": sex_coef * (1 - p_male), "female": sex_coef * (0 - p_male)},
        "residualSd": rmse,
        "predictionBySex": {s: {"mean": float(v.mean()), "sd": float(v.std(ddof=1))} for s, v in by_sex.items()},
        "cvR": cv_r,
        "cvRBySex": cv_r_by_sex,
        "ridgeAlpha": float(ridge.alpha_),
    }


def predict_from_model(model, regions, sex):
    out = model["intercept"] + model["sexOffset"][sex]
    for k, w in model["regionWeights"].items():
        out += w * (regions[k] - model["referenceScore"][k])
    return out


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("usage: fit_calibration.py features.csv output.json ENGINE_VERSION")
    src, dst = sys.argv[1], sys.argv[2]
    m = fit_calibration(pd.read_csv(src), engine_version=sys.argv[3])
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(m, f, indent=2, ensure_ascii=False)
        f.write("\n")
    male_r = f"{m['cvRBySex']['male']:.3f}" if m["cvRBySex"]["male"] is not None else "n/a"
    female_r = f"{m['cvRBySex']['female']:.3f}" if m["cvRBySex"]["female"] is not None else "n/a"
    print(
        f"n={m['n']}  CV r={m['cvR']:.3f} (male={male_r}, female={female_r})  "
        f"CV RMSE={m['residualSd']:.3f}  alpha={m['ridgeAlpha']:.3g}"
    )
