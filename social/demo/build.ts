// Önizlemeyi tek HTML dosyasına derler: bun demo/build.ts → demo/dist/index.html
const out = await Bun.build({ entrypoints: [`${import.meta.dir}/index.html`], target: "browser", minify: true, define: { "process.env.NODE_ENV": '"production"' } });
if (!out.success) throw new AggregateError(out.logs, "Önizleme derlenemedi");
const text = async (ext: string) => (await Promise.all(out.outputs.filter((f) => f.path.endsWith(ext)).map((f) => f.text()))).join("\n");
const css = await text(".css");
const js = (await text(".js")).replaceAll("</script", "<\\/script");
const html = (await text(".html"))
  .replace(/<link rel="stylesheet"[^>]*>/g, "")
  .replace(/<script[^>]*src=[^>]*><\/script>/g, "")
  .replace("</head>", () => `<style>${css}</style></head>`)
  .replace("</body>", () => `<script type="module">${js}</script></body>`);
await Bun.write(`${import.meta.dir}/dist/index.html`, html);
console.log(`demo/dist/index.html ${(html.length / 1024).toFixed(0)} KB`);
