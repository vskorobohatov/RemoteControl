import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { classifyCard, detectGpuCards, pickPrimaryCard, readCardInfo } from "../src/lib/gpuVendor.js";

const roots: string[] = [];

/** Builds a fake /sys/class/drm tree: card dirs with a device dir holding driver/vendor/device files. */
function fakeDrmRoot(cards: ReadonlyArray<{ dir: string; driver?: string; vendor?: string; device?: string }>): string {
  const root = mkdtempSync(path.join(tmpdir(), "rc-gpu-vendor-"));
  roots.push(root);
  for (const card of cards) {
    const deviceDir = path.join(root, card.dir, "device");
    mkdirSync(deviceDir, { recursive: true });
    if (card.driver !== undefined) {
      symlinkSync(card.driver, path.join(deviceDir, "driver"));
    }
    if (card.vendor !== undefined) {
      writeFileSync(path.join(deviceDir, "vendor"), card.vendor);
    }
    if (card.device !== undefined) {
      writeFileSync(path.join(deviceDir, "device"), card.device);
    }
  }
  /* Entries that are not cards must be ignored. */
  writeFileSync(path.join(root, "renderD128"), "");
  return root;
}

after(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("detectGpuCards", () => {
  it("classifies cards by driver symlink and ignores non-card entries", () => {
    const root = fakeDrmRoot([
      { dir: "card0", driver: "../../../bus/pci/drivers/amdgpu", vendor: "0x1002", device: "0x744c" },
      { dir: "card1", driver: "../../../bus/pci/drivers/nvidia", vendor: "0x10de", device: "0x2684" },
      { dir: "card2", driver: "../../../bus/pci/drivers/i915", vendor: "0x8086", device: "0xa081" },
    ]);

    const cards = detectGpuCards(root);
    assert.equal(cards.length, 3);
    assert.deepEqual(cards.map(classifyCard), ["amd", "nvidia", "intel"]);
    assert.equal(cards[0]!.pciDeviceId, "0x744c");
  });

  it("falls back to the PCI vendor id when the driver symlink is missing", () => {
    const root = fakeDrmRoot([{ dir: "card0", vendor: "0x10de", device: "0x2684" }]);
    assert.equal(classifyCard(detectGpuCards(root)[0]!), "nvidia");
  });

  it("returns nothing for a missing DRM root", () => {
    assert.deepEqual(detectGpuCards("/nonexistent/drm/root"), []);
  });
});

describe("classifyCard", () => {
  it("prefers the driver symlink over the vendor id", () => {
    const card = { deviceDir: "/x", driver: "nvidia", vendorId: "0x1002", pciDeviceId: null };
    assert.equal(classifyCard(card), "nvidia");
  });

  it("reports unknown for unrecognised drivers and vendors", () => {
    const card = { deviceDir: "/x", driver: "vc4", vendorId: "0x1234", pciDeviceId: null };
    assert.equal(classifyCard(card), "unknown");
  });

  it("reports unknown when neither signal is readable", () => {
    const card = { deviceDir: "/x", driver: null, vendorId: null, pciDeviceId: null };
    assert.equal(classifyCard(card), "unknown");
  });
});

describe("pickPrimaryCard", () => {
  it("prefers a discrete card over an integrated one", () => {
    const root = fakeDrmRoot([
      { dir: "card0", driver: "../../../bus/pci/drivers/i915", vendor: "0x8086" },
      { dir: "card1", driver: "../../../bus/pci/drivers/amdgpu", vendor: "0x1002" },
      { dir: "card2", driver: "../../../bus/pci/drivers/nvidia", vendor: "0x10de" },
    ]);
    const primary = pickPrimaryCard(detectGpuCards(root));
    assert.ok(primary !== null);
    /* amd and nvidia rank equally; the first in card order wins, so card1 (amd). */
    assert.equal(path.basename(path.dirname(primary.deviceDir)), "card1");
  });

  it("returns null for an empty list", () => {
    assert.equal(pickPrimaryCard([]), null);
  });
});

describe("readCardInfo", () => {
  it("returns null for a directory that does not exist", () => {
    assert.equal(readCardInfo("/nonexistent/device"), null);
  });

  it("reads the driver, vendor and device id", () => {
    const root = fakeDrmRoot([{ dir: "card0", driver: "amdgpu", vendor: "0x1002", device: "0x744c" }]);
    const info = readCardInfo(path.join(root, "card0", "device"));
    assert.ok(info !== null);
    assert.equal(info.driver, "amdgpu");
    assert.equal(info.vendorId, "0x1002");
    assert.equal(info.pciDeviceId, "0x744c");
  });
});