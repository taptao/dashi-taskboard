const extensions = new Map();

export function registerWaveExtension(extension) {
  if (!extension || typeof extension.id !== "string" || !extension.id) {
    throw new Error("Wave extension requires a non-empty id");
  }
  extensions.set(extension.id, extension);
}

export function getWaveExtension(id) {
  return extensions.get(id) ?? null;
}

export function listWaveExtensions() {
  return [...extensions.values()];
}
