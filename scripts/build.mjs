import { build } from "esbuild";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = join(root, "dist");

function entryFor(name) {
    return join(root, "plugins", name, "src", "index.ts");
}

function pluginNames() {
    const dir = join(root, "plugins");
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
        .sort()
        .filter(name => existsSync(entryFor(name)));
}

function headerFor(name) {
    const lines = readFileSync(entryFor(name), "utf8").split(/\r?\n/);
    const end = lines.findIndex(line => !line.startsWith("// @"));
    if (end <= 0) throw new Error(`${name}: missing // @ header at top of src/index.ts`);
    const header = lines.slice(0, end).join("\n");
    for (const field of ["description", "version", "author"]) {
        if (!header.includes(`// @${field} `)) {
            throw new Error(`${name}: header is missing // @${field}`);
        }
    }
    return header;
}

const names = pluginNames();
if (names.length === 0) throw new Error("no plugins found under plugins/*/src/index.ts");

mkdirSync(outDir, { recursive: true });

for (const name of names) {
    const header = headerFor(name);
    const result = await build({
        entryPoints: [entryFor(name)],
        bundle: true,
        format: "iife",
        target: "es2023",
        outfile: join(outDir, `${name}.js`),
        write: false,
        logLevel: "warning",
    });
    if (result.errors.length > 0) throw new Error(`${name}: build failed`);
    const output = result.outputFiles?.[0]?.text;
    if (!output) throw new Error(`${name}: esbuild returned no output`);
    // Sunbird reads metadata from the leading // @ lines, so keep them first.
    writeFileSync(join(outDir, `${name}.js`), `${header}\n${output}`);
    console.log(`built dist/${name}.js (${Buffer.byteLength(output) + header.length} bytes)`);
}
