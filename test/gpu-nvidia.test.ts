import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseNvidiaSmiOutput } from "../src/metrics/gpu.js";

const MiB = 1_048_576;

describe("parseNvidiaSmiOutput", () => {
  it("parses a complete row and converts MiB to bytes", () => {
    const metrics = parseNvidiaSmiOutput("NVIDIA GeForce RTX 4090, 42, 8192, 24576, 67, 320.5\n");
    assert.ok(metrics !== null);
    assert.equal(metrics.present, true);
    assert.equal(metrics.source, "nvidia-smi");
    assert.equal(metrics.vendor, "nvidia");
    assert.equal(metrics.model, "NVIDIA GeForce RTX 4090");
    assert.equal(metrics.busyPercent, 42);
    assert.equal(metrics.vramUsedBytes, 8192 * MiB);
    assert.equal(metrics.vramTotalBytes, 24576 * MiB);
    assert.equal(metrics.temperaturesC["core"], 67);
    assert.equal(metrics.powerWatts, 320.5);
  });

  it("returns null when no field answers", () => {
    const metrics = parseNvidiaSmiOutput(
      "NVIDIA GeForce RTX 4090, [Not Supported], [Not Supported], [Not Supported], [Not Supported], [Not Supported]",
    );
    assert.equal(metrics, null);
  });

  it("keeps the fields that do answer", () => {
    const metrics = parseNvidiaSmiOutput("NVIDIA GeForce RTX 4090, 10, [Not Supported], 24576, [Not Supported], 120");
    assert.ok(metrics !== null);
    assert.equal(metrics.busyPercent, 10);
    assert.equal(metrics.vramTotalBytes, 24576 * MiB);
    assert.equal(metrics.vramUsedBytes, null);
    assert.equal(metrics.powerWatts, 120);
    assert.deepEqual(metrics.temperaturesC, {});
  });

  it("uses the first row when several cards report", () => {
    const metrics = parseNvidiaSmiOutput("Card A, 1, 1, 1, 1, 1\nCard B, 99, 99, 99, 99, 99\n");
    assert.ok(metrics !== null);
    assert.equal(metrics.model, "Card A");
    assert.equal(metrics.busyPercent, 1);
  });

  it("returns null for empty or malformed output", () => {
    assert.equal(parseNvidiaSmiOutput(""), null);
    assert.equal(parseNvidiaSmiOutput("\n"), null);
    assert.equal(parseNvidiaSmiOutput("only-two,fields"), null);
  });
});