import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import fastifyStatic from "@fastify/static";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import {
  API_TOKEN_USER,
  bearerOrTokenParam,
  isApiToken,
  registerAuthHooks,
  requirePermission,
} from "../auth/middleware.js";
import { permissionsOf } from "../auth/permissions.js";
import type { AppConfig } from "../config.js";
import { ConfigError, parseServiceDraft, serviceDefinitionToYaml } from "../config.js";
import type { EventBus } from "../lib/bus.js";
import type { MetricsStore } from "../metrics/store.js";
import type { HostControl } from "../host/power.js";
import type { ServiceManager } from "../services/manager.js";
import {
  DefinitionRejectedError,
  NotOwnedServiceError,
  ServiceIdTakenError,
  ServiceRunningError,
  UnknownServiceError,
  UnknownFieldChoiceError,
  UnexpectedFieldValueError,
  InvalidFieldValueError,
} from "../services/errors.js";
import { readServiceLog } from "../services/logs.js";
import type { ServiceRegistry } from "../services/registry.js";
import type { UpdateService } from "../update/service.js";
import type { SystemInfo } from "../types.js";
import { DuplicateLoginError, LastAdminError, SelfDeleteError } from "../users/errors.js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../users/passwords.js";
import type { SessionStore } from "../users/sessions.js";
import { LOGIN_PATTERN, type UserService } from "../users/service.js";
import { SseHub } from "./sse.js";
import { registerSecurityHeaders } from "./security.js";

export interface AppContext {
  config: AppConfig;
  bus: EventBus;
  store: MetricsStore;
  services: ServiceManager;
  registry: ServiceRegistry;
  updates: UpdateService;
  host: HostControl;
  users: UserService;
  sessions: SessionStore;
  systemInfo: SystemInfo;
  startedAt: number;
  /** The ids the builder wrote itself; a created id joins this set the moment its file exists. */
  ownedServiceIds: Set<string>;
  /** Re-reads the whole config after a definition write; throws if boot would refuse it. */
  reloadConfig: () => void;
}

/** Reloads the merged config, rolling the just-written definition back when boot refuses it. */
function reloadOrRollback(context: AppContext, id: string): void {
  try {
    context.reloadConfig();
  } catch (error) {
    context.registry.remove(id);
    /* The manager keeps its old services either way: nothing was reloaded. */
    if (error instanceof ConfigError) {
      throw new DefinitionRejectedError(`refused: ${error.message}`);
    }
    throw error;
  }
}

const historyQuerySchema = z.object({
  window: z.coerce.number().int().min(1).max(240).default(15),
});

const logQuerySchema = z.object({
  bytes: z.coerce.number().int().min(1024).max(2 * 1024 * 1024).default(64 * 1024),
});

const applyBodySchema = z.object({
  target: z.string().min(1).max(64).optional(),
  force: z.boolean().optional(),
});

/* A start names a value for each field the service declares; leaving one out means
   "whatever this service last used", then the configured default. */
const startBodySchema = z.object({
  values: z.record(z.string().min(1).max(32), z.string().max(4096)).default({}).refine((value) => Object.keys(value).length <= 16, {
    message: "too many field values",
  }),
});

/* An empty value is a deliberate clearing of the stored secret, so it must not be rejected. */
const secretBodySchema = z.object({
  fieldKey: z.string().min(1).max(32).regex(/^[a-z0-9_]+$/, "field key must be lowercase letters, digits or underscores"),
  value: z.string().max(4096),
});

/* An imported config file: one definition, capped well under the server's body limit. */
const importBodySchema = z.object({ yaml: z.string().min(1).max(32 * 1024) });

const roleSchema = z.enum(["admin", "manager", "guest"]);
const loginSchema = z
  .string()
  .regex(LOGIN_PATTERN, "login must be 2-32 lowercase letters, digits, dots, dashes or underscores");
const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH);

const credentialsSchema = z.object({ login: loginSchema, password: passwordSchema });
const createUserSchema = credentialsSchema.extend({ role: roleSchema });
const updateUserSchema = z
  .object({
    login: loginSchema.optional(),
    role: roleSchema.optional(),
    password: passwordSchema.optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: "nothing to update",
  });

function badRequest(reply: FastifyReply, error: z.ZodError) {
  return reply.code(400).send({ error: error.issues[0]?.message ?? "invalid request" });
}

function parseUserId(raw: string): number | null {
  const parsed = z.coerce.number().int().positive().safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The preHandler already rejected an anonymous request; this only satisfies the type. */
function actorId(request: FastifyRequest): number {
  return request.user?.id ?? 0;
}

interface ClientError {
  status: number;
  body: { error: string };
}

/** Errors whose message is meant for the caller. Everything else is logged, not echoed. */
function clientError(error: unknown): ClientError | null {
  if (error instanceof z.ZodError) {
    return { status: 400, body: { error: error.issues[0]?.message ?? "invalid request" } };
  }
  if (error instanceof DuplicateLoginError || error instanceof LastAdminError || error instanceof SelfDeleteError) {
    return { status: 409, body: { error: error.message } };
  }
  if (error instanceof UnknownServiceError) {
    return { status: 404, body: { error: "unknown service" } };
  }
  if (error instanceof NotOwnedServiceError) {
    return { status: 409, body: { error: error.message } };
  }
  if (error instanceof ServiceIdTakenError) {
    return { status: 409, body: { error: error.message } };
  }
  if (error instanceof ServiceRunningError) {
    return { status: 409, body: { error: error.message } };
  }
  if (error instanceof ConfigError) {
    return { status: 400, body: { error: error.message } };
  }
  if (error instanceof DefinitionRejectedError) {
    return { status: 400, body: { error: error.message } };
  }
  if (error instanceof UnknownFieldChoiceError || error instanceof InvalidFieldValueError) {
    return { status: 400, body: { error: error.message } };
  }
  if (error instanceof UnexpectedFieldValueError) {
    /* The field name is safe to name, the value the caller offered is not. */
    return { status: 400, body: { error: error.message } };
  }
  const statusCode = (error as { statusCode?: number }).statusCode;
  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    return { status: statusCode, body: { error: (error as Error).message } };
  }
  return null;
}

export async function createServer(context: AppContext): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: process.env.RC_LOG_LEVEL ?? "info" },
    bodyLimit: 64 * 1024,
    genReqId: () => randomUUID(),
  });
  const hub = new SseHub(context.bus);
  app.addHook("onClose", async () => hub.close());

  registerSecurityHeaders(app);
  registerAuthHooks(app, { config: context.config, users: context.users, sessions: context.sessions });

  /* Anonymous and deliberately bare: a liveness probe should not describe the host. */
  app.get("/api/health", async () => ({ ok: true }));

  /* --- accounts ------------------------------------------------------------- */

  app.get("/api/auth/status", async () => ({ needsBootstrap: context.users.needsBootstrap() }));

  app.post("/api/auth/bootstrap", async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return badRequest(reply, parsed.error);
    }
    const result = context.users.bootstrap(parsed.data.login, parsed.data.password);
    if (result === null) {
      return reply.code(409).send({ error: "accounts already exist" });
    }
    return reply.code(201).send(result);
  });

  app.post("/api/auth/login", async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return badRequest(reply, parsed.error);
    }
    const result = context.users.login(parsed.data.login, parsed.data.password);
    if (result === null) {
      return reply.code(401).send({ error: "invalid login or password" });
    }
    return result;
  });

  app.post("/api/auth/logout", async (request) => {
    const token = bearerOrTokenParam(request);
    if (token !== null) {
      context.sessions.revoke(token);
    }
    return { ok: true };
  });

  app.get("/api/auth/session", async (request, reply) => {
    const identity = request.user;
    if (identity === null) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    if (isApiToken(identity)) {
      return { user: API_TOKEN_USER, permissions: permissionsOf("admin"), expiresAt: identity.expiresAt };
    }
    const view = context.users.sessionFor(identity.id, identity.expiresAt);
    if (view === null) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    return view;
  });

  /* --- the machine ---------------------------------------------------------- */

  /* Machine details belong to metrics:view, the permission that already guards the
     telemetry. The bind address and the config directory stay on the server. */
  app.get("/api/system", { preHandler: requirePermission("metrics:view") }, async () => ({
    ...context.systemInfo,
    server: { publicUrl: context.config.server.publicUrl },
  }));

  app.get("/api/services", { preHandler: requirePermission("services:view") }, async () => ({
    services: context.services.list(),
  }));

  app.get<{ Params: { id: string } }>(
    "/api/services/:id",
    { preHandler: requirePermission("services:view") },
    async (request, reply) => {
    const service = context.services.get(request.params.id);
    if (!service) {
      return reply.code(404).send({ error: "unknown service" });
    }
    return service;
  });

  app.post<{ Params: { id: string }; Body: { values?: Record<string, string> } | undefined }>(
    "/api/services/:id/start",
    { preHandler: requirePermission("services:control") },
    async (request, reply) => {
    const parsed = startBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
    }
    const result = await context.services.start(request.params.id, parsed.data.values);
    return { message: result.message, service: result.service };
  });

  app.post<{ Params: { id: string } }>(
    "/api/services/:id/stop",
    { preHandler: requirePermission("services:control") },
    async (request) => {
    const result = await context.services.stop(request.params.id);
    return { message: result.message, service: result.service };
  });

  app.get<{ Params: { id: string }; Querystring: { bytes?: string } }>(
    "/api/services/:id/log",
    { preHandler: requirePermission("services:logs") },
    async (request, reply) => {
    const service = context.services.get(request.params.id);
    if (!service) {
      return reply.code(404).send({ error: "unknown service" });
    }
    const parsed = logQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
    }
    return readServiceLog(service.id, service.logPath, parsed.data.bytes);
  });

  /* The chosen values of the non-secret fields, kept for the next start without starting. */
  app.post<{ Params: { id: string }; Body: { values?: Record<string, string> } | undefined }>(
    "/api/services/:id/options",
    { preHandler: requirePermission("services:control") },
    async (request, reply) => {
      const parsed = startBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
      }
      const result = context.services.setOptions(request.params.id, parsed.data.values);
      return { message: result.message, service: result.service };
    },
  );

  /* One secret of one service, written without a start. A running service keeps the environment it
     was spawned with; this is the value the next start reads. */
  app.put<{ Params: { id: string }; Body: { fieldKey?: string; value?: string } }>(
    "/api/services/:id/secret",
    { preHandler: requirePermission("services:control") },
    async (request, reply) => {
      const parsed = secretBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
      }
      const result = context.services.setSecret(request.params.id, parsed.data.fieldKey, parsed.data.value);
      return { message: result.message, service: result.service };
    },
  );

  /* The secrets a start filled, guarded by services:control exactly like a start is. */
  app.get("/api/keys", { preHandler: requirePermission("services:control") }, async () => ({
    keys: context.services.storedSecrets(),
  }));

  /* --- the service builder ---------------------------------------------------- */

  /* A draft is checked with the very schema boot uses, so a form the API accepts cannot
     produce a config the server would refuse to start with. Nothing is written here. */
  app.post(
    "/api/services/draft",
    { preHandler: requirePermission("services:control") },
    async (request) => {
      const raw = parseServiceDraft(request.body ?? {});
      return { service: raw };
    },
  );

  /* The stored YAML of a builder-owned service, for the edit form. No secrets: those live in
     the database and are read through /api/keys like always. */
  app.get<{ Params: { id: string } }>(
    "/api/services/definition/:id",
    { preHandler: requirePermission("services:view") },
    async (request) => context.registry.read(request.params.id),
  );

  /* A definition may only change while its service is fully stopped: the route refuses a
     manual request exactly like the disabled edit button does in the dashboard. */
  app.put<{ Params: { id: string } }>(
    "/api/services/definition/:id",
    { preHandler: requirePermission("services:control") },
    async (request) => {
      const id = request.params.id;
      const service = context.services.get(id);
      if (service === null) {
        return await createDefinition(id, request.body ?? {});
      }
      if (service.status !== "stopped") {
        throw new ServiceRunningError(id);
      }
      return await createDefinition(id, request.body ?? {});
    },
  );

  /* The stored YAML of a builder-owned service as text, in the shape the file on disk holds,
     so a definition can be carried to another host. A hand-written service has no such file. */
  app.get<{ Params: { id: string } }>(
    "/api/services/definition/:id/export",
    { preHandler: requirePermission("services:view") },
    async (request) => {
      const raw = context.registry.read(request.params.id);
      return { yaml: stringifyYaml({ services: [serviceDefinitionToYaml(raw)] }) };
    },
  );

  /* A YAML file parsed and checked with the very schema boot uses; nothing is written here,
     the builder form takes the definition from this answer. */
  app.post(
    "/api/services/import",
    { preHandler: requirePermission("services:control") },
    async (request, reply) => {
      const parsed = importBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return badRequest(reply, parsed.error);
      }
      let document: unknown;
      try {
        document = parseYaml(parsed.data.yaml);
      } catch {
        throw new ConfigError("the file is not valid YAML");
      }
      const definitions = Array.isArray(document)
        ? document
        : document !== null && typeof document === "object" && Array.isArray((document as { services?: unknown }).services)
          ? (document as { services: unknown[] }).services
          : [document];
      if (definitions.length === 0) {
        throw new ConfigError("the file holds no service definition");
      }
      if (definitions.length > 1) {
        throw new ConfigError("the file holds several definitions; import one at a time");
      }
      return { service: parseServiceDraft(definitions[0]) };
    },
  );

  async function createDefinition(id: string, body: unknown): Promise<{ service: unknown; message: string }> {
    const created = context.registry.write(id, body);
    /* A brand-new file is owned the moment it exists, so a later rollback can remove it. */
    context.ownedServiceIds.add(id);
    /* The merged config is re-validated exactly like boot does; a write that would break
       startup is rolled back and reported, leaving the previous definition on disk. */
    reloadOrRollback(context, id);
    context.bus.publish("config", { id });
    context.bus.publish("notice", { message: `service ${id} saved` });
    return { service: created, message: "saved" };
  }

  app.get("/api/update/status", { preHandler: requirePermission("update:view") }, async () => context.updates.status());

  /* Drops a recorded state that can no longer be trusted; the next check rebuilds it. */
  app.delete("/api/update/status", { preHandler: requirePermission("update:apply") }, async () => context.updates.reset());

  app.post("/api/update/check", { preHandler: requirePermission("update:view") }, async () => await context.updates.check());

  app.post<{ Body: { target?: string; force?: boolean } }>(
    "/api/update/apply",
    { preHandler: requirePermission("update:apply") },
    async (request, reply) => {
    const parsed = applyBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
    }
    const result = await context.updates.apply(parsed.data.target, parsed.data.force ?? false);
    if (!result.ok) {
      return reply.code(result.httpStatus).send({ error: result.message, status: result.status });
    }
    return reply.code(202).send({ message: result.message, status: result.status });
  });

  app.get<{ Querystring: { bytes?: string } }>(
    "/api/update/log",
    { preHandler: requirePermission("update:view") },
    async (request, reply) => {
    const parsed = logQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
    }
    return await context.updates.readLog(parsed.data.bytes);
  });

  /* --- the host itself ------------------------------------------------------ */

  /* Powering the machine down ends every other action, so it belongs to the admin alone; logind decides whether it happens. */
  app.get("/api/host/power", { preHandler: requirePermission("host:control") }, async () => await context.host.status());

  app.post(
    "/api/host/shutdown",
    { preHandler: requirePermission("host:control") },
    async (_request, reply) => {
      const result = await context.host.shutdown();
      if (!result.ok) {
        return reply.code(result.httpStatus).send({ error: result.message });
      }
      return reply.code(202).send({ message: result.message });
    },
  );

  app.post(
    "/api/host/restart",
    { preHandler: requirePermission("host:control") },
    async (_request, reply) => {
      const result = await context.host.restart();
      if (!result.ok) {
        return reply.code(result.httpStatus).send({ error: result.message });
      }
      return reply.code(202).send({ message: result.message });
    },
  );

  app.get("/api/metrics/latest", { preHandler: requirePermission("metrics:view") }, async () => ({
    snapshot: context.store.latest(),
    storedPoints: context.store.count(),
  }));

  app.get<{ Querystring: { window?: string } }>(
    "/api/metrics/history",
    { preHandler: requirePermission("metrics:view") },
    async (request, reply) => {
    const parsed = historyQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? "invalid request" });
    }
    const toMs = Date.now();
    const fromMs = toMs - parsed.data.window * 60_000;
    return {
      windowMinutes: parsed.data.window,
      sampleIntervalMs: context.config.metrics.sampleIntervalMs,
      points: context.store.history({ fromMs, toMs, maxPoints: 1200 }),
    };
  });

  app.get("/api/events", { preHandler: requirePermission("services:view") }, async (request, reply) => {
    hub.attach(request, reply);
  });

  /* --- user accounts -------------------------------------------------------- */

  app.get("/api/users", { preHandler: requirePermission("users:manage") }, async () => ({
    users: context.users.list(),
  }));

  app.post("/api/users", { preHandler: requirePermission("users:manage") }, async (request, reply) => {
    const parsed = createUserSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return badRequest(reply, parsed.error);
    }
    return reply.code(201).send(context.users.create(parsed.data));
  });

  app.patch<{ Params: { id: string } }>(
    "/api/users/:id",
    { preHandler: requirePermission("users:manage") },
    async (request, reply) => {
      const id = parseUserId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "id must be a positive integer" });
      }
      const parsed = updateUserSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return badRequest(reply, parsed.error);
      }
      const updated = context.users.update(id, parsed.data, actorId(request));
      if (updated === null) {
        return reply.code(404).send({ error: "unknown user" });
      }
      return updated;
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/users/:id",
    { preHandler: requirePermission("users:manage") },
    async (request, reply) => {
      const id = parseUserId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "id must be a positive integer" });
      }
      if (!context.users.remove(id, actorId(request))) {
        return reply.code(404).send({ error: "unknown user" });
      }
      return reply.code(204).send();
    },
  );

  const distDir = path.join(context.config.rootDir, "dist", "client");
  const indexFile = path.join(distDir, "index.html");
  const indexHtml = existsSync(indexFile) ? readFileSync(indexFile, "utf8") : null;

  if (indexHtml !== null) {
    await app.register(fastifyStatic, { root: distDir, index: ["index.html"] });
  }

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send({ error: "not found" });
    }
    if (indexHtml !== null) {
      return reply.type("text/html").send(indexHtml);
    }
    return reply
      .type("text/html")
      .send("<!doctype html><meta charset=utf-8><title>RemoteControl</title><p>Frontend not built. Run <code>npm run build</code>.</p>");
  });

  app.setErrorHandler(async (error: FastifyError, request, reply) => {
    const known = clientError(error);
    if (known !== null) {
      return reply.code(known.status).send(known.body);
    }
    request.log.error({ err: error }, "request failed");
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    /* The request id is what the log line and this response have in common. */
    return reply.code(status).send({ error: "request failed", requestId: request.id });
  });

  return app;
}
