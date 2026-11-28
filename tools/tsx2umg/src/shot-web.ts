#!/usr/bin/env node
/**
 * shot-web — render the preview HTML with headless Edge and save a PNG at the design size.
 *
 * Channel A of the acceptance harness (docs §10.4): the web side of the double-render
 * comparison. Kept separate from the CLI because it shells out to a browser, which the authoring
 * commands do not need.
 *
 *   node --experimental-strip-types src/shot-web.ts <html> [--out png] [--size 1920x1080]
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const EDGE_CANDIDATES = [
	'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
	'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
	'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
];

function findBrowser(): string {
	for (const candidate of EDGE_CANDIDATES) {
		if (existsSync(candidate)) return candidate;
	}
	throw new Error('shot-web: no Edge/Chrome found');
}

function parse(argv: string[]): { html?: string; out?: string; size: string } {
	let html: string | undefined;
	let out: string | undefined;
	let size = '1920x1080';
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--out') { out = argv[++i]; continue; }
		if (arg === '--size') { size = argv[++i] ?? size; continue; }
		html = arg;
	}
	return { html, out, size };
}

async function main(): Promise<number> {
	const { html, out, size } = parse(process.argv.slice(2));
	if (!html) {
		console.error('usage: shot-web <preview.html> [--out png] [--size WxH]');
		return 2;
	}
	const htmlPath = path.resolve(html);
	const htmlText = await readFile(htmlPath, 'utf8');
	const pageName = /<title>TSX2UMG preview — ([^<]+)<\/title>/.exec(htmlText)?.[1] ?? path.basename(htmlPath, '.html');
	const slug = pageName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
	const repoRoot = path.resolve(import.meta.dirname, '..', '..');
	const outPath = path.resolve(repoRoot, out ?? `build/umg/shots/web_${slug}.png`);
	await mkdir(path.dirname(outPath), { recursive: true });

	const [width, height] = size.split('x').map((value) => Number(value));
	const browser = findBrowser();
	await new Promise<void>((resolve, reject) => {
		const child = spawn(browser, [
			'--headless=new',
			'--disable-gpu',
			'--hide-scrollbars',
			'--allow-file-access-from-files',
			'--default-background-color=00000000',
			`--window-size=${width},${height}`,
			`--screenshot=${outPath}`,
			pathToFileURL(htmlPath).href,
		], { stdio: 'ignore' });
		child.on('error', reject);
		child.on('close', () => resolve());
	});
	// Headless Edge returns before the screenshot file is fully flushed on Windows.
	for (let attempt = 0; attempt < 20 && !existsSync(outPath); attempt += 1) {
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	if (!existsSync(outPath)) {
		throw new Error('shot-web: browser produced no file');
	}
	console.log(outPath);
	return 0;
}

main().then((code) => process.exit(code), (error: unknown) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(3);
});
