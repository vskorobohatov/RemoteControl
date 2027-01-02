import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRocmSmiCards } from "../src/metrics/gpu.js";

describe("parseRocmSmiCards", () => {
  const cardEntry = (busy: number, vramTotal: number, vramUsed: number) =>
    JSON.stringify({
      "GPU use (%)": busy,
      "VRAM Total Memory (B)": vramTotal,
      "VRAM Total Used Memory (B)": vramUsed,
      "GPU Temperature (C)": 55,
      "Average GPU Power (W)": 120,
    });

  it("parses a single card and maps its fields", () => {
    const cards = parseRocmSmiCards(JSON.stringify({ "0": JSON.parse(cardEntry(42, 17_179_869_184, 8_589_934_592)) }));
    assert.equal(cards.length, 1);
    const metrics = cards[0]!;
    assert.equal(metrics.index, 0);
    assert.equal(metrics.source, "rocm-smi");
    assert.equal(metrics.vendor, "amd");
    assert.equal(metrics.busyPercent, 42);
    assert.equal(metrics.vramTotalBytes, 17_179_869_184);
    assert.equal(metrics.vramUsedBytes, 8_589_934_592);
    assert.equal(metrics.powerWatts, 120);
    assert.equal(metrics.temperaturesC["GPU Temperature (C)"], 55);
  });

  it("parses every card of a multi-GPU machine, sorted by index", () => {
    const output = JSON.stringify({
      "1": JSON.parse(cardEntry(90, 17_179_869_184, 1_000)),
      "0": JSON.parse(cardEntry(10, 17_179_869_184, 2_000)),
    });
    const cards = parseRocmSmiCards(output);
    assert.deepEqual(cards.map((card) => card.index), [0, 1]);
    assert.deepEqual(cards.map((card) => card.busyPercent), [10, 90]);
  });

  it("skips entries that report nothing usable and non-object values", () => {
    const output = JSON.stringify({
      driver: "amdgpu",
      "0": { "some other key": 1 },
      "1": JSON.parse(cardEntry(50, 1000, 500)),
    });
    const cards = parseRocmSmiCards(output);
    assert.equal(cards.length, 1);
    assert.equal(cards[0]!.index, 1);
  });

  it("returns nothing for empty output", () => {
    assert.deepEqual(parseRocmSmiCards("{}"), []);
  });
});