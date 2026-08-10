import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, loadEnv, mergeConfig } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname);
const parentDir = path.join(projectRoot, "..");

// The corpus is now at the root of buddha3 (parent of frontend/)
const corpusRoot = parentDir;

const fsAllowDirs = [projectRoot, corpusRoot];

export default defineConfig(async (env) => {
  const { command, mode } = env;

  const envDefine: Record<string, string> = {};
  const loadedEnv = loadEnv(mode, process.cwd(), "VITE_");
  for (const [key, value] of Object.entries(loadedEnv)) {
    envDefine[`import.meta.env.${key}`] = JSON.stringify(value);
  }

  const plugins = [
    tailwindcss(),
    tsConfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackStart({ srcDirectory: "src" }),
    viteReact(),
  ];

  return defineConfig({
    define: envDefine,
    resolve: {
      alias: {
        "@": path.join(process.cwd(), "src"),
      },
    },
    plugins,
    server: {
      host: "0.0.0.0",
      port: 8080,
      fs: {
        allow: fsAllowDirs,
      },
    },
    preview: {
      fs: {
        allow: fsAllowDirs,
      },
    },
  });
});
