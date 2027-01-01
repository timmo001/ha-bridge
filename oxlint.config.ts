import recommendedEffect from "@timmo001/oxlint-rules/configs/recommended-effect";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [recommendedEffect],
  options: {
    typeAware: true,
    typeCheck: true,
    maxWarnings: 0,
  },
  ignorePatterns: [".agents/**", ".opencode/**", "dist/**", "docs/**"],
  overrides: [
    {
      // Gives the plugin only the parts of OpenCode's context it uses.
      files: ["packages/opencode/src/tear/openCode.ts"],
      rules: {
        "anti-slop/no-chained-type-assertions": "off",
        "timmo/prefer-types-over-assertions": "off",
      },
    },
  ],
});
