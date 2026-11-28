/**
 * site — `docs/` publishing. The site has no build step (it ships committed bytes), so the only
 * things worth guarding are the ones a human would not notice breaking: every screenshot pair ends
 * up copied, the manifest keeps the IR metadata, and a half-shot page is skipped instead of being
 * published as a broken comparison.
 */

import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildSite } from '../src/site.ts';

// 1×1 transparent PNG: the site never decodes the bytes, so a stub is enough.
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64',
);

const roots: string[] = [];

async function makeRoot(): Promise<string> {
	const root = await mkdtemp(path.join(tmpdir(), 'tsx2umg-site-'));
	roots.push(root);
	await mkdir(path.join(root, 'build/shots'), { recursive: true });
	await mkdir(path.join(root, 'build/components'), { recursive: true });
	return root;
}

async function pair(root: string, slug: string): Promise<void> {
	await writeFile(path.join(root, 'build/shots', `web_${slug}.png`), PNG);
	await writeFile(path.join(root, 'build/shots', `umg_${slug}.png`), PNG);
}

async function pageIr(root: string, slug: string, name: string): Promise<void> {
	const ir = {
		schema: 'umg-ir/1',
		name,
		design: [1920, 1080],
		root: { type: 'CanvasPanel', name: 'Root', props: {}, children: [{ slot: {}, widget: { type: 'TextBlock', name: 'Title', props: {}, children: [] } }] },
	};
	await writeFile(path.join(root, `build/${slug}.ir.json`), JSON.stringify(ir));
}

afterAll(async () => {
	await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

describe('buildSite', () => {
	test('copies each pair and records the IR metadata', async () => {
		const root = await makeRoot();
		await pair(root, 'main-menu');
		await pageIr(root, 'main-menu', 'MainMenu');

		const pages = await buildSite(root, path.join(root, 'build/shots'));

		expect(pages).toHaveLength(1);
		expect(pages[0]?.slug).toBe('main-menu');
		expect(pages[0]?.title).toBe('MainMenu');
		expect(pages[0]?.widgets).toBe(2);
		expect(pages[0]?.design).toEqual([1920, 1080]);
		expect(pages[0]?.component).toBe(false);

		const web = path.join(root, 'docs/previews/main-menu/web.png');
		const umg = path.join(root, 'docs/previews/main-menu/umg.png');
		expect(existsSync(web)).toBe(true);
		expect(existsSync(umg)).toBe(true);
		expect(existsSync(path.join(root, 'docs/index.html'))).toBe(true);
		expect(existsSync(path.join(root, 'docs/previews.json'))).toBe(true);
		// Pages "deploy from a branch /docs": Jekyll must stay out of the way.
		expect(existsSync(path.join(root, 'docs/.nojekyll'))).toBe(true);
	});

	test('writes the manifest the viewer reads', async () => {
		const root = await makeRoot();
		await pair(root, 'controls-gallery');
		await buildSite(root, path.join(root, 'build/shots'));

		const manifest = JSON.parse(await readFile(path.join(root, 'docs/previews.json'), 'utf8')) as {
			pages: Array<{ slug: string; title: string; web: string; umg: string }>;
		};
		expect(manifest.pages).toEqual([
			{ slug: 'controls-gallery', title: 'controls-gallery', web: 'controls-gallery/web.png', umg: 'controls-gallery/umg.png' },
		]);
	});

	test('component IRs are flagged and read from build/components', async () => {
		const root = await makeRoot();
		await pair(root, 'stat-card');
		await writeFile(
			path.join(root, 'build/components/stat-card.ir.json'),
			JSON.stringify({ schema: 'umg-ir/1', name: 'StatCard', design: [560, 260], root: { type: 'Border', name: 'B', props: {}, children: [] } }),
		);

		const pages = await buildSite(root, path.join(root, 'build/shots'));
		expect(pages[0]?.title).toBe('StatCard');
		expect(pages[0]?.component).toBe(true);
		expect(pages[0]?.widgets).toBe(1);
		expect(pages[0]?.design).toEqual([560, 260]);
	});

	test('a page shot on only one side is skipped', async () => {
		const root = await makeRoot();
		await pair(root, 'main-menu');
		await writeFile(path.join(root, 'build/shots/web_orphan.png'), PNG);

		const pages = await buildSite(root, path.join(root, 'build/shots'));
		expect(pages.map((page) => page.slug)).toEqual(['main-menu']);
	});

	test('no pairs at all is an explicit failure, not an empty site', async () => {
		const root = await makeRoot();
		await expect(buildSite(root, path.join(root, 'build/shots'))).rejects.toThrow(/run verify first/);
	});

	test('the viewer embeds the pages and needs no network', async () => {
		const root = await makeRoot();
		await pair(root, 'main-menu');
		await buildSite(root, path.join(root, 'build/shots'));

		const html = await readFile(path.join(root, 'docs/index.html'), 'utf8');
		expect(html).toContain('"slug":"main-menu"');
		// self-contained: no script/link tags pointing elsewhere
		expect(html).not.toMatch(/<script[^>]+src=/);
		expect(html).not.toMatch(/<link[^>]+href="http/);
	});
});
