import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pkg from "../package.json" with { type: "json" };
import {
  extractLeaderboardSnapshot,
  LEADERBOARD_URL,
} from "./leaderboard-parser.js";

const FETCH_TIMEOUT_MS = 4000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const pendingRefreshes = new Map();

function resolveCachePath(cachePath) {
  return cachePath ? path.resolve(cachePath) : defaultCachePath();
}

async function fetchLeaderboardHtml() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(LEADERBOARD_URL, {
      signal: controller.signal,
      headers: {
        "user-agent": `opencode-plugin-intelligence/${pkg.version}`,
      },
    });
    if (!response.ok) {
      controller.abort();
      throw new Error(
        `Artificial Analysis request failed with ${response.status}`,
      );
    }

    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

function validModel(model) {
  return (
    typeof model?.shortName === "string" &&
    model.shortName.trim() &&
    Number.isFinite(model.intelligenceIndex) &&
    [model.slug, model.releaseName, model.suffix].every(
      (value) => value == null || typeof value === "string",
    ) &&
    (model.isReasoning == null || typeof model.isReasoning === "boolean")
  );
}

export async function readCacheFile(cacheFile) {
  const cached = JSON.parse(await readFile(cacheFile, "utf8"));
  if (
    !Array.isArray(cached?.models) ||
    !cached.models.every(validModel) ||
    (cached.modelCount !== undefined &&
      cached.modelCount !== cached.models.length) ||
    (cached.fetchedAt !== undefined &&
      (typeof cached.fetchedAt !== "string" ||
        !Number.isFinite(Date.parse(cached.fetchedAt))))
  ) {
    throw new Error("Invalid leaderboard cache format");
  }
  return cached;
}

export async function writeCacheFile(cacheFile, snapshot) {
  await mkdir(path.dirname(cacheFile), { recursive: true });
  const temporary = `${cacheFile}.${randomUUID()}.tmp`;
  const file = await open(temporary, "wx");
  try {
    try {
      await file.writeFile(`${JSON.stringify(snapshot, null, 2)}\n`);
    } finally {
      await file.close();
    }
    await rename(temporary, cacheFile);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function refreshLeaderboardCache({ cachePath } = {}) {
  const file = resolveCachePath(cachePath);
  if (pendingRefreshes.has(file)) return pendingRefreshes.get(file);
  const pending = (async () => {
    const snapshot = extractLeaderboardSnapshot(await fetchLeaderboardHtml());
    await writeCacheFile(file, snapshot);
    return snapshot;
  })();
  pendingRefreshes.set(file, pending);
  try {
    return await pending;
  } finally {
    pendingRefreshes.delete(file);
  }
}

export async function readLeaderboardCache({ cachePath, onRefreshError } = {}) {
  const file = resolveCachePath(cachePath);
  let cached;
  try {
    cached = await readCacheFile(file);
  } catch (error) {
    if (error.code === "ENOENT")
      return refreshLeaderboardCache({ cachePath: file });
    throw error;
  }

  const age = Date.now() - Date.parse(cached.fetchedAt);
  if (age >= 0 && age < CACHE_TTL_MS) return cached;
  try {
    return await refreshLeaderboardCache({ cachePath: file });
  } catch (error) {
    console.warn(
      "opencode-plugin-intelligence: Refresh failed; using stale leaderboard cache",
      error,
    );
    onRefreshError?.(error);
    return cached;
  }
}

export function defaultCachePath() {
  return path.join(
    os.homedir(),
    ".config",
    "opencode",
    "cache",
    "opencode-plugin-intelligence",
    "leaderboard.json",
  );
}
