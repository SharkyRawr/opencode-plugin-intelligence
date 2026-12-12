const INTELLIGENCE_TAG_PATTERN =
  /(?:\s+(?:\[AAII -?\d+(?:\.\d+)?\]|\(AIQ: -?\d+(?:\.\d+)?(?:e[+-]?\d+)?\)))+$/;
const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"];
const VARIANT =
  /(?: (?:non reasoning|reasoning|minimal|low|medium|high|xhigh|max))+$/;

function normalizeText(value) {
  return value
    .toLowerCase()
    .replace(/[-\s:]+free$/, "")
    .replace(/[-._/:(),\s]+/g, " ")
    .replace(/\b(?:preview|experimental|chat|effort)\b/g, "")
    .replace(/\b(?:adaptive )?thinking\b|\badaptive reasoning\b/g, "reasoning")
    .replace(/\s+/g, " ")
    .trim();
}

function nameKey(name) {
  // Allow GPT-5 and GPT5, but never collapse 3.7B or 3-7B into 37B.
  return name.replace(/(?<!\d) | (?!\d)/g, "");
}

function variantOf(name) {
  const last = name.split(" ").at(-1);
  const effort = EFFORTS.includes(last) ? last : undefined;
  let reasoning;
  if (/\bnon reasoning\b/.test(name)) reasoning = false;
  else if (/\breasoning\b/.test(name) || effort) reasoning = true;
  return { effort, reasoning };
}

function buildNameIndex(models) {
  const index = new Map();
  for (const model of models) {
    if (!Number.isFinite(model.intelligenceIndex)) continue;
    const shortName = normalizeText(model.shortName);
    const suffix = variantOf(normalizeText(model.suffix?.split(",")[0] ?? ""));
    const variant = variantOf(shortName);
    const entry = {
      model,
      effort: suffix.effort ?? variant.effort,
      reasoning: model.isReasoning ?? suffix.reasoning ?? variant.reasoning,
    };
    const names = [shortName];
    if (model.slug) names.push(normalizeText(model.slug));
    if (model.releaseName) names.push(normalizeText(model.releaseName));
    // Older snapshots can contain only the qualified short name.
    if (
      !model.slug &&
      !model.releaseName &&
      /\([^()]+\)$/.test(model.shortName)
    ) {
      names.push(shortName.replace(VARIANT, ""));
    }
    for (const key of new Set(names.map(nameKey))) {
      if (!key) continue;
      const entries = index.get(key) ?? [];
      entries.push(entry);
      index.set(key, entries);
    }
  }
  return index;
}

function findLeaderboardModel(index, modelId, modelName) {
  const display = normalizeText(modelName);
  const id = normalizeText(modelId?.split("/").at(-1) ?? "");
  const displayVariant = variantOf(display);
  const idVariant = variantOf(id);
  const reasoning = displayVariant.reasoning ?? idVariant.reasoning;
  const effort =
    reasoning === false
      ? undefined
      : (displayVariant.effort ?? idVariant.effort);
  const matches = new Map();

  // An explicit variant in the display name takes priority over an explicit ID.
  // A generic display name must not hide a more specific ID.
  for (const [name, priority] of [
    [display, displayVariant.reasoning !== undefined ? 4 : 2],
    [id, idVariant.reasoning !== undefined ? 3 : 1],
    [normalizeText(modelId ?? ""), 1],
  ]) {
    for (const alias of new Set([name, name.replace(VARIANT, "")])) {
      for (const entry of index.get(nameKey(alias)) ?? []) {
        const direct = alias === name;
        const rank = direct ? priority : 0;
        matches.set(entry, Math.max(matches.get(entry) ?? 0, rank));
      }
    }
  }

  const candidates = [...matches.keys()].filter(
    (entry) =>
      (reasoning === undefined ||
        entry.reasoning === undefined ||
        reasoning === entry.reasoning) &&
      (!effort || !entry.effort || effort === entry.effort),
  );
  // Prefer confirmed variants to unknown ones. Shared release slugs have no
  // unique default, so use effort order and stable identity, never page order.
  candidates.sort(
    (a, b) =>
      (effort
        ? Number(b.effort === effort) - Number(a.effort === effort)
        : 0) ||
      (reasoning !== undefined
        ? Number(b.reasoning === reasoning) - Number(a.reasoning === reasoning)
        : 0) ||
      matches.get(b) - matches.get(a) ||
      EFFORTS.indexOf(b.effort) - EFFORTS.indexOf(a.effort) ||
      a.model.shortName.localeCompare(b.model.shortName) ||
      String(a.model.id).localeCompare(String(b.model.id)) ||
      b.model.intelligenceIndex - a.model.intelligenceIndex,
  );
  return candidates[0]?.model;
}

export function createModelNameAnnotator(leaderboard) {
  const nameIndex = buildNameIndex(leaderboard?.models ?? []);
  return (modelId, modelName) => {
    const baseName = (modelName || modelId).replace(
      INTELLIGENCE_TAG_PATTERN,
      "",
    );
    const match = findLeaderboardModel(nameIndex, modelId, baseName);
    if (!match) return modelName;
    return `${baseName} (AIQ: ${Number(match.intelligenceIndex.toFixed(2))})`;
  };
}
