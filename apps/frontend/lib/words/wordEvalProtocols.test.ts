import { describe, expect, it } from "vitest";
import {
  buildEvalSteps,
  computeWilsonCi,
  evaluateSingleTrial,
  evaluateStreamSequence,
  sanitizeMetadataText,
  serializeEvalCsv,
  serializeEvalMarkdown,
  summarizeEvalSession,
  type EvalTrialRecord,
  type ExportedLiveEvalSession,
} from "./wordEvalProtocols";

describe("wordEvalProtocols", () => {
  it("builds complete guided step lists for all 5 live evaluation protocols", () => {
    expect(buildEvalSteps("unseen-signer", "pilot10")).toHaveLength(10);
    expect(buildEvalSteps("unseen-signer", "full40")).toHaveLength(40);
    expect(buildEvalSteps("u01-ood")).toHaveLength(15);
    expect(buildEvalSteps("u02-incomplete")).toHaveLength(10);
    const u03 = buildEvalSteps("u03-occlusion");
    expect(u03.filter((s) => s.expectedOutcome === "INVALID_INPUT")).toHaveLength(6);
    expect(u03.filter((s) => s.expectedOutcome === "RECOGNIZED")).toHaveLength(4);
    expect(buildEvalSteps("live-stream")).toHaveLength(4);
  });

  it("computes valid Wilson 95% confidence intervals", () => {
    const empty = computeWilsonCi(0, 0);
    expect(empty.rate).toBeNull();

    const full = computeWilsonCi(20, 20);
    expect(full.rate).toBe(1);
    expect(full.ciLow).toBeGreaterThan(0.8);
    expect(full.ciHigh).toBe(1);

    const partial = computeWilsonCi(1, 10);
    expect(partial.rate).toBe(0.1);
    expect(partial.ciLow!).toBeLessThan(0.1);
    expect(partial.ciHigh!).toBeGreaterThan(0.1);
  });

  it("evaluates U-01 OOD, U-03 occlusion, unseen-signer, and live-stream sequences accurately", () => {
    const [unseenStep] = buildEvalSteps("unseen-signer", "pilot10");
    expect(evaluateSingleTrial(unseenStep, "RECOGNIZED", unseenStep.expectedLabel!).passed).toBe(true);
    expect(evaluateSingleTrial(unseenStep, "RECOGNIZED", "Tidur").passed).toBe(false);

    const [oodStep] = buildEvalSteps("u01-ood");
    expect(evaluateSingleTrial(oodStep, "UNRECOGNIZED", null).passed).toBe(true);
    expect(evaluateSingleTrial(oodStep, "RECOGNIZED", "Halo").passed).toBe(false);

    const [u03Empty] = buildEvalSteps("u03-occlusion");
    expect(evaluateSingleTrial(u03Empty, "INVALID_INPUT", null).passed).toBe(true);
    expect(evaluateSingleTrial(u03Empty, "RECOGNIZED", "Apa").passed).toBe(false);

    const streamPerfect = evaluateStreamSequence(
      ["Halo", "Halo", "Makan", "Terima Kasih", "Tidur"],
      ["Halo", "Halo", "Makan", "Terima Kasih", "Tidur"],
    );
    expect(streamPerfect.passed).toBe(true);
    expect(streamPerfect.matchedCount).toBe(5);
    expect(streamPerfect.duplicateCount).toBe(0);

    const streamDup = evaluateStreamSequence(
      ["Halo", "Makan", "Tidur"],
      ["Halo", "Halo", "Makan", "Tidur"],
    );
    expect(streamDup.matchedCount).toBe(3);
    expect(streamDup.duplicateCount).toBe(1);
    expect(streamDup.passed).toBe(false);
  });

  it("sanitizes metadata and neutralizes CSV formula injection in exports", () => {
    expect(sanitizeMetadataText("=CMD|'/C calc'!A0", "P01")).toBe("CMDC calcA0");
    expect(sanitizeMetadataText("   ", "P01")).toBe("P01");

    const trials: EvalTrialRecord[] = [
      {
        trialId: "t1",
        stepId: "u01-word-1",
        stepTitle: "Kata Asing: Rumah",
        category: "Isyarat Luar 40 Kelas",
        expectedOutcome: "UNRECOGNIZED",
        expectedLabel: null,
        decision: "UNRECOGNIZED",
        predictedLabel: null,
        reason: "high_ood_energy",
        confidence: 0.42,
        margin: 0.11,
        energy: -2.1,
        topK: [],
        e2eMs: 420,
        endpointWaitMs: 400,
        inferenceMs: 1.2,
        processingMs: 1.8,
        frameCount: 24,
        passed: true,
        statusNote: "=HYPERLINK(\"http://evil\")",
        recordedAt: "2026-12-07T14:00:00.000Z",
      },
    ];
    const summary = summarizeEvalSession("u01-ood", trials);
    expect(summary.primaryMetric.rate).toBe(1);
    expect(summary.secondaryMetric?.rate).toBe(0);

    const exported: ExportedLiveEvalSession = {
      format: "signify-live-eval-session-v1",
      exportedAt: "2026-12-07T14:00:00.000Z",
      protocol: "u01-ood",
      modelVersion: "temporal-v2",
      featureVersion: "bisindo.xy49.v2",
      architecture: "lstm",
      inferenceDevice: "browser-onnx",
      metadata: {
        signerCode: "P01",
        lighting: "bright",
        background: "plain",
        distance: "normal",
        deviceLabel: "+MaliciousDevice",
        unseenPreset: "pilot10",
      },
      telemetry: {
        coldStartMs: 1500,
        extractFps: 12.4,
        extractMsP95: 80,
        sampledFrames: 120,
        droppedWhileExtracting: 3,
        userAgent: "TestAgent",
      },
      summary,
      trials,
    };

    const csv = serializeEvalCsv(exported);
    expect(csv).toContain("'+MaliciousDevice");
    expect(csv).toContain("'=HYPERLINK");

    const md = serializeEvalMarkdown(exported);
    expect(md).toContain("u01-ood");
    expect(md).toContain("temporal-v2");
    expect(md).toContain("PASS");
  });
});
