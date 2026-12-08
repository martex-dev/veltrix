/** The release page of the current version, from CHANGELOG.md (--title: its title). */
import fs from 'node:fs';

const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const log = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const part = log.split(/^## /m).find((s) => s.startsWith(version + ' '));
if (!part) throw new Error(`CHANGELOG.md says nothing about ${version}`);
const [head, ...body] = part.split('\n');
if (process.argv.includes('--title')) console.log(`Veltrix ${version}: ${head.replace(/^.*?: /, '')}`);
else
  console.log(`**[Download Veltrix for Windows](https://github.com/martex-dev/veltrix/releases/latest/download/Veltrix-Setup.exe)**: run it, and Veltrix installs with a desktop icon and keeps itself up to date. It is not code-signed yet, so Windows may ask once: *More info*, then *Run anyway*.

${body.join('\n').trim()}`);
