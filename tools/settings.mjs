import { readFile } from "node:fs/promises";

export async function getSource() {
  try {
    const { source } = JSON.parse(await readFile("settings.local.json", "utf8"));
    if (source) return source;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  throw new Error('Create settings.local.json containing { "source": "<folder holding the PDFs>" }');
}
