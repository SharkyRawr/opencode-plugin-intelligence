export const LEADERBOARD_URL =
  "https://artificialanalysis.ai/leaderboards/models";

function nonemptyString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function simplifyModel(model) {
  const intelligenceIndex =
    model?.intelligenceIndex ?? model?.intelligence_index;
  const shortName =
    nonemptyString(model?.shortName) ?? nonemptyString(model?.short_name);
  if (!Number.isFinite(intelligenceIndex) || !shortName) return null;

  const releaseName = nonemptyString(model.release?.name);
  const slug =
    nonemptyString(model.slug) ?? nonemptyString(model.release?.slug);
  const suffix = nonemptyString(model.suffix);
  const isReasoning = model.isReasoning ?? model.is_reasoning;

  return {
    id: model.id ?? slug,
    slug,
    shortName,
    ...(releaseName && { releaseName }),
    ...(suffix && { suffix }),
    ...(typeof isReasoning === "boolean" && { isReasoning }),
    intelligenceIndex,
    estimatedIntelligenceIndex:
      model.intelligenceIndexIsEstimated ?? model.estimated_intelligence_index,
    creator: {
      name: model.modelCreatorName ?? model.model_creators?.name ?? null,
      slug: model.model_creators?.slug ?? null,
    },
    modelUrl: model.model_url
      ? `https://artificialanalysis.ai${model.model_url}`
      : null,
  };
}

function* modelArrays(value) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) yield* modelArrays(item);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if ((key === "models" || key === "initialModels") && Array.isArray(item)) {
      yield item;
    }
    yield* modelArrays(item);
  }
}

export function extractLeaderboardSnapshot(html) {
  const chunkPattern = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

  // Flight records can span script chunks, so reassemble them before parsing.
  const flightPayload = [...html.matchAll(chunkPattern)]
    .map((match) => JSON.parse(match[1]))
    .join("");

  // A page may embed small previews before the full leaderboard.
  let models = [];
  for (const record of flightPayload.split("\n")) {
    const separatorIndex = record.indexOf(":");
    if (separatorIndex === -1) continue;
    const payloadText = record.slice(separatorIndex + 1);
    if (
      !/"(?:models|initialModels)"/.test(payloadText) ||
      !/"(?:intelligence_index|intelligenceIndex)"/.test(payloadText)
    )
      continue;

    let payload;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      continue;
    }
    for (const rows of modelArrays(payload)) {
      if (rows.length <= models.length) continue;
      const usable = rows.map(simplifyModel).filter(Boolean);
      if (usable.length > models.length) models = usable;
    }
  }

  if (!models.length) {
    throw new Error(
      "Could not find leaderboard models in React Flight payload",
    );
  }
  return {
    source: "artificialanalysis.ai",
    leaderboardUrl: LEADERBOARD_URL,
    fetchedAt: new Date().toISOString(),
    modelCount: models.length,
    models,
  };
}
