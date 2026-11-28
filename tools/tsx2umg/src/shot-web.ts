#!/usr/bin/env node
/**
 * shot-web — render the preview HTML with headless Edge/Chrome and save a PNG at the design size.
 *
 * Channel A of the acceptance harness (docs §10.4): the web side of the double-render
 * comparison. Exported so the CLI can drive it (`tsx2umg shot-web`) and also runnable directly:
 *
 *   bun src/shot-web.ts <html> [--out png] [--size 1920x1080]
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

export interface ShotWebOptions {
	htmlPath: string;
	out?: string;
	size?: string;
}

/** Render the preview HTML to a PNG. `out` defaults to build/shots/web_<slug>.png. */
export async function shotWeb(options: ShotWebOptions): Promise<string> {
	const htmlPath = path.resolve(options.htmlPath);
	const htmlText = await readFile(htmlPath, 'utf8');
	const pageName = /<title>TSX2UMG preview — ([^<]+)<\/title>/.exec(htmlText)?.[1] ?? path.basename(htmlPath, '.html');
	const pageSlug = pageName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
	const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
	const outPath = path.resolve(repoRoot, options.out ?? `build/shots/web_${pageSlug}.png`);
	await mkdir(path.dirname(outPath), { recursive: true });

	const [width, height] = (options.size ?? '1920x1080').split('x').map((value) => Number(value));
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
	return outPath;
}

function parse(argv: string[]): ShotWebOptions {
	let htmlPath: string | undefined;
	let out: string | undefined;
	let size: string | undefined;
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === '--out') { out = argv[++i]; continue; }
		if (arg === '--size') { size = argv[++i]; continue; }
		htmlPath = arg;
	}
	if (!htmlPath) throw new Error('usage: shot-web <preview.html> [--out png] [--size WxH]');
	return { htmlPath, out, size };
}

if (import.meta.main) {
	let options: ShotWebOptions;
	try {
		options = parse(process.argv.slice(2));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
	shotWeb(options).then(
		(file) => {
			console.log(file);
			process.exit(0);
		},
		(error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exit(3);
		},
	);
}
