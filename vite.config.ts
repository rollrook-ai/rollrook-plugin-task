import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { RollRookVite } from "@rollrook-ai/plugin-cli/vite";
import { defineConfig } from "vite";

const README_FILE = "README.md";
const SCREENSHOTS_FOLDER = "screenshots";

export default defineConfig({
    base: "./",
    build: {
        target: "es2022",
    },
    plugins: [
        RollRookVite.plugin(),
        {
            name: "rollrook-plugin-readme",
            apply: "build",
            generateBundle(): void {
                const root = import.meta.dirname;
                this.emitFile({
                    type: "asset",
                    fileName: README_FILE,
                    source: readFileSync(join(root, README_FILE)),
                });
                const screenshots_folder = join(root, SCREENSHOTS_FOLDER);
                const list_names = existsSync(screenshots_folder) ? readdirSync(screenshots_folder) : [];
                for (const name of list_names.filter((file_name: string) => file_name.endsWith(".png"))) {
                    this.emitFile({
                        type: "asset",
                        fileName: `${SCREENSHOTS_FOLDER}/${name}`,
                        source: readFileSync(join(screenshots_folder, name)),
                    });
                }
            },
        },
    ],
});
