/**
 * `preview --serve`: recompiles the page on every request so editing the TSX and refreshing the
 * browser is the whole loop. No watcher, no bundler, no websocket — a page this small does not
 * need one.
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPage } from './compile.ts';
import { toIr } from './page.ts';
import { checkIr } from './check.ts';
import { renderHtml, type AssetMap } from './preview.ts';

async function loadAssets(manifestPath: string): Promise<AssetMap> {
	try {
		const absolute = path.resolve(manifestPath);
		const json = JSON.parse(await readFile(absolute, 'utf8')) as { assets?: Array<{ name: string; type: string; src: string }> };
		const baseDir = path.dirname(absolute);
		const map: AssetMap = {};
		for (const asset of json.assets ?? []) {
			if (asset.type === 'image') map[asset.name] = pathToFileURL(path.resolve(baseDir, asset.src)).href;
		}
		return map;
	} catch {
		return {};
	}
}

export async function servePreview(sourceFile: string, port: number, assetsPath: string): Promise<void> {
	const server = createServer(async (request, response) => {
		try {
			const { page } = await loadPage(sourceFile);
			const ir = toIr(page);
			const issues = checkIr(ir);
			const assets = await loadAssets(assetsPath);
			let html = renderHtml(ir, assets);
			if (issues.length) {
				const list = issues.map((issue) => `<li><b>${issue.code}</b> ${issue.path} — ${issue.message}</li>`).join('');
				html = html.replace('<div id="hud">', `<div id="hud" style="color:#ff7070"><ul>${list}</ul></div><div id="hud">`);
			}
			response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
			response.end(html);
			console.log(`GET ${request.url} -> ${ir.name}${issues.length ? ` (${issues.length} issue(s))` : ''}`);
		} catch (error) {
			response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
			response.end(error instanceof Error ? error.stack ?? error.message : String(error));
			console.error(error);
		}
	});
	await new Promise<void>((resolve) => server.listen(port, resolve));
	console.log(`preview: http://localhost:${port}/  (Ctrl+C to stop)`);
}
