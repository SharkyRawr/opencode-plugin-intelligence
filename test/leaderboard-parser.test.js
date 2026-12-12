import assert from "node:assert/strict";
import test from "node:test";
import { extractLeaderboardSnapshot } from "../src/leaderboard-parser.js";

const fixture = `
<script>
self.__next_f.push([1,"29:[\\"$\\",\\"div\\",null,{\\"models\\":[{\\"accepted_benchmark_scores\\":{},\\"id\\":\\"1\\",\\"slug\\":\\"gpt-5-3-codex\\",\\"intelligence_index\\":53.97,\\"estimated_intelligence_index\\":null,\\"short_name\\":\\"GPT-5.3 Codex (xhigh)\\",\\"model_creators\\":{\\"name\\":\\"OpenAI\\",\\"slug\\":\\"openai\\"},\\"model_url\\":\\"/models/gpt-5-3-codex\\"},{\\"accepted_benchmark_scores\\":{},\\"id\\":\\"2\\",\\"slug\\":\\"claude-sonnet-4-6\\",\\"intelligence_index\\":52,\\"estimated_intelligence_index\\":false,\\"short_name\\":\\"Claude Sonnet 4.6 (Adaptive Reasoning, Max Effort)\\",\\"model_creators\\":{\\"name\\":\\"Anthropic\\",\\"slug\\":\\"anthropic\\"},\\"model_url\\":\\"/models/claude-sonnet-4-6\\"}]}]\\n"]);
</script>
`;

test("extractLeaderboardSnapshot parses model scores from escaped payloads", () => {
  const snapshot = extractLeaderboardSnapshot(fixture);

  assert.equal(snapshot.source, "artificialanalysis.ai");
  assert.equal(snapshot.modelCount, 2);
  assert.deepEqual(snapshot.models[0], {
    id: "1",
    slug: "gpt-5-3-codex",
    shortName: "GPT-5.3 Codex (xhigh)",
    intelligenceIndex: 53.97,
    estimatedIntelligenceIndex: null,
    creator: {
      name: "OpenAI",
      slug: "openai",
    },
    modelUrl: "https://artificialanalysis.ai/models/gpt-5-3-codex",
  });
});

function flightScript(text) {
  return `<script>self.__next_f.push([1,${JSON.stringify(text)}]);</script>`;
}

test("searching nested unmatched arrays does not repeat traversal", (t) => {
  let unrelated = { text: "unrelated" };
  const depth = 12;
  for (let i = 0; i < depth; i++) unrelated = [unrelated];
  const html = flightScript(
    `35:${JSON.stringify({
      children: [
        unrelated,
        {
          models: [{ shortName: "Example", intelligenceIndex: 60 }],
        },
      ],
    })}\n`,
  );
  const entries = t.mock.method(Object, "entries");
  assert.equal(extractLeaderboardSnapshot(html).modelCount, 1);
  assert.ok(
    entries.mock.callCount() > 0 && entries.mock.callCount() <= depth + 2,
    "traversal work must stay linear",
  );
});

test("parses current camelCase models in a Flight record split across scripts", () => {
  const models = [
    {
      slug: "example",
      shortName: "Example Model",
      intelligenceIndex: 60,
      intelligenceIndexIsEstimated: false,
      modelCreatorName: "Example Creator",
    },
    { slug: "unscored", shortName: "Unscored Model", intelligenceIndex: null },
  ];
  const record = `35:${JSON.stringify(["$", "div", null, { children: [["$", "$L36", null, { models }]] }])}\n`;
  const split = record.indexOf("intelligenceIndex") + 5;
  const html =
    flightScript('1:"$Sreact.fragment"\n2:I[123]\n') +
    flightScript(record.slice(0, split)) +
    flightScript(record.slice(split));
  const snapshot = extractLeaderboardSnapshot(html);
  assert.equal(snapshot.modelCount, 1);
  assert.deepEqual(snapshot.models[0], {
    id: "example",
    slug: "example",
    shortName: "Example Model",
    intelligenceIndex: 60,
    estimatedIntelligenceIndex: false,
    creator: { name: "Example Creator", slug: null },
    modelUrl: null,
  });
});

test("rejects a leaderboard with no usable scores", () => {
  const html = flightScript(
    '35:{"models":[{"shortName":"Unscored","intelligenceIndex":null}]}\n',
  );
  assert.throws(
    () => extractLeaderboardSnapshot(html),
    /Could not find leaderboard models/,
  );
});

test("parses initialModels from the current leaderboard page", () => {
  const html = flightScript(
    `20:${JSON.stringify([
      "$",
      "div",
      null,
      {
        children: [
          "$",
          "$L21",
          null,
          {
            models: [],
            initialModels: [
              {
                slug: "example",
                shortName: "Example Model",
                intelligenceIndex: 0,
              },
              { shortName: "Unscored Model", intelligenceIndex: null },
            ],
          },
        ],
      },
    ])}\n`,
  );
  const snapshot = extractLeaderboardSnapshot(html);

  assert.equal(snapshot.modelCount, 1);
  assert.equal(snapshot.models[0].slug, "example");
  assert.equal(snapshot.models[0].intelligenceIndex, 0);
});

test("preserves release metadata and selects the largest usable Flight array", () => {
  const bad = { intelligenceIndex: 99 };
  const preview = { shortName: "Preview", intelligenceIndex: 50 };
  const release = { slug: "glm-5-4", name: "GLM-5.4" };
  const models = [
    {
      release,
      shortName: "GLM-5.4 (low)",
      suffix: "Low",
      isReasoning: true,
      intelligenceIndex: 31.02,
    },
    {
      release,
      shortName: "GLM-5.4 (non-reasoning)",
      suffix: "Non-reasoning",
      isReasoning: false,
      intelligenceIndex: 0,
    },
  ];
  const html =
    flightScript(`1:${JSON.stringify({ models: [bad, bad, preview] })}\n`) +
    flightScript(
      `2:${JSON.stringify({ models: [bad], initialModels: models })}\n`,
    );
  const snapshot = extractLeaderboardSnapshot(html);
  assert.equal(snapshot.modelCount, 2);
  assert.equal(snapshot.models[0].slug, release.slug);
  assert.equal(snapshot.models[0].releaseName, release.name);
  assert.equal(snapshot.models[0].suffix, "Low");
  assert.equal(snapshot.models[0].isReasoning, true);
  assert.equal(snapshot.models[1].isReasoning, false);
  assert.equal(snapshot.models[1].intelligenceIndex, 0);
});

test("incomplete scored rows do not hide a valid initialModels array", () => {
  const payload = {
    models: [
      { intelligenceIndex: 45 },
      { intelligenceIndex: 42, shortName: "   " },
    ],
    initialModels: [{ shortName: "Example", intelligenceIndex: 30 }],
  };
  const result = extractLeaderboardSnapshot(
    flightScript(`1:${JSON.stringify(payload)}\n`),
  );
  assert.equal(result.models[0].shortName, "Example");
});
