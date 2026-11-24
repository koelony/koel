/**
 * Test preload (bunfig.toml): lets `bun test` import files the way Vite does for the extension,
 * `?inline` (CSS as a string) and `?raw` (any file as a string).
 */
import { plugin } from "bun";

plugin({
  name: "vite-string-imports",
  setup(build) {
    build.onLoad({ filter: /\.(css|svg)$/ }, async (args) => {
      if (!/[?](inline|raw)$/.test(args.path) && !args.path.endsWith(".svg")) return undefined;
      const file = args.path.replace(/[?].*$/, "");
      return {
        contents: `export default ${JSON.stringify(await Bun.file(file).text())};`,
        loader: "js",
      };
    });
  },
});
