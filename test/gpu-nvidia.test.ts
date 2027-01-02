import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseNvidiaSmiRows } from "../src/metrics/gpu.js";

const MiB = 1_048_576;

describe("parseNvidiaSmiRows", () => {
  it("parses a complete row and converts MiB to bytes", () => {
    const cards = parseNvidiaSmiRows("0, NVIDIA GeForce RTX 4090, 42, 8192, 24576, 67, 320.5\n");
    assert.equal(cards.length, 1);
    const metrics = cards[0]!;
    assert.equal(metrics.index, 0);
    assert.equal(metrics.source, "nvidia-smi");
    assert.equal(metrics.vendor, "nvidia");
    assert.equal(metrics.model, "NVIDIA GeForce RTX 4090");
    assert.equal(metrics.busyPercent, 42);
    assert.equal(metrics.vramUsedBytes, 8192 * MiB);
    assert.equal(metrics.vramTotalBytes, 24576 * MiB);
    assert.equal(metrics.temperaturesC["core"], 67);
    assert.equal(metrics.powerWatts, 320.5);
  });

  it("skips rows where no field answers", () => {
    const cards = parseNvidiaSmiRows(
      "0, NVIDIA GeForce RTX 4090, [Not Supported], [Not Supported], [Not Supported], [Not Supported], [Not Supported]\n",
    );
    assert.equal(cards.length, 0);
  });

  it("keeps the fields that do answer", () => {
    const cards = parseNvidiaSmiRows("0, NVIDIA GeForce RTX 4090, 10, [Not Supported], 24576, [Not Supported], 120");
    assert.equal(cards.length, 1);
    const metrics = cards[0]!;
    assert.equal(metrics.busyPercent, 10);
    assert.equal(metrics.vramTotalBytes, 24576 * MiB);
    assert.equal(metrics.vramUsedBytes, null);
    assert.equal(metrics.powerWatts, 120);
    assert.deepEqual(metrics.temperaturesC, {});
  });

  it("parses every card of a multi-GPU machine and keeps each index", () => {
    const cards = parseNvidiaSmiRows(
      [
        "0, Card A, 10, 100, 1000, 50, 100",
        "1, Card B, 90, 900, 1000, 80, 300",
      ].join("\n"),
    );
    assert.equal(cards.length, 2);
    assert.deepEqual(cards.map((card) => card.index), [0, 1]);
    assert.deepEqual(cards.map((card) => card.model), ["Card A", "Card B"]);
    assert.deepEqual(cards.map((card) => card.busyPercent), [10, 90]);
  });

  it("sorts by the reported index even when rows arrive out of order", () => {
    const cards = parseNvidiaSmiRows("2, Card C, 5, 5, 5, 5, 5\n0, Card A, 1, 1, 1, 1, 1\n");
    assert.deepEqual(cards.map((card) => card.index), [0, 2]);
    assert.deepEqual(cards.map((card) => card.model), ["Card A", "Card C"]);
  });

  it("returns nothing for empty or malformed output", () => {
    assert.deepEqual(parseNvidiaSmiRows(""), []);
    assert.deepEqual(parseNvidiaSmiRows("\n"), []);
    assert.deepEqual(parseNvidiaSmiRows("only-two,fields"), []);
  });
});