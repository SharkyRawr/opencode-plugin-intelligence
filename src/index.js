import { cacheStatusRpc } from "./cache-status.js";
import {
  readLeaderboardCache,
  refreshLeaderboardCache,
} from "./leaderboard-cache.js";
import { createModelNameAnnotator } from "./model-annotations.js";

/** @type {import("@opencode/plugin").Plugin.Plugin} */
export const IntelligencePlugin = {
  id: "opencode-plugin-intelligence",
  async setup(ctx) {
    let annotateName;
    let errorMessage = null;
    try {
      const options = {
        cachePath: process.env.OPENCODE_INTELLIGENCE_CACHE_PATH,
        onRefreshError(error) {
          errorMessage = `Leaderboard refresh failed; using saved scores. ${error.message ?? error}`;
        },
      };
      const leaderboard =
        process.env.OPENCODE_INTELLIGENCE_FORCE_REFRESH === "1"
          ? await refreshLeaderboardCache(options)
          : await readLeaderboardCache(options);
      if (leaderboard.models.length) {
        annotateName = createModelNameAnnotator(leaderboard);
      }
    } catch (error) {
      console.warn(
        "opencode-plugin-intelligence: Failed to load Artificial Analysis leaderboard cache",
        error,
      );
      errorMessage = `Leaderboard could not be loaded; scores are unavailable. ${error.message ?? error}`;
    }

    let registration;
    if (annotateName) {
      registration = await ctx.model.transform((editor) => {
        for (const model of editor.list()) {
          const name = annotateName(model.id, model.name);
          if (name !== model.name) {
            editor.update(model.providerID, model.id, (draft) => {
              draft.name = name;
            });
          }
        }
      });
    }
    let statusRegistration;
    try {
      statusRegistration = await ctx.rpc.register(cacheStatusRpc, {
        status: async () => errorMessage,
      });
    } catch (error) {
      await registration?.dispose();
      throw error;
    }

    return async () => {
      try {
        await statusRegistration.dispose();
      } finally {
        await registration?.dispose();
      }
    };
  },
};

export default IntelligencePlugin;
