import { RollRookVite } from "@rollrook-ai/plugin-cli/vite";
import { defineConfig } from "vite";

export default defineConfig({
    base: "./",
    build: {
        target: "es2022",
    },
    plugins: [RollRookVite.plugin()],
});
