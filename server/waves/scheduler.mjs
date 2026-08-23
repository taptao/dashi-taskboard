function isoNow(now) {
  const value = now();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export class WaveScheduler {
  constructor({
    service,
    intervalMs = 30_000,
    batchSize = 10,
    now = () => new Date(),
    setInterval: scheduleInterval = globalThis.setInterval,
    clearInterval: cancelInterval = globalThis.clearInterval,
    onError = (error) => console.error(error),
  }) {
    this.service = service;
    this.intervalMs = intervalMs;
    this.batchSize = batchSize;
    this.now = now;
    this.setInterval = scheduleInterval;
    this.clearInterval = cancelInterval;
    this.onError = onError;
    this.interval = null;
    this.ticking = false;
  }

  start() {
    if (this.interval !== null) return;
    this.tick();
    this.interval = this.setInterval(() => this.tick(), this.intervalMs);
  }

  tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const waveIds = this.service.store.listDueWaveIds(isoNow(this.now), this.batchSize);
      for (const waveId of new Set(waveIds)) {
        try {
          this.service.run(waveId, { trigger: "schedule" });
        } catch (error) {
          try {
            this.onError(error, waveId);
          } catch {
            // Continue dispatching due Waves when error reporting fails.
          }
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  stop() {
    if (this.interval === null) return;
    this.clearInterval(this.interval);
    this.interval = null;
  }
}
