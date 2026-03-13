# app/train.py
from __future__ import annotations
import argparse
from .pipeline import Config, Trainer

# CLI entrypoint:
def main():
    p = argparse.ArgumentParser()
    p.add_argument("--config", default="app/config.yaml")
    args = p.parse_args()

    cfg = Config.load(args.config)
    tr = Trainer(cfg)
    wide = tr.run()
    print(f"Saved → {cfg.output_csv} | rows={len(wide)}")

if __name__ == "__main__":
    main()
