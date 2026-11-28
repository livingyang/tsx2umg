/**
 * site — `docs/` publishing, engine-aware. The site has no build step (it ships committed bytes),
 * so the things worth guarding are the ones a human would not notice breaking: every screenshot
 * pair is copied under its engine, the manifest carries the baseline metric, a half-shot page is
 * skipped instead of published broken, stale preview dirs are pruned while the repo's own files
 * survive, and the viewer stays self-contained.
 */

import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildSite } from '../src/site.ts';

// A real 1×1 RGBA PNG: small enough to inline, real enough for the decoder to accept.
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
	await mkdir(path.join(root, 'docs'), { recursive: true });
	return root;
}

async function pair(root: string, engine: string, slug: string): Promise<void> {
	await mkdir(path.join(root, 'build/shots', engine), { recursive: true });
	await writeFile(path.join(root, `build/shots/${engine}/web_${slug}.png`), PNG);
	await writeFile(path.join(root, `build/shots/${engine}/umg_${slug}.png`), PNG);
}

async function pageIr(root: string, slug: string, name: string): Promise<void> {
	await writeFile(
		path.join(root, `build/${slug}.ir.json`),
		JSON.stringify({
			schema: 'umg-ir/1',
			name,
			design: [1920, 1080],
			root: {
				type: 'CanvasPanel',
				name: 'Root',
				props: {},
				children: [{ slot: {}, widget: { type: 'TextBlock', name: 'Title', props: {}, children: [] } }],
			},
		}),
	);
}

afterAll(async () => {
	await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

describe('buildSite', () => {
	test('copies each pair per engine and records IR metadata', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'main-menu');
		await pageIr(root, 'main-menu', 'MainMenu');

		const site = await buildSite(root);

		expect(site.engines).toEqual(['4.27']);
		expect(site.pages).toHaveLength(1);
		const page = site.pages[0]!;
		expect(page.slug).toBe('main-menu');
		expect(page.title).toBe('MainMenu');
		expect(page.widgets).toBe(2);
		expect(page.design).toEqual([1920, 1080]);
		expect(page.component).toBe(false);
		expect(page.web).toBe('4.27/main-menu/web.png');
		// identical stubs decode, so the baseline metric exists and is zero
		expect(page.metric?.mean).toBe(0);

		expect(existsSync(path.join(root, 'docs/previews/4.27/main-menu/web.png'))).toBe(true);
		expect(existsSync(path.join(root, 'docs/previews/4.27/main-menu/umg.png'))).toBe(true);
		expect(existsSync(path.join(root, 'docs/index.html'))).toBe(true);
		expect(existsSync(path.join(root, 'docs/previews.json'))).toBe(true);
		// Pages "deploy from a branch /docs": Jekyll must stay out of the way.
		expect(existsSync(path.join(root, 'docs/.nojekyll'))).toBe(true);
	});

	test('keeps two engines side by side', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'main-menu');
		await pair(root, '5.7', 'main-menu');

		const site = await buildSite(root);
		expect([...site.engines].sort()).toEqual(['4.27', '5.7']);
		expect(site.pages.map((page) => page.engine)).toEqual(['4.27', '5.7']);
		expect(existsSync(path.join(root, 'docs/previews/5.7/main-menu/umg.png'))).toBe(true);
	});

	test('writes the manifest the viewer reads', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'controls-gallery');
		await buildSite(root);

		const manifest = JSON.parse(await readFile(path.join(root, 'docs/previews.json'), 'utf8')) as {
			engines: string[];
			pages: Array<{ slug: string; web: string; umg: string; metric?: { mean: number } }>;
		};
		expect(manifest.engines).toEqual(['4.27']);
		expect(manifest.pages[0]!.web).toBe('4.27/controls-gallery/web.png');
		expect(manifest.pages[0]!.umg).toBe('4.27/controls-gallery/umg.png');
		expect(manifest.pages[0]!.metric?.mean).toBe(0);
	});

	test('legacy flat shots count as the pinned engine', async () => {
		const root = await makeRoot();
		await writeFile(path.join(root, 'build/shots/web_main-menu.png'), PNG);
		await writeFile(path.join(root, 'build/shots/umg_main-menu.png'), PNG);

		const site = await buildSite(root);
		expect(site.engines).toEqual(['4.27']);
		expect(site.pages[0]!.web).toBe('4.27/main-menu/web.png');
	});

	test('component IRs are flagged and read from build/components', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'stat-card');
		await writeFile(
			path.join(root, 'build/components/stat-card.ir.json'),
			JSON.stringify({
				schema: 'umg-ir/1',
				name: 'StatCard',
				design: [560, 260],
				root: { type: 'Border', name: 'B', props: {}, children: [] },
			}),
		);

		const site = await buildSite(root);
		expect(site.pages[0]!.title).toBe('StatCard');
		expect(site.pages[0]!.component).toBe(true);
		expect(site.pages[0]!.widgets).toBe(1);
		expect(site.pages[0]!.design).toEqual([560, 260]);
	});

	test('a page shot on only one side is skipped', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'main-menu');
		await writeFile(path.join(root, 'build/shots/4.27/web_orphan.png'), PNG);

		const site = await buildSite(root);
		expect(site.pages.map((page) => page.slug)).toEqual(['main-menu']);
	});

	test('no pairs at all is an explicit failure, not an empty site', async () => {
		const root = await makeRoot();
		await expect(buildSite(root)).rejects.toThrow(/run verify first/);
	});

	test('stale preview dirs are pruned, unrelated docs files are not', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'main-menu');
		await buildSite(root);
		await mkdir(path.join(root, 'docs/previews/5.7/stat-card'), { recursive: true });
		await writeFile(path.join(root, 'docs/previews/5.7/stat-card/web.png'), PNG);
		await writeFile(path.join(root, 'docs/NOTES.md'), '# keep me\n');

		await buildSite(root);
		expect(existsSync(path.join(root, 'docs/previews/5.7'))).toBe(false);
		expect(existsSync(path.join(root, 'docs/NOTES.md'))).toBe(true);
	});

	test('docs/*.md become in-site pages and are listed in the manifest', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'main-menu');
		await writeFile(path.join(root, 'docs/HANDOFF.md'), '# 交接文档\n\n- 一\n- 二\n');

		const site = await buildSite(root);
		expect(site.docs.map((doc) => doc.slug)).toContain('HANDOFF');
		const html = await readFile(path.join(root, 'docs/pages/HANDOFF.html'), 'utf8');
		expect(html).toContain('<h1>交接文档</h1>');
		expect(html).toContain('<li>一</li>');
	});

	test('the viewer embeds the pages and needs no network', async () => {
		const root = await makeRoot();
		await pair(root, '4.27', 'main-menu');
		await buildSite(root);

		const html = await readFile(path.join(root, 'docs/index.html'), 'utf8');
		expect(html).toContain('"slug":"main-menu"');
		expect(html).not.toMatch(/<script[^>]+src=/);
		expect(html).not.toMatch(/<link[^>]+href="http/);
	});
});
