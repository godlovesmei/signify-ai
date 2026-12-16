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
    prepare.add_argument("--feature-version", default="bisindo.xy49.v1")
    extract = commands.add_parser("extract")
    extract.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    extract.add_argument("--assets", type=Path, default=ROOT / "models/mediapipe-v1")
    extract.add_argument("--workers", type=int, choices=range(1, 9), default=2)
    extract.add_argument("--pilot-per-class", type=int)
    extract.add_argument("--feature-version")
    recompute = commands.add_parser("recompute-features")
    recompute.add_argument("--source-work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    recompute.add_argument("--target-work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v2")
    recompute.add_argument("--feature-version", default="bisindo.xy49.v2")
    train = commands.add_parser("train")
    train.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    train.add_argument("--output", type=Path, default=ROOT / "models/words/baseline-v1")
    train.add_argument(
        "--architectures",
        nargs="+",
        choices=("lstm", "gru", "mean", "mstcn_attn", "conformer_lite", "bilstm_attn", "bigru_attn"),
        default=["lstm", "gru", "mean"],
    )
    train.add_argument("--epochs", type=int, default=100)
    train.add_argument("--batch-size", type=int, default=16)
    train.add_argument("--hidden-size", type=int, choices=(64, 96, 128), default=64)
    train.add_argument("--seed", type=int, default=17)
    train.add_argument("--device", default="cuda:0")
    train.add_argument("--augment", action="store_true")
    train.add_argument("--augment-profile", choices=("v2", "v3"), default="v2")
    train.add_argument("--label-smoothing", type=float, default=0.0)
    train.add_argument("--calibrate-ood", action="store_true")
    imp_exports = commands.add_parser(
        "import-exports",
        help="Import verified Bunga dataset export ZIP(s) into MediaPipe xy49 feature caches.",
    )
    imp_exports.add_argument("--exports-dir", type=Path, required=True)
    imp_exports.add_argument("--output", type=Path, default=ROOT / "data/bisindo_kata/contributions_v3")
    imp_exports.add_argument("--assets", type=Path, default=ROOT / "models/mediapipe-v1")
    imp_exports.add_argument("--feature-version", default="bisindo.xy49.v2")
    imp_exports.add_argument("--allow-mirrored", action="store_true")
    prep_ms = commands.add_parser(
        "prepare-multisigner",
        help="Build hash-locked multi-signer manifest combining Kaggle, Bunga exports, and external staging.",
    )
    prep_ms.add_argument("--base-work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v2")
    prep_ms.add_argument("--output-work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v3")
    prep_ms.add_argument("--contributions-report", type=Path)
    prep_ms.add_argument("--external-staging", type=Path, default=ROOT / "data/external_staging")
    prep_ms.add_argument("--mode", choices=("production", "cross_signer"), default="production")
    prep_ms.add_argument("--holdout-signer", type=str)
    prep_ms.add_argument("--feature-version", default="bisindo.xy49.v2")
    train_v3 = commands.add_parser(
        "train-v3",
        help="Train multi-signer temporal-v3 models with signer-balanced sampling, v3 aug, and real OOD calibration.",
    )
    train_v3.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v3")
    train_v3.add_argument("--output", type=Path, default=ROOT / "models/words/temporal-v3")
    train_v3.add_argument(
        "--architectures",
        nargs="+",
        choices=("lstm", "gru", "mstcn_attn", "conformer_lite", "bilstm_attn", "bigru_attn"),
        default=["bilstm_attn", "bigru_attn", "mstcn_attn", "conformer_lite"],
    )
    train_v3.add_argument("--epochs", type=int, default=120)
    train_v3.add_argument("--batch-size", type=int, default=16)
    train_v3.add_argument("--hidden-size", type=int, choices=(64, 96, 128), default=96)
    train_v3.add_argument("--seed", type=int, default=17)
    train_v3.add_argument("--device", default="cuda:0")
    train_v3.add_argument("--augment-profile", choices=("v2", "v3"), default="v3")
    train_v3.add_argument("--label-smoothing", type=float, default=0.1)
    train_v3.add_argument("--no-signer-balanced", action="store_true")
    train_v3.add_argument(
        "--fixed-refit-epochs",
        type=int,
        default=None,
        help="Skip candidate selection and directly refit a single CV-locked architecture for this many epochs.",
    )
    eval_v3 = commands.add_parser(
        "evaluate-v3",
        help="Evaluate a frozen artifact on a cross-signer 40-class held-out test split.",
    )
    eval_v3.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v3")
    eval_v3.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v3")
    eval_v3.add_argument("--device", default="cuda:0")
    eval_v3.add_argument(
        "--allow-cross-manifest",
        action="store_true",
        help="Read-only evaluation of a frozen baseline artifact (e.g. temporal-v2) against a different manifest; requires --report-out.",
    )
    eval_v3.add_argument("--report-out", type=Path)
    eval_v3.add_argument("--predictions-out", type=Path)
    export = commands.add_parser("export-onnx")
    export.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v2")
    export.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
    export.add_argument("--output-onnx", type=Path)
    export.add_argument("--parity-samples-out", type=Path)
    evaluate = commands.add_parser("evaluate")
    evaluate.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v1")
    evaluate.add_argument("--artifact", type=Path, default=ROOT / "models/words/baseline-v1")
    evaluate.add_argument("--device", default="cuda:0")
    eval_ood = commands.add_parser("eval-ood")
    eval_ood.add_argument("--ood-dir", type=Path, required=True)
    eval_ood.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
    eval_ood.add_argument("--device", default="cpu")
    eval_report = commands.add_parser("eval-report")
    eval_report.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v2")
    eval_report.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
    eval_report.add_argument("--output", type=Path, default=ROOT / "docs/ai-evaluation/temporal-v2")
    eval_report.add_argument("--device", default="cpu")
    eval_stress = commands.add_parser("eval-stress")
    eval_stress.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v2")
    eval_stress.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
    eval_stress.add_argument("--output", type=Path, default=ROOT / "docs/ai-evaluation/temporal-v2/stress_report.json")
    eval_stress.add_argument("--split", choices=("validation", "test"), default="test")
    eval_stress.add_argument("--seed", type=int, default=17)
    eval_stress.add_argument("--device", default="cpu")
    eval_stream = commands.add_parser("eval-stream")
    eval_stream.add_argument("--work", type=Path, default=ROOT / "data/bisindo_kata/temporal_v2")
    eval_stream.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
    eval_stream.add_argument("--output", type=Path, default=ROOT / "docs/ai-evaluation/temporal-v2/synthetic_stream_report.json")
    eval_stream.add_argument("--split", choices=("validation", "test"), default="test")
    eval_stream.add_argument("--streams", type=int, default=20)
    eval_stream.add_argument("--words-per-stream", type=int, default=5)
    eval_stream.add_argument("--seed", type=int, default=17)
    eval_stream.add_argument("--device", default="cpu")
    extract_ext = commands.add_parser("extract-external")
    extract_ext.add_argument("--video-dir", type=Path, required=True)
    extract_ext.add_argument("--output", type=Path, required=True)
    extract_ext.add_argument("--assets", type=Path, default=ROOT / "models/mediapipe-v1")
    eval_live = commands.add_parser("eval-live-sessions")
    eval_live.add_argument("--sessions-dir", type=Path, required=True)
    eval_live.add_argument("--output", type=Path, default=ROOT / "docs/ai-evaluation/temporal-v2/live_sessions_summary.json")
    eval_live.add_argument("--artifact", type=Path, default=ROOT / "models/words/temporal-v2")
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
        result = run(args.raw, args.work, args.groups, args.allow_unverified_source_groups, args.seed,
                     feature_version=args.feature_version)
        print(json.dumps({"videos": len(result["rows"]), "status": result["split_status"],
                          "feature_version": result["feature_version"],
                          "manifest_hash": result["manifest_hash"]}))
    elif args.command == "extract":
        from training.words.extraction import extract_dataset
        extract_dataset(args.work, args.assets, args.workers, args.pilot_per_class,
                        feature_version=args.feature_version)
    elif args.command == "recompute-features":
        from training.words.extraction import recompute_features
        summary = recompute_features(args.source_work, args.target_work, feature_version=args.feature_version)
        print(json.dumps({
            "feature_version": summary["feature_version"],
            "original_by_split": summary["original_by_split"],
            "usable_by_split": summary["usable_by_split"],
            "usable_total": sum(summary["usable_by_split"].values()),
        }, indent=2))
    elif args.command == "train":
        from training.words.training import train_models
        train_models(args.work, args.output, args.architectures, args.epochs, args.batch_size,
                     args.hidden_size, args.seed, args.device,
                     augment=args.augment, augment_profile=args.augment_profile,
                     label_smoothing=args.label_smoothing, calibrate_ood=args.calibrate_ood)
    elif args.command == "import-exports":
        from training.words.contributions_import import import_export_zips
        summary = import_export_zips(
            args.exports_dir,
            args.output,
            args.assets,
            feature_version=args.feature_version,
            reject_mirrored=not args.allow_mirrored,
        )
        print(json.dumps({
            "zip_files": summary["zip_files"],
            "total_canonical": summary["total_canonical"],
            "usable": summary["usable"],
            "unusable": summary["unusable"],
            "likely_mirrored_flagged": summary["likely_mirrored_flagged"],
            "usable_by_signer": summary["usable_by_signer"],
            "unusable_by_reason": summary["unusable_by_reason"],
        }, indent=2))
    elif args.command == "prepare-multisigner":
        from training.words.contributions_import import prepare_multisigner_dataset
        manifest = prepare_multisigner_dataset(
            args.base_work,
            args.output_work,
            contributions_report=args.contributions_report,
            external_staging=args.external_staging if args.external_staging and args.external_staging.exists() else None,
            mode=args.mode,
            holdout_signer=args.holdout_signer,
            feature_version=args.feature_version,
        )
        print(json.dumps({
            "mode": manifest["mode"],
            "split_status": manifest["split_status"],
            "train_signers": manifest["train_signers"],
            "counts_by_split": manifest["counts_by_split"],
            "counts_by_signer": manifest["counts_by_signer"],
            "unseen_val_count": manifest["unseen_val_count"],
            "ood_val_count": manifest["ood_val_count"],
            "holdout_unusable_count": manifest["holdout_unusable_count"],
            "manifest_hash": manifest["manifest_hash"],
        }, indent=2))
    elif args.command == "train-v3":
        from training.words.training import train_multisigner_models
        meta = train_multisigner_models(
            args.work,
            args.output,
            args.architectures,
            epochs=args.epochs,
            batch_size=args.batch_size,
            hidden_size=args.hidden_size,
            seed=args.seed,
            device=args.device,
            augment_profile=args.augment_profile,
            label_smoothing=args.label_smoothing,
            signer_balanced=not args.no_signer_balanced,
            fixed_refit_epochs=args.fixed_refit_epochs,
        )
        print(json.dumps({
            "model_version": meta["model_version"],
            "architecture": meta["architecture"],
            "release_stage": meta["release_stage"],
            "policy": meta["policy"],
            "artifact_hash": meta["artifact_hash"],
        }, indent=2))
    elif args.command == "evaluate-v3":
        from training.words.training import evaluate_multisigner_test
        report = evaluate_multisigner_test(
            args.work,
            args.artifact,
            device=args.device,
            allow_cross_manifest=args.allow_cross_manifest,
            report_path=args.report_out,
            predictions_path=args.predictions_out,
        )
        print(json.dumps({
            "model_version": report["model_version"],
            "holdout_signer": report["holdout_signer"],
            "signer_independent": report["signer_independent"],
            "cross_manifest_eval": report["cross_manifest_eval"],
            "usable_test_samples": report["usable_test_samples"],
            "all_test_attempts": report["all_test_attempts"],
            "invalid_input_count": report["invalid_input_count"],
            "accuracy": report["classifier_on_usable_input"]["accuracy"],
            "macro_f1": report["classifier_on_usable_input"]["macro_f1"],
            "covered_classes": report["classifier_on_usable_input"]["covered_classes"],
            "covered_class_macro_f1": report["classifier_on_usable_input"]["covered_class_macro_f1"],
            "final_success_on_usable_input": report["final_success_on_usable_input"],
            "final_success_all_attempts": report["final_success_all_attempts"],
            "false_reject_on_usable_input": report["false_reject_on_usable_input"],
            "accepted_precision": report["accepted_precision"],
        }, indent=2))
    elif args.command == "export-onnx":
        from training.words.training import export_onnx
        print(json.dumps(export_onnx(args.work, args.artifact, args.output_onnx, args.parity_samples_out), indent=2))
    elif args.command == "evaluate":
        from training.words.training import evaluate_test
        evaluate_test(args.work, args.artifact, args.device)
    elif args.command == "eval-ood":
        from training.words.training import evaluate_ood_npz_dir
        print(json.dumps(evaluate_ood_npz_dir(args.ood_dir, args.artifact, args.device), indent=2))
    elif args.command == "eval-report":
        from training.words.evaluation import build_offline_audit_report
        report = build_offline_audit_report(args.work, args.artifact, args.output, args.device)
        print(json.dumps({
            "model_version": report["model_version"],
            "table_3_8_metrics": report["table_3_8_metrics"],
            "confused_pairs": report["confused_pairs"],
            "charts": report["charts"],
        }, indent=2))
    elif args.command == "eval-stress":
        from training.words.evaluation import run_perturbation_stress_test
        report = run_perturbation_stress_test(
            args.work, args.artifact, args.output, split=args.split, device=args.device, seed=args.seed
        )
        print(json.dumps({
            "clip_count": report["clip_count"],
            "chart": report["chart"],
            "conditions": [
                {
                    "key": c["key"],
                    "final_success": c["final_success"]["rate"],
                    "accuracy_usable": c["classifier_accuracy_usable"]["rate"],
                    "invalid_rate": c["invalid_input"]["rate"],
                }
                for c in report["conditions"]
            ],
        }, indent=2))
    elif args.command == "eval-stream":
        from training.words.evaluation import run_synthetic_stream_eval
        report = run_synthetic_stream_eval(
            args.work,
            args.artifact,
            args.output,
            split=args.split,
            num_streams=args.streams,
            words_per_stream=args.words_per_stream,
            seed=args.seed,
            device=args.device,
        )
        print(json.dumps({
            "streams_evaluated": report["streams_evaluated"],
            "classes_covered": report["classes_covered"],
            "metrics": report["metrics"],
        }, indent=2))
    elif args.command == "extract-external":
        from training.words.evaluation import extract_external_video_dir
        print(json.dumps(extract_external_video_dir(args.video_dir, args.output, args.assets), indent=2))
    elif args.command == "eval-live-sessions":
        from training.words.evaluation import aggregate_live_eval_sessions
        print(json.dumps(aggregate_live_eval_sessions(args.sessions_dir, args.output, args.artifact), indent=2))
    elif args.command == "parity-export":
        from training.words.parity import export_fixtures
        print(json.dumps(export_fixtures(args.work, args.assets, args.output, args.pilot_per_class), indent=2))
    elif args.command == "parity-compare":
        from training.words.parity import compare
        print(json.dumps(compare(args.fixtures, args.browser_results, args.artifact, args.output), indent=2))


if __name__ == "__main__":
    main()
