# app/model_utils.py
from __future__ import annotations
from typing import List, Tuple
import numpy as np

# ---------------------------------------------------------------------
# Croston (classic / SBA) core
# ---------------------------------------------------------------------
def _croston_core(y: np.ndarray, alpha: float = 0.1, bias_adj: str = "classic"):
    """
    Returns:
      fitted: in-sample one-step-ahead predictions (len=n)
      last_state: last forecast level to be used as constant future forecast
    bias_adj: "classic" or "sba"
    """
    y = np.asarray(y, dtype=float)
    n = len(y)
    fitted = np.zeros(n, dtype=float)

    nz = np.where(y > 0)[0]
    if len(nz) == 0:
        return fitted, 0.0

    z = y[nz[0]]  # demand size level
    p = 1.0       # inter-arrival interval level
    q = 1         # time since last demand

    f_prev = z / max(p, 1e-12)
    if bias_adj == "sba":
        f_prev *= (1.0 - alpha / 2.0)

    for t in range(n):
        fitted[t] = f_prev
        if y[t] > 0:
            z = alpha * y[t] + (1.0 - alpha) * z
            p = alpha * q + (1.0 - alpha) * p
            q = 1
        else:
            q += 1

        f = z / max(p, 1e-12)
        if bias_adj == "sba":
            f *= (1.0 - alpha / 2.0)
        f_prev = f

    return fitted, f_prev


def _croston_optimized_alpha(y: np.ndarray, grid, variant: str = "classic"):
    """
    Search alpha on a grid to minimize SSE on in-sample fitted values.
    Returns: (best_fitted, best_last_state, best_alpha)
    """
    y = np.asarray(y, dtype=float)
    best_alpha = None
    best_sse = np.inf
    best_fit = None
    best_last = None

    for a in grid:
        fit, last = _croston_core(y, alpha=float(a), bias_adj=("sba" if variant == "sba" else "classic"))
        sse = np.nansum((y - fit) ** 2)
        if sse < best_sse:
            best_alpha = float(a)
            best_sse = sse
            best_fit = fit
            best_last = last

    return best_fit, best_last, best_alpha


def rolling_croston(y_tr, y_te, grid, variant: str = "classic"):
    """
    Rolling evaluation (walk-forward) for Croston variants.
    Returns: (preds_for_test, list_of_alphas)
    """
    hist = np.asarray(y_tr, dtype=float).copy()
    y_te = np.asarray(y_te, dtype=float)
    preds, alphas = [], []
    for i in range(len(y_te)):
        _, _, a = _croston_optimized_alpha(hist, grid, variant)
        _, last = _croston_core(hist, alpha=a, bias_adj=("sba" if variant == "sba" else "classic"))
        preds.append(float(last))
        alphas.append(float(a))
        hist = np.append(hist, y_te[i])
    return np.asarray(preds, dtype=float), alphas


# ---------------------------------------------------------------------
# Teunter–Syntetos–Babai (TSB)
# ---------------------------------------------------------------------
def tsb_fit(y: np.ndarray, alpha_d: float = 0.3, alpha_p: float = 0.1):
    """
    TSB model for intermittent demand.
    Returns:
      fitted: in-sample one-step-ahead predictions
      last_state: last forecast level*probability
    """
    y = np.asarray(y, dtype=float)
    n = len(y)
    fitted = np.zeros(n, dtype=float)

    nz = np.where(y > 0)[0]
    if len(nz) == 0:
        return fitted, 0.0

    z = y[nz[0]]  # demand size level
    p = 1.0       # demand occurrence probability
    f_prev = p * z

    for t in range(n):
        fitted[t] = f_prev
        I = 1.0 if y[t] > 0 else 0.0
        p = alpha_p * I + (1.0 - alpha_p) * p
        if I > 0:
            z = alpha_d * y[t] + (1.0 - alpha_d) * z
        f_prev = p * z

    return fitted, f_prev


def tsb_grid(y, grid_d, grid_p):
    """
    Grid search over alpha_d and alpha_p. Returns (best_fit, best_last, best_alpha_d, best_alpha_p).
    """
    y = np.asarray(y, dtype=float)
    best = (None, None, None, None)
    best_sse = np.inf
    for ad in grid_d:
        for ap in grid_p:
            fit, last = tsb_fit(y, float(ad), float(ap))
            sse = np.nansum((y - fit) ** 2)
            if sse < best_sse:
                best = (fit, last, float(ad), float(ap))
                best_sse = sse
    return best


def rolling_tsb(y_tr, y_te, grid_d, grid_p):
    """
    Rolling evaluation (walk-forward) for TSB.
    Returns: (preds_for_test, list_of(alpha_d, alpha_p))
    """
    hist = np.asarray(y_tr, dtype=float).copy()
    y_te = np.asarray(y_te, dtype=float)
    preds, pairs = [], []
    for i in range(len(y_te)):
        _, _, ad, ap = tsb_grid(hist, grid_d, grid_p)
        _, last = tsb_fit(hist, ad, ap)
        preds.append(float(last))
        pairs.append((float(ad), float(ap)))
        hist = np.append(hist, y_te[i])
    return np.asarray(preds, dtype=float), pairs
