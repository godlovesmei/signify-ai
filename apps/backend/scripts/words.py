"""Temporal pipeline commands; run from repository root. Never imports legacy YOLO."""
import argparse
import json
from pathlib import Path
import sys

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parents[1]
sys.path.insert(0, str(BACKEND))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check-gpu", help="Execute a CUDA kernel; fail if no GPU is usable.")
    assets = commands.add_parser("assets")
    assets.add_argument("--directory", type=Path, default=ROOT / "models/mediapipe-v1")
    prepare = commands.add_parser("prepare")
    prepare.add_argument("--raw", type=Path, default=ROOT / "data/bisindo_kata/raw_video")
    prepare.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    prepare.add_argument("--groups", type=Path)
    prepare.add_argument("--allow-unverified-source-groups", action="store_true")
    prepare.add_argument("--seed", type=int, default=17)
    extract = commands.add_parser("extract")
    extract.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    extract.add_argument("--assets", type=Path, default=ROOT / "models/mediapipe-v1")
    extract.add_argument("--workers", type=int, choices=range(1, 9), default=2)
    extract.add_argument("--pilot-per-class", type=int)
    train = commands.add_parser("train")
    train.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    train.add_argument("--output", type=Path, default=ROOT / "models/words/baseline-v1")
    train.add_argument("--architectures", nargs="+", choices=("lstm", "gru", "mean"), default=["lstm", "gru", "mean"])
    train.add_argument("--epochs", type=int, default=100)
    train.add_argument("--batch-size", type=int, default=16)
    train.add_argument("--hidden-size", type=int, choices=(64, 128), default=64)
    train.add_argument("--seed", type=int, default=17)
    train.add_argument("--device", default="cuda:0")
    evaluate = commands.add_parser("evaluate")
    evaluate.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    evaluate.add_argument("--artifact", type=Path, default=ROOT / "models/words/baseline-v1")
    evaluate.add_argument("--device", default="cuda:0")
    parity_export = commands.add_parser("parity-export")
    parity_export.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    parity_export.add_argument("--assets", type=Path, default=ROOT / "models/mediapipe-v1")
    parity_export.add_argument("--output", type=Path, default=ROOT / "data/bisindo_kata/parity_v1")
    parity_export.add_argument("--pilot-per-class", type=int)
    parity_compare = commands.add_parser("parity-compare")
    parity_compare.add_argument("--fixtures", type=Path, default=ROOT / "data/bisindo_kata/parity_v1")
    parity_compare.add_argument("--browser-results", type=Path, required=True)
    parity_compare.add_argument("--artifact", type=Path, default=ROOT / "models/words/baseline-v1")
    parity_compare.add_argument("--output", type=Path, default=ROOT / "data/bisindo_kata/parity_v1/parity_report.json")
    args = parser.parse_args()
    if args.command == "check-gpu":
        import torch
        from app.words.model import require_cuda
        device = require_cuda()
        print(json.dumps({"device": str(device), "name": torch.cuda.get_device_name(device),
                          "torch": torch.__version__, "cuda_build": torch.version.cuda,
                          "total_memory_bytes": torch.cuda.get_device_properties(device).total_memory,
                          "kernel_verified": True}))
    elif args.command == "assets":
        from training.words.extraction import fetch_assets
        print(json.dumps(fetch_assets(args.directory), indent=2))
    elif args.command == "prepare":
        from training.words.data import prepare as run
        result = run(args.raw, args.work, args.groups, args.allow_unverified_source_groups, args.seed)
        print(json.dumps({"videos": len(result["rows"]), "status": result["split_status"],
                          "manifest_hash": result["manifest_hash"]}))
    elif args.command == "extract":
        from training.words.extraction import extract_dataset
        extract_dataset(args.work, args.assets, args.workers, args.pilot_per_class)
    elif args.command == "train":
        from training.words.training import train_models
        train_models(args.work, args.output, args.architectures, args.epochs, args.batch_size,
                     args.hidden_size, args.seed, args.device)
    elif args.command == "evaluate":
        from training.words.training import evaluate_test
        evaluate_test(args.work, args.artifact, args.device)
    elif args.command == "parity-export":
        from training.words.parity import export_fixtures
        print(json.dumps(export_fixtures(args.work, args.assets, args.output, args.pilot_per_class), indent=2))
    elif args.command == "parity-compare":
        from training.words.parity import compare
        print(json.dumps(compare(args.fixtures, args.browser_results, args.artifact, args.output), indent=2))


if __name__ == "__main__":
    main()
