import { discover, download } from './acquire.ts';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.includes(`--${name}`);
const opt = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const only = opt('only');

const commands: Record<string, () => Promise<unknown>> = {
  discover: () => discover(only),
  download: () => download({ only, force: flag('force') }),
  import: async () => (await import('./importer.ts')).importAll({ only }),
  optimize: async () => (await import('./optimize.ts')).optimizeAll({ only, profile: opt('profile') }),
  validate: async () => (await import('./validate.ts')).validateAll(),
  thumbnails: async () => (await import('./thumbnails.ts')).thumbnails({ force: flag('force') }),
  report: async () => (await import('./report.ts')).report(),
  all: async () => {
    for (const c of ['discover', 'download', 'import', 'optimize', 'validate', 'thumbnails', 'report']) await commands[c]!();
  },
};

const run = commands[cmd];
if (!run) {
  console.log(
    `Usage: node tools/asset-pipeline/src/cli.ts <${Object.keys(commands).join('|')}> [--only <sourceId>] [--force] [--profile preview|standard|high]`,
  );
  process.exit(cmd === 'help' ? 0 : 1);
}
await run();
