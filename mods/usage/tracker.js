import { listCommand, scanCommand, parseListing, parseScan, filesToScan } from "./scan.js";
import { parseSnapshot } from "./snapshot.js";
import { computeUsage, pruneRecords } from "./usage.js";

export class UsageTracker {
  constructor({ run, readText, home, appHome, clock = Date.now }) {
    this.run = run;
    this.readText = readText;
    this.home = home;
    this.appHome = appHome;
    this.clock = clock;
    this.records = new Map();
    this.offsets = new Map();
    this.busy = false;
    this.scanned = false;
  }

  projectsDir(config) {
    return config.projectsDir ?? `${this.home}/.claude/projects`;
  }

  snapshotFile(config) {
    return config.snapshotFile ?? `${this.appHome}/data/usage-limits.json`;
  }

  async readSnapshot(config) {
    const text = await this.readText(this.snapshotFile(config)).catch(() => null);
    return parseSnapshot(text, this.clock());
  }

  async refresh(config, onState) {
    if (this.busy) return;
    this.busy = true;
    try {
      const snapshot = await this.readSnapshot(config);
      if (!this.scanned && snapshot) onState(computeUsage([], this.clock(), config, snapshot), false);
      await this.scan(config);
      this.scanned = true;
      pruneRecords(this.records, this.clock());
      onState(computeUsage([...this.records.values()], this.clock(), config, snapshot), true);
    } finally {
      this.busy = false;
    }
  }

  async scan(config) {
    const listing = await this.run(listCommand(this.projectsDir(config))).catch(() => null);
    if (!listing) return;
    for (const { path, size, from } of filesToScan(parseListing(listing.stdout), this.offsets)) {
      const result = await this.run(scanCommand(path, from)).catch(() => null);
      if (!result || result.code !== 0) continue;
      for (const record of parseScan(result.stdout)) this.records.set(record.id, record);
      this.offsets.set(path, size);
    }
  }
}
