import argparse
import json
from pathlib import Path

from ..schemas.inputs import Benchmark
from .bench import benchmark, export


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seeds", type=int, default=10)
    parser.add_argument("--scenario", default="ALL")
    parser.add_argument("--hours", type=int, default=72)
    args = parser.parse_args()
    report = benchmark(
        Benchmark(scenario=args.scenario, seeds=args.seeds, horizon_hours=args.hours)
    )
    Path("benchmark.json").write_text(json.dumps(report, indent=2))
    Path("benchmark.csv").write_text(export(report))
    for row in report["scenarios"]:
        print(
            row["scenario"],
            {
                s["strategy"]: round(s["metrics"]["fulfilled_pct"]["mean"], 2)
                for s in row["strategies"]
            },
        )


if __name__ == "__main__":
    main()
