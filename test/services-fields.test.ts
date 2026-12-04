import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnknownFieldChoiceError, UnexpectedFieldValueError, InvalidFieldValueError } from "../src/services/errors.js";
import { resolveFieldInputs, resolveSecretEnv } from "../src/services/fields.js";
import type { ServiceField, ServiceStartConfig } from "../src/services/types.js";

const start: ServiceStartConfig = {
  command: "setup.sh",
  args: ["--api-key", "secret", "--port", "8092"],
  env: {},
};

const fields: ServiceField[] = [
  {
    key: "model",
    kind: "select",
    label: "Model",
    default: "qwen-iq3",
    options: [
      { value: "coder-iq1", label: "coder IQ1_M", args: ["--family", "coder", "--model", "IQ1_M"] },
      { value: "qwen-iq3", label: "qwen IQ3_XXS", args: ["--family", "qwen", "--model", "IQ3_XXS", "--yes"] },
    ],
    env: null,
    args: [],
    trueArgs: [],
  },
  {
    key: "api_key",
    kind: "secret",
    label: "API key",
    default: null,
    options: [],
    env: "MY_SERVICE_API_KEY",
    args: [],
    trueArgs: [],
  },
];

describe("resolveFieldInputs", () => {
  it("leaves the argv of a service without fields untouched", () => {
    const resolved = resolveFieldInputs("plain", start, [], {}, {});
    assert.deepEqual(resolved.values, {});
    assert.equal(resolved.args.join(" "), start.args.join(" "));
  });

  it("falls back to the configured default when nothing was asked or started before", () => {
    const resolved = resolveFieldInputs("my-service", start, fields, {}, {});
    assert.equal(resolved.values.model, "qwen-iq3");
    assert.equal(resolved.args.at(-1), "--yes");
  });

  it("reuses the value of the last start when the browser does not choose one", () => {
    const resolved = resolveFieldInputs("my-service", start, fields, {}, { model: "coder-iq1" });
    assert.equal(resolved.values.model, "coder-iq1");
    assert.equal(resolved.args.at(-1), "IQ1_M");
  });

  it("prefers the value the browser asked for over the one that ran last", () => {
    const resolved = resolveFieldInputs("my-service", start, fields, { model: "coder-iq1" }, { model: "qwen-iq3" });
    assert.equal(resolved.values.model, "coder-iq1");
  });

  it("appends field argv after the configured one, keeping the api key and port", () => {
    const resolved = resolveFieldInputs("my-service", start, fields, { model: "coder-iq1" }, {});
    assert.equal(
      resolved.args.join(" "),
      [...start.args, "--family", "coder", "--model", "IQ1_M"].join(" "),
    );
  });

  it("never puts a secret into argv or the reported values", () => {
    const resolved = resolveFieldInputs("my-service", start, fields, { api_key: "typed-key" }, {});
    assert.ok(!resolved.args.includes("typed-key"));
    assert.equal(resolved.values.api_key, undefined);
  });

  it("copies the configured argv so a later start is not affected by the choice", () => {
    const resolved = resolveFieldInputs("my-service", start, fields, { model: "coder-iq1" }, {});
    assert.equal(start.args.length, 4);
    assert.equal(resolved.args.length, 8);
  });

  it("rejects a choice the service does not offer", () => {
    try {
      resolveFieldInputs("my-service", start, fields, { model: "turbo" }, {});
      throw new Error("no error thrown");
    } catch (error) {
      assert.ok(error instanceof UnknownFieldChoiceError);
      assert.equal((error as UnknownFieldChoiceError).fieldKey, "model");
      assert.equal((error as UnknownFieldChoiceError).choice, "turbo");
    }
  });

  it("rejects a remembered choice that the service stopped offering", () => {
    try {
      resolveFieldInputs("my-service", start, fields, {}, { model: "retired-model" });
      throw new Error("no error thrown");
    } catch (error) {
      assert.ok(error instanceof UnknownFieldChoiceError);
      assert.equal((error as UnknownFieldChoiceError).choice, "retired-model");
    }
  });

  it("rejects a value for a field the service does not declare", () => {
    try {
      resolveFieldInputs("my-service", start, fields, { nope: "x" }, {});
      throw new Error("no error thrown");
    } catch (error) {
      assert.ok(error instanceof UnexpectedFieldValueError);
      assert.equal((error as UnexpectedFieldValueError).fieldKey, "nope");
    }
  });

  it("appends toggle argv only when the toggle is on", () => {
    const debug: ServiceField = {
      key: "debug",
      kind: "toggle",
      label: "Debug",
      default: null,
      options: [],
      env: null,
      args: [],
      trueArgs: ["--debug"],
    };
    assert.deepEqual(resolveFieldInputs("my-service", start, [debug], { debug: "true" }, {}).args.slice(4), ["--debug"]);
    assert.deepEqual(resolveFieldInputs("my-service", start, [debug], { debug: "false" }, {}).args.slice(4), []);
    assert.equal(resolveFieldInputs("my-service", start, [debug], { debug: "on" }, {}).values.debug, "true");
  });

  it("rejects a non-boolean toggle and a non-integer int", () => {
    const debug: ServiceField = { key: "debug", kind: "toggle", label: "Debug", default: null, options: [], env: null, args: [], trueArgs: [] };
    const port: ServiceField = { key: "port", kind: "int", label: "Port", default: null, options: [], env: null, args: ["--port"], trueArgs: [] };
    assert.throws(() => resolveFieldInputs("my-service", start, [debug], { debug: "maybe" }, {}), InvalidFieldValueError);
    assert.throws(() => resolveFieldInputs("my-service", start, [port], { port: "80ab" }, {}), InvalidFieldValueError);
  });

  it("places an int field's argv prefix before its value", () => {
    const port: ServiceField = { key: "port", kind: "int", label: "Port", default: null, options: [], env: null, args: ["--port"], trueArgs: [] };
    assert.deepEqual(resolveFieldInputs("my-service", start, [port], { port: "9000" }, {}).args.slice(4), ["--port", "9000"]);
  });

  it("keeps the argv of every field in declared order", () => {
    const extra: ServiceField = { key: "verbose", kind: "toggle", label: "Verbose", default: null, options: [], env: null, args: [], trueArgs: ["-v"] };
    const resolved = resolveFieldInputs("my-service", start, [extra, ...fields], { model: "coder-iq1", verbose: "true" }, {});
    assert.equal(resolved.args.join(" "), [...start.args, "-v", "--family", "coder", "--model", "IQ1_M"].join(" "));
  });
});

describe("resolveSecretEnv", () => {
  it("injects each filled secret into its declared environment", () => {
    assert.deepEqual(resolveSecretEnv(fields, { api_key: "typed-key" }), { MY_SERVICE_API_KEY: "typed-key" });
  });

  it("gives a service without secret fields no secret environment", () => {
    assert.deepEqual(resolveSecretEnv([], {}), {});
  });

  it("skips a secret the browser left empty", () => {
    assert.deepEqual(resolveSecretEnv(fields, {}), {});
  });
});