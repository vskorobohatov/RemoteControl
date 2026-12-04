import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  ConfigError,
  parseServiceDraft,
  parseServiceFile,
  serviceDefinitionToYaml,
  serviceIncludeDir,
  type RawServiceDefinition,
} from "../config.js";
import { NotOwnedServiceError, ServiceIdTakenError } from "./errors.js";

/**
 * The builder's writer. A service the dashboard may change is one YAML file inside the include
 * directory next to the services file; the hand-written services file itself is never touched.
 */
export class ServiceRegistry {
  constructor(
    private readonly servicesPath: string,
    /** Ids already defined somewhere in the config; none of these may be claimed by the builder. */
    private readonly existingIds: ReadonlySet<string>,
    /** The ids the builder wrote itself; those are the ones it may rewrite. */
    private readonly ownedIds: ReadonlySet<string> = existingIds,
  ) {}

  get includeDir(): string {
    return serviceIncludeDir(this.servicesPath);
  }

  owns(id: string): boolean {
    return this.ownedIds.has(id) && existsSync(this.filePathFor(id));
  }

  /** The stored definition of a builder-owned service, exactly as its file holds it. */
  read(id: string): RawServiceDefinition {
    if (!this.owns(id)) {
      throw new NotOwnedServiceError(id, this.servicesPath);
    }
    const services = parseServiceFile(this.filePathFor(id), this.readOwnFile(id));
    const raw = services.find((entry) => entry.id === id);
    if (raw === undefined) {
      throw new ConfigError(`${this.filePathFor(id)}: no service ${id} inside`);
    }
    return raw;
  }

  /** Validates the draft with the boot schema, then writes it atomically. */
  write(id: string, definition: unknown): RawServiceDefinition {
    const raw = parseServiceDraft(definition);
    if (raw.id !== id) {
      throw new ConfigError(`the definition's id (${raw.id}) must match the one being saved (${id})`);
    }
    /* A brand-new file may not claim an id that already exists in another file; an id this
       registry wrote earlier is its own and simply gets rewritten. */
    if (!this.owns(id) && this.existingIds.has(id)) {
      throw new ServiceIdTakenError(id);
    }

    mkdirSync(this.includeDir, { recursive: true });
    const target = this.filePathFor(id);
    const temporary = `${target}.${randomUUID()}.tmp`;
    writeFileSync(temporary, stringifyYaml({ services: [serviceDefinitionToYaml(raw)] }));
    renameSync(temporary, target);
    return raw;
  }

  /** Removes a file this registry wrote, for rolling back a write the merged config refused. */
  remove(id: string): void {
    if (this.owns(id)) {
      unlinkSync(this.filePathFor(id));
    }
  }

  private readOwnFile(id: string): unknown {
    try {
      return parseYaml(readFileSync(this.filePathFor(id), "utf8"));
    } catch (error) {
      throw new ConfigError(`failed to parse ${this.filePathFor(id)}: ${String(error)}`);
    }
  }

  private filePathFor(id: string): string {
    return path.join(this.includeDir, `${id}.yaml`);
  }
}
