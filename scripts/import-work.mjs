import { importWork } from "../src/lib/import-work.ts";

const [, , flag, file] = process.argv;
if (flag !== "--input" || !file || process.argv.length !== 4) {
  console.error("用法：npm run import:work -- --input <清单路径>");
  process.exitCode = 1;
} else {
  const result = await importWork(file);
  const base = "http://127.0.0.1:3217/";
  console.log(JSON.stringify({
    ...result,
    imageUrl: result.imageId ? base + "?id=" + result.imageId : undefined,
    noteUrl: result.noteId ? base + "?note=" + result.noteId : undefined,
  }));
  if (!result.ok) process.exitCode = 1;
}
