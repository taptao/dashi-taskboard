import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const MAX_NAME_LENGTH = 100;

export class WaveSourceStore {
  constructor({ filePath, now = () => new Date() }) {
    this.filePath = filePath;
    this.now = now;
  }

  async #read() {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed.sources) ? parsed.sources : [];
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async #write(sources) {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify({ sources }, null, 2)}\n`, "utf8");
    await rename(temporaryPath, this.filePath);
  }

  async list() {
    return this.#read();
  }

  async get(id) {
    const sources = await this.#read();
    return sources.find((source) => source.id === id) ?? null;
  }

  async create(input) {
    if (typeof input.name !== "string" || !input.name.trim()) {
      throw new Error("Wave source name is required");
    }
    if (input.name.trim().length > MAX_NAME_LENGTH) {
      throw new Error("Wave source name is too long");
    }
    const timestamp = this.now().toISOString();
    const source = {
      id: randomUUID(),
      name: input.name.trim(),
      type: input.type,
      config: input.config ?? {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const sources = await this.#read();
    if (sources.some((existing) => existing.name === source.name)) {
      throw new Error(`Wave source '${source.name}' already exists`);
    }
    sources.push(source);
    await this.#write(sources);
    return source;
  }

  async remove(id) {
    const sources = await this.#read();
    const next = sources.filter((source) => source.id !== id);
    if (next.length === sources.length) return false;
    await this.#write(next);
    return true;
  }
}
