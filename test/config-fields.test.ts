import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ConfigError, loadConfig } from "../src/config.js";

function fixture(servicesYaml: string): { root: string; config: ReturnType<typeof loadConfig>; cleanup: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), "rc-config-"));
  mkdirSync(path.join(root, "config"), { recursive: true });
  writeFileSync(path.join(root, "config", "config.yaml"), "server:\n  host: 127.0.0.1\n  port: 8790\n");
  writeFileSync(path.join(root, "config", "services.yaml"), servicesYaml);
  try {
    const config = loadConfig(root);
    return { root, config, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

const BASE = `services:
  - id: my-service
    name: My Service
    start:
      command: /opt/my-service/start.sh
`;

describe("services file fields", () => {
  it("reads a select, secret, int and toggle field into one list", () => {
    const f = fixture(`${BASE}
    fields:
      - key: model
        type: select
        label: Model
        default: small
        options:
          - value: small
            label: Small
            args: ["--small"]
          - value: large
            label: Large
            args: ["--large"]
      - key: api_key
        type: secret
        label: API key
        env: MY_SERVICE_API_KEY
      - key: port
        type: int
        label: Port
        default: "8092"
        args: ["--port"]
      - key: debug
        type: toggle
        label: Debug
        true_args: ["--debug"]
`);
    try {
      const fields = f.config.services[0]?.fields ?? [];
      assert.deepEqual(fields.map((field) => field.kind), ["select", "secret", "int", "toggle"]);
      assert.equal(fields[0]?.options[1]?.args.join(" "), "--large");
      assert.equal(fields[1]?.env, "MY_SERVICE_API_KEY");
      assert.equal(fields[2]?.default, "8092");
      assert.deepEqual(fields[3]?.trueArgs, ["--debug"]);
    } finally {
      f.cleanup();
    }
  });

  it("normalizes the deprecated model: and api_key_env: spellings into fields", () => {
    const f = fixture(`${BASE}
    api_key_env: MY_SERVICE_API_KEY
    model:
      default: small
      options:
        - value: small
          label: Small
          args: ["--small"]
`);
    try {
      const fields = f.config.services[0]?.fields ?? [];
      assert.deepEqual(fields.map((field) => `${field.key}:${field.kind}`), ["model:select", "api_key:secret"]);
      assert.equal(fields[0]?.default, "small");
      assert.equal(fields[1]?.env, "MY_SERVICE_API_KEY");
    } finally {
      f.cleanup();
    }
  });

  it("rejects a select whose default is not one of its options", () => {
    assert.throws(
      () =>
        fixture(`${BASE}
    fields:
      - key: model
        type: select
        label: Model
        default: missing
        options:
          - value: small
            label: Small
`),
      ConfigError,
    );
  });

  it("rejects duplicate field keys", () => {
    assert.throws(
      () =>
        fixture(`${BASE}
    fields:
      - key: port
        type: int
        label: First
      - key: port
        type: int
        label: Second
`),
      /duplicate field keys: port/,
    );
  });

  it("rejects a field list that spells the same concept twice", () => {
    assert.throws(
      () =>
        fixture(`${BASE}
    api_key_env: MY_SERVICE_API_KEY
    fields:
      - key: api_key
        type: secret
        label: API key
        env: OTHER_ENV
`),
      /api_key_env: and a fields entry with key api_key cannot both be used/,
    );
  });

  it("rejects a secret field without an environment name", () => {
    assert.throws(
      () =>
        fixture(`${BASE}
    fields:
      - key: api_key
        type: secret
        label: API key
`),
      ConfigError,
    );
  });
});

describe("services include files", () => {
  function withIncludes(mainYaml: string, includes: Record<string, string>): ReturnType<typeof loadConfig> & { root: string } {
    const root = mkdtempSync(path.join(tmpdir(), "rc-include-"));
    mkdirSync(path.join(root, "config", "services.d"), { recursive: true });
    writeFileSync(path.join(root, "config", "config.yaml"), "server:\n  host: 127.0.0.1\n  port: 8790\n");
    writeFileSync(path.join(root, "config", "services.yaml"), mainYaml);
    for (const [name, body] of Object.entries(includes)) {
      writeFileSync(path.join(root, "config", "services.d", name), body);
    }
    return Object.assign(loadConfig(root), { root });
  }

  it("merges services.d definitions and marks them owned", () => {
    const config = withIncludes(BASE, {
      "extra.yaml": `services:
  - id: extra
    name: Extra
    start:
      command: /opt/extra/start.sh
`,
    });
    try {
      assert.deepEqual(config.services.map((service) => service.id), ["my-service", "extra"]);
      assert.deepEqual(config.ownedServiceIds, ["extra"]);
    } finally {
      rmSync(config.root, { recursive: true, force: true });
    }
  });

  it("refuses the same id in two files naming both", () => {
    assert.throws(
      () =>
        withIncludes(BASE, {
          "extra.yaml": BASE.replace("my-service", "my-service"),
        }),
      /duplicate service id my-service: defined in both .* and .*services\.d\/extra\.yaml/,
    );
  });

  it("refuses a broken include file by name", () => {
    assert.throws(
      () =>
        withIncludes(BASE, {
          "broken.yaml": "services:\n  - id: broken\n",
        }),
      /broken\.yaml/,
    );
  });
});

