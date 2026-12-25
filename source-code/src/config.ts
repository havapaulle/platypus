import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

export type GetConfig = (name: string) => string | undefined;

export async function loadConfig(paths: string[]): Promise<GetConfig> {
  const fileVariables: Record<string, string | undefined> = Object.create(null);
  for (const path of paths) {
    Object.assign(fileVariables, parseEnv(await readFile(path, 'utf8')));
  }
  return (name) => fileVariables[name] ?? process.env[name];
}
