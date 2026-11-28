#!/usr/bin/env node
/**
 * tsx2umg — authoring CLI for the TSX2UMG pipeline.
 *
 *   tsx2umg check   <page.umg.tsx>                     type check + IR validation
 *   tsx2umg ir      <page.umg.tsx> [--out f.json]      emit umg-ir/1
 *   tsx2umg preview <page.umg.tsx> [--out f.html] [--open] [--serve]
 *   tsx2umg bake    <page.umg.tsx> [--assets m.json] [--out /Game/...] [--report f.json] [--force] [--component]
 *   tsx2umg shot    <asset path> [--out f.png] [--size 1920x1080]
 *   tsx2umg shot-web <page.umg.tsx> [--assets m.json] [--out f.png] [--size WxH]
 *   tsx2umg verify  <page.umg.tsx>                     ir -> preview -> bake -> both shots, one pass
 *   tsx2umg accept  [<page.umg.tsx> ...]               verify pages, publish the site, assert the deltas
 *   tsx2umg site                                       build/shots -> docs/ (GitHub Pages)
 *
 * Exit codes follow the bake report contract (docs §7.5): 0 ok, 2 author-fixable, 3 execution
 * failure. `check` returns 2 on any issue so it composes in scripts.
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPage, typeCheck } from './load.ts';
import { toIr, type UmgIr } from './page.ts';
import { checkIr } from './check.ts';
import { COMPONENT_ASSET_ROOT, expandVariants, loadComponentDir, planComponents, type ComponentPlan } from './components.ts';
import { renderHtml, type AssetMap } from './preview.ts';
import { bake, engineTag, readReport, shot, shotDir, REPO_ROOT } from './unreal.ts';
import { shotWeb } from './shot-web.ts';
import { buildSite, SITE_DIR } from './site.ts';
import { checkSiteArtifacts, evaluateBaseline, baselineFrom, readBaseline, writeBaseline } from './accept.ts';
import type { WidgetNode } from './jsx-runtime.ts';

interface Options {
	positional: string[];
	flags: Record<string, string | true>;
}

function parseArgs(argv: string[]): Options {
	const positional: string[] = [];
	const flags: Record<string, string | true> = {};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (!arg.startsWith('--')) {
			positional.push(arg);
			continue;
		}
		const key = arg.slice(2);
		const next = argv[index + 1];
		if (next !== undefined && !next.startsWith('--')) {
			flags[key] = next;
			index += 1;
		} else {
			flags[key] = true;
		}
	}
	return { positional, flags };
}

function stringFlag(options: Options, name: string): string | undefined {
	const value = options.flags[name];
	return typeof value === 'string' ? value : undefined;
}

function resolveOut(value: string | undefined, fallback: string): string {
	return path.resolve(REPO_ROOT, value ?? fallback);
}

/** Screenshot path for the engine in play; keeps 4.27 and 5.x images from overwriting each other. */
function resolveShot(value: string | undefined, name: string): string {
	return resolveOut(value, path.join(shotDir(), name));
}

/** `--component` bakes into (and shots from) the component asset root instead of the page one. */
function assetRoot(options: Options): string {
	return stringFlag(options, 'asset-root') ?? (options.flags.component === true ? COMPONENT_ASSET_ROOT : '/Game/Generated/UI');
}

function slug(name: string): string {
	return name
		.replace(/([a-z0-9])([A-Z])/g, '$1-$2')
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, '-');
}

function printIssues(issues: ReturnType<typeof checkIr>): void {
	for (const issue of issues) {
		console.error(`  ${issue.code} ${issue.path}: ${issue.message}`);
	}
}

async function loadAssets(manifestPath: string | undefined, explicit = false): Promise<{ map: AssetMap; path?: string }> {
	if (!manifestPath) return { map: {} };
	const absolute = path.resolve(REPO_ROOT, manifestPath);
	if (!existsSync(absolute)) {
		if (explicit) throw new Error(`assets manifest not found: ${absolute}`);
		console.error(`warn: no assets manifest (${path.relative(REPO_ROOT, absolute)}); rendering without images`);
		return { map: {} };
	}
	const json = JSON.parse(await readFile(absolute, 'utf8')) as {
		assets?: Array<{ name: string; type: string; src: string }>;
	};
	const baseDir = path.dirname(absolute);
	const map: AssetMap = {};
	for (const asset of json.assets ?? []) {
		// Fonts take part too: the preview registers them as @font-face so a TextBlock previews
		// with the very TTF the bake imports into Unreal.
		if (asset.type !== 'image' && asset.type !== 'font') continue;
		map[asset.name] = pathToFileURL(path.resolve(baseDir, asset.src)).href;
	}
	return { map, path: absolute };
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
	await mkdir(path.dirname(filePath), { recursive: true });
	await writeFile(filePath, `${JSON.stringify(data, null, '\t')}\n`, 'utf8');
}

/** Component pages live next to the examples: one file per component, `component: true`. */
const COMPONENT_DIR = path.resolve(REPO_ROOT, 'tools', 'tsx2umg', 'examples', 'components');

interface PreparedPage {
	ir: UmgIr;
	issues: ReturnType<typeof checkIr>;
	plan: ComponentPlan;
	/** Component roots by name, for the preview renderer. */
	components: Record<string, WidgetNode>;
}

/**
 * Loads the page, then everything it references. A `<wbp ref>` that the preview cannot rehearse is
 * pointless, so refs are resolved (and the referenced pages checked) before any UE launch.
 */
async function preparePage(sourceFile: string): Promise<PreparedPage> {
	const { page } = await loadPage(sourceFile);
	const ir = toIr(page);
	const registry = await loadComponentDir(COMPONENT_DIR);
	// `props` on `<wbp>` becomes a baked variant *before* planning, so the DAG walk, the preview and
	// the baker all treat it as an ordinary component with its own WBP asset.
	const expanded = expandVariants(ir, registry);
	const plan = planComponents(expanded.ir, registry);
	const components: Record<string, WidgetNode> = {};
	for (const entry of plan.order) {
		components[entry.name] = entry.ir.root;
	}
	// The expanded copy is what everything downstream sees: check, preview inlining, bake.
	const finalIr = expanded.ir;
	return { ir: finalIr, issues: [...checkIr(finalIr), ...expanded.issues, ...plan.issues], plan, components };
}

async function prepareIr(sourceFile: string): Promise<{ ir: UmgIr; issues: ReturnType<typeof checkIr> }> {
	const { ir, issues } = await preparePage(sourceFile);
	return { ir, issues };
}

async function cmdCheck(options: Options): Promise<number> {
	const source = options.positional[0];
	if (!source) {
		console.error('usage: tsx2umg check <page.umg.tsx>');
		return 3;
	}
	const typeErrors = typeCheck(path.resolve(import.meta.dirname, '..'));
	if (typeErrors.length) {
		console.error('type errors:');
		for (const line of typeErrors) console.error(line);
		return 2;
	}
	console.log('type check: ok');

	const { issues } = await prepareIr(source);
	// `W_` codes are advisory: the IR is still bakeable, the pipeline just cannot hold the web
	// preview to the same pixels (nine-slice `border` has no tintable CSS equivalent).
	const warnings = issues.filter((issue) => issue.code.startsWith('W_'));
	const errors = issues.filter((issue) => !issue.code.startsWith('W_'));
	if (warnings.length) {
		console.log(`ir: ${warnings.length} warning(s)`);
		printIssues(warnings);
	}
	if (errors.length) {
		console.error(`ir: ${errors.length} issue(s)`);
		printIssues(errors);
		return 2;
	}
	console.log('ir: ok');
	return 0;
}

async function cmdIr(options: Options): Promise<number> {
	const source = options.positional[0];
	if (!source) {
		console.error('usage: tsx2umg ir <page.umg.tsx> [--out f.json]');
		return 3;
	}
	const { ir, issues } = await prepareIr(source);
	if (issues.length) {
		printIssues(issues);
		return 2;
	}
	const out = resolveOut(stringFlag(options, 'out'), `build/${slug(ir.name)}.ir.json`);
	await writeJson(out, ir);
	console.log(`${out}  (${ir.texts.length} texts)`);
	return 0;
}

async function cmdPreview(options: Options): Promise<number> {
	const source = options.positional[0];
	if (!source) {
		console.error('usage: tsx2umg preview <page.umg.tsx> [--out f.html] [--open] [--serve]');
		return 3;
	}
	const { ir, issues, components } = await preparePage(source);
	if (issues.length) {
		printIssues(issues);
		return 2;
	}
	const assets = await loadAssets(stringFlag(options, 'assets') ?? 'build/assets.json', stringFlag(options, 'assets') !== undefined);
	const html = renderHtml(ir, assets.map, components);
	const out = resolveOut(stringFlag(options, 'out'), `build/preview/${slug(ir.name)}.html`);
	await mkdir(path.dirname(out), { recursive: true });
	await writeFile(out, html, 'utf8');
	console.log(out);

	if (options.flags.open === true) {
		const { spawn } = await import('node:child_process');
		spawn('cmd', ['/c', 'start', '', out], { detached: true, stdio: 'ignore' }).unref();
	}
	if (options.flags.serve === true) {
		const { servePreview } = await import('./serve.ts');
		await servePreview(source, Number(stringFlag(options, 'port') ?? 5173), stringFlag(options, 'assets') ?? 'build/assets.json');
	}
	return 0;
}

async function cmdBake(options: Options): Promise<number> {
	const source = options.positional[0];
	if (!source) {
		console.error('usage: tsx2umg bake <page.umg.tsx> [--assets m.json] [--out /Game/...] [--report f.json] [--force]');
		return 3;
	}
	const { ir, issues, plan } = await preparePage(source);
	if (issues.length) {
		printIssues(issues);
		return 2;
	}

	const assets = await loadAssets(stringFlag(options, 'assets') ?? 'build/assets.json', stringFlag(options, 'assets') !== undefined);

	// Components first, dependency-first: the parent stores the component's *class*, so the asset
	// has to exist on disk before the parent's bake tries to load it.
	for (const entry of plan.order) {
		console.log(`baking component ${entry.name} -> ${COMPONENT_ASSET_ROOT}`);
		const componentIr = resolveOut(undefined, `build/components/${slug(entry.name)}.ir.json`);
		await writeJson(componentIr, entry.ir);
		const componentReport = resolveOut(undefined, `build/bake-report.${slug(entry.name)}.json`);
		const componentResult = await bake({
			irPath: componentIr,
			outRoot: COMPONENT_ASSET_ROOT,
			assetsPath: assets.path,
			reportPath: componentReport,
			force: options.flags.force === true,
			logPath: resolveOut(undefined, `build/bake-${slug(entry.name)}.log`),
		});
		const report = await readReport(componentReport);
		if (!report?.ok) {
			console.error(`component bake failed (${entry.name}, exit ${componentResult.code})`);
			if (report?.error) console.error(`  ${report.error.code ?? 'E_INTERNAL'} ${report.error.path ?? ''}: ${report.error.message ?? ''}`);
			else console.error(`  no report written; see build/bake-${slug(entry.name)}.log`);
			return componentResult.code === 2 ? 2 : 3;
		}
		const stats = report.stats ?? {};
		console.log(`ok  component=${entry.name}  widgets=${stats.widgets ?? '?'}  vars=${stats.variables ?? '?'}`);
	}

	const irPath = resolveOut(stringFlag(options, 'ir-out'), `build/${slug(ir.name)}.ir.json`);
	await writeJson(irPath, ir);
	const reportPath = resolveOut(stringFlag(options, 'report'), `build/bake-report.json`);

	console.log(`baking ${ir.name} -> ${assetRoot(options)}`);
	const result = await bake({
		irPath,
		outRoot: assetRoot(options),
		assetsPath: assets.path,
		reportPath,
		force: options.flags.force === true,
		logPath: resolveOut(stringFlag(options, 'log'), 'build/bake.log'),
	});

	const report = await readReport(reportPath);
	if (report?.ok) {
		const stats = report.stats ?? {};
		console.log(`ok  page=${report.page ?? ir.name}  widgets=${stats.widgets ?? '?'}  vars=${stats.variables ?? '?'}  assets=${stats.assetsAdded ?? 0}/${stats.assetsReimported ?? 0}`);
		if (report.warnings?.length) {
			for (const warning of report.warnings) console.log(`  warn: ${warning}`);
		}
		return 0;
	}
	console.error(`bake failed (exit ${result.code})`);
	if (report?.error) console.error(`  ${report.error.code ?? 'E_INTERNAL'} ${report.error.path ?? ''}: ${report.error.message ?? ''}`);
	else console.error('  no report written; see build/bake.log');
	return result.code === 2 ? 2 : 3;
}

async function cmdShot(options: Options): Promise<number> {
	const assetPath = options.positional[0];
	if (!assetPath) {
		console.error('usage: tsx2umg shot <asset path> [--out f.png] [--size 1920x1080]');
		return 3;
	}
	const name = assetPath.split('/').pop() ?? 'shot';
	const out = resolveShot(stringFlag(options, 'out'), `${slug(name)}.png`);
	const result = await shot({
		assetPath,
		outPng: out,
		size: stringFlag(options, 'size'),
		verbosePath: stringFlag(options, 'verbose') ? resolveOut(stringFlag(options, 'verbose'), path.join(shotDir(), 'layout.txt')) : undefined,
		logPath: resolveOut(stringFlag(options, 'log'), 'build/shot.log'),
	});
	if (result.code !== 0) {
		console.error(`shot failed (exit ${result.code}); see build/shot.log`);
		return 3;
	}
	console.log(out);
	return 0;
}

async function cmdShotWeb(options: Options): Promise<number> {
	const source = options.positional[0];
	if (!source) {
		console.error('usage: tsx2umg shot-web <page.umg.tsx> [--assets m.json] [--out f.png] [--size WxH]');
		return 3;
	}
	const { ir, issues, components } = await preparePage(source);
	if (issues.length) {
		printIssues(issues);
		return 2;
	}
	const assets = await loadAssets(stringFlag(options, 'assets') ?? 'build/assets.json', stringFlag(options, 'assets') !== undefined);
	// No HUD in the captured render: it would show up as a band of difference against the UMG shot.
	const html = renderHtml(ir, assets.map, components, { hud: false, capture: true });
	const htmlPath = resolveOut(stringFlag(options, 'html'), `build/preview/${slug(ir.name)}.html`);
	await mkdir(path.dirname(htmlPath), { recursive: true });
	await writeFile(htmlPath, html, 'utf8');

	const out = resolveShot(stringFlag(options, 'out'), `web_${slug(ir.name)}.png`);
	const png = await shotWeb({
		htmlPath,
		out,
		size: stringFlag(options, 'size') ?? `${ir.design[0]}x${ir.design[1]}`,
	});
	console.log(png);
	return 0;
}

async function cmdVerify(options: Options): Promise<number> {
	const source = options.positional[0];
	if (!source) {
		console.error('usage: tsx2umg verify <page.umg.tsx>');
		return 3;
	}
	const checkCode = await cmdCheck(options);
	if (checkCode !== 0) return checkCode;
	const previewCode = await cmdPreview(options);
	if (previewCode !== 0) return previewCode;
	const bakeCode = await cmdBake(options);
	if (bakeCode !== 0) return bakeCode;
	const webShotCode = await cmdShotWeb(options);
	if (webShotCode !== 0) return webShotCode;

	const { ir } = await prepareIr(source);
	const shotCode = await cmdShot({
		positional: [`${assetRoot(options)}/WBP_${ir.name}`],
		flags: {
			...options.flags,
			size: stringFlag(options, 'size') ?? `${ir.design[0]}x${ir.design[1]}`,
			out: resolveShot(undefined, `umg_${slug(ir.name)}.png`),
		},
	});
	return shotCode;
}

/**
 * Publishes the comparison site. `docs/` is the Pages root, so this only writes plain files:
 * the two PNGs per page (copied into `docs/previews/<slug>/`), a `previews.json` manifest and the
 * self-contained viewer `docs/index.html`. No JS build step, no CDN.
 */
/**
 * Publishes the comparison site. `docs/` is the Pages root, so this only writes plain files:
 * the two PNGs per page (copied into `docs/previews/<engine>/<slug>/`), a `previews.json` manifest,
 * the self-contained viewer `docs/index.html` and `docs/pages/*.html` for the repo's own docs.
 */
async function cmdSite(options: Options): Promise<number> {	const shotsDir = resolveOut(stringFlag(options, 'shots'), 'build/shots');
	const site = await buildSite(REPO_ROOT, shotsDir);
	for (const page of site.pages) {
		const gap = page.metric ? `  t=8: ${page.metric.mean.toFixed(2)}/255, >8 ${page.metric.over.toFixed(2)}%` : '';
		console.log(`  ${page.engine.padEnd(5)} ${page.slug.padEnd(20)} ${page.title}${page.component ? ' (component)' : ''}${gap}`);
	}
	for (const doc of site.docs) console.log(`  doc  ${doc.href}`);
	console.log(
		`${site.pages.length} page(s) on ${site.engines.length} engine(s) -> ${path.relative(REPO_ROOT, path.join(REPO_ROOT, SITE_DIR, 'index.html'))}`,
	);
	return 0;
}

/**
 * The acceptance set: what `accept` re-renders and what the baseline is recorded for.
 *
 * The two probes are part of the set on purpose: `anchor-probe` is five squares at exactly known
 * canvas rects (it measures 0.00, so any slot / DPI / render-target regression shows up as a jump,
 * not as a slow drift), and `text-probe` is text only (it records how much of the budget is glyph
 * rasterization, so a later text-metric change is attributable).
 */
const ACCEPT_PAGES: Array<{ file: string; component?: boolean }> = [
	{ file: 'examples/controls-gallery.umg.tsx' },
	{ file: 'examples/component-host.umg.tsx' },
	{ file: 'examples/main-menu.umg.tsx' },
	{ file: 'examples/anchor-probe.umg.tsx' },
	{ file: 'examples/text-probe.umg.tsx' },
	{ file: 'examples/nine-slice.umg.tsx' },
	{ file: 'examples/components/stat-card.umg.tsx', component: true },
	{ file: 'examples/components/stat-pair.umg.tsx', component: true },
];

const ACCEPT_BASELINE = 'tools/tsx2umg/accept-baseline.json';

/**
 * `accept` — the gate. Re-renders the acceptance pages on both channels, rebuilds the site from the
 * fresh screenshots, then asserts the measured difference against `accept-baseline.json`.
 *
 *   --ci        no engine needed: only prove the committed docs/ site is self-consistent
 *   --no-verify reuse the screenshots already on disk (fast loop while adjusting layout)
 *   --update    re-record the baseline from this run
 *   --page x    narrow to one acceptance page (substring match on the example path)
 */
async function cmdAccept(options: Options): Promise<number> {
	if (options.flags.ci === true) {
		const check = await checkSiteArtifacts(REPO_ROOT);
		for (const problem of check.problems) console.error(`fail  ${problem}`);
		console.log(
			check.ok
				? `site: ok  ${(check.bytes / 1024).toFixed(0)} KB committed`
				: `site: ${check.problems.length} problem(s)`,
		);
		return check.ok ? 0 : 2;
	}

	const wanted = stringFlag(options, 'page');
	const pages = wanted ? ACCEPT_PAGES.filter((page) => page.file.includes(wanted)) : ACCEPT_PAGES;
	if (!pages.length) {
		console.error(`no acceptance page matches "${wanted}"`);
		return 3;
	}

	if (options.flags['no-verify'] !== true) {
		for (const page of pages) {
			console.log(`\n== verify ${page.file}${page.component ? ' (component)' : ''}`);
			const code = await cmdVerify({
				positional: [page.file],
				flags: {
					assets: stringFlag(options, 'assets') ?? 'build/assets.json',
					...(page.component ? { component: true } : {}),
				},
			});
			if (code !== 0) {
				console.error(`accept: verify failed for ${page.file} (exit ${code})`);
				return code;
			}
		}
	}

	const site = await buildSite(REPO_ROOT, resolveOut(stringFlag(options, 'shots'), 'build/shots'));
	const baselinePath = path.resolve(REPO_ROOT, ACCEPT_BASELINE);
	const baseline = await readBaseline(baselinePath);

	if (options.flags.update === true) {
		await writeBaseline(baselinePath, baselineFrom(site));
		console.log(`\nbaseline re-recorded: ${ACCEPT_BASELINE} (${Object.keys(baselineFrom(site).pages).length} pages)`);
	}

	const result = evaluateBaseline(site, options.flags.update === true ? baselineFrom(site) : baseline);
	console.log('\npage                         baseline        measured        status');
	for (const row of result.rows) {
		const base = row.baseline ? `${row.baseline.mean.toFixed(2)} / ${row.baseline.over.toFixed(2)}%` : '—';
		const measured = `${row.measured.mean.toFixed(2)} / ${row.measured.over.toFixed(2)}%`;
		console.log(`${row.key.padEnd(28)} ${base.padEnd(15)} ${measured.padEnd(15)} ${row.status}`);
		for (const reason of row.reasons) console.log(`    ${reason}`);
	}
	if (!result.ok) {
		console.error('\naccept: FAILED — layout regressed beyond the recorded tolerance');
		return 2;
	}
	console.log('\naccept: ok');
	return 0;
}

async function main(): Promise<number> {
	const argv = process.argv.slice(2);
	const command = argv[0];
	const options = parseArgs(argv.slice(1));
	switch (command) {
		case 'check':
			return cmdCheck(options);
		case 'ir':
			return cmdIr(options);
		case 'preview':
		case 'dev':
			return cmdPreview(options);
		case 'bake':
			return cmdBake(options);
		case 'shot':
			return cmdShot(options);
		case 'shot-web':
			return cmdShotWeb(options);
		case 'verify':
			return cmdVerify(options);
		case 'site':
			return cmdSite(options);
		case 'accept':
			return cmdAccept(options);
		default:
			console.error('usage: tsx2umg <check|ir|preview|bake|shot|shot-web|verify|site|accept> <args>');
			return 3;
	}
}

main().then(
	(code) => process.exit(code),
	(error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(3);
	},
);




