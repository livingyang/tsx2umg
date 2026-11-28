/**
 * Thin wrapper over the UE command line: bake a page, capture a screenshot, read back the report.
 *
 * Everything project-specific is discovery, not configuration: set `TSX2UMG_PROJECT` to a
 * `.uproject` (or a directory containing one), or just run from inside a project and the nearest
 * `.uproject` above the working directory is used. `UE_ROOT` overrides engine discovery.
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

function editorExe(engineRoot: string): string | undefined {
	// 5.0+ names it UnrealEditor-Cmd; 4.27 and earlier name it UE4Editor-Cmd.
	const names = ['UnrealEditor-Cmd', 'UE4Editor-Cmd'];
	const candidates: string[] = [];
	for (const name of names) {
		candidates.push(
			path.join(engineRoot, 'Engine', 'Binaries', 'Win64', `${name}.exe`),
			path.join(engineRoot, 'Engine', 'Binaries', 'Mac', name),
			path.join(engineRoot, 'Engine', 'Binaries', 'Linux', name),
		);
	}
	return candidates.find((candidate) => existsSync(candidate));
}

/** Engine roots to probe: UE_ROOT first, then the usual install layouts, newest version first. */
export function findEngine(): string {
	const roots: string[] = [];
	if (process.env.UE_ROOT) roots.push(path.resolve(process.env.UE_ROOT));

	const installDirs = [
		'C:\\Program Files\\Epic Games',
		'D:\\Program Files\\Epic Games',
		'/Applications/Epic Games',
		path.join(process.env.HOME ?? '', 'Epic Games'),
	];
	for (const dir of installDirs) {
		if (!dir || !existsSync(dir)) continue;
		const versions = readdirSync(dir)
			.filter((name) => name.startsWith('UE_'))
			.sort()
			.reverse();
		for (const version of versions) roots.push(path.join(dir, version));
	}

	// Optional pin: TSX2UMG_ENGINE=4.27 keeps discovery from silently picking a newer install
	// (the sort is textual, so "UE_5.7" always wins otherwise).
	const pin = process.env.TSX2UMG_ENGINE?.trim();
	const wanted = pin ? roots.filter((root) => path.basename(root).endsWith(pin) || path.basename(root) === pin) : [];

	for (const root of [...wanted, ...roots]) {
		if (editorExe(root)) return root;
	}
	throw new Error(
		pin
			? `TSX2UMG: no engine matching TSX2UMG_ENGINE=${pin} found. Set UE_ROOT to the engine install directory.`
			: 'TSX2UMG: no Unreal Engine found. Set UE_ROOT to the engine install directory.',
	);
}

/**
 * The engine's short version tag (`4.27`, `5.7`), used to keep screenshots from different engines
 * apart on disk. Best-effort: the web channel does not need an engine at all, so a missing install
 * falls back to the pin or `unknown` instead of throwing.
 */
export function engineTag(): string {
	const pin = process.env.TSX2UMG_ENGINE?.trim();
	if (pin) return pin.replace(/^UE_/, '');
	try {
		return path.basename(findEngine()).replace(/^UE_/, '');
	} catch {
		return process.env.UE_ROOT ? path.basename(path.resolve(process.env.UE_ROOT)).replace(/^UE_/, '') : 'unknown';
	}
}

/** Screenshots for one engine, so 4.27 and 5.7 comparisons never overwrite each other. */
export function shotDir(engine = engineTag()): string {
	return path.join('build', 'shots', engine);
}

/** Nearest `.uproject`: TSX2UMG_PROJECT first, then walking up from the working directory. */export function findProject(explicit?: string): string {
	const candidate = explicit ?? process.env.TSX2UMG_PROJECT;
	if (candidate) {
		const resolved = path.resolve(candidate);
		if (existsSync(resolved) && resolved.endsWith('.uproject')) return resolved;
		const found = uprojectsIn(resolved);
		if (found.length === 1) return found[0];
		if (found.length > 1) throw new Error(`TSX2UMG: ${resolved} holds several .uproject files: ${found.join(', ')}`);
		throw new Error(`TSX2UMG: TSX2UMG_PROJECT points at ${resolved}, which is not a .uproject`);
	}

	let dir = process.cwd();
	for (let depth = 0; depth < 8; depth += 1) {
		const found = uprojectsIn(dir);
		if (found.length === 1) return found[0];
		if (found.length > 1) throw new Error(`TSX2UMG: ${dir} holds several .uproject files: ${found.join(', ')}`);
		const parent = path.dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	throw new Error('TSX2UMG: no .uproject found. Run inside a project or set TSX2UMG_PROJECT.');
}

function uprojectsIn(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter((name) => name.endsWith('.uproject'))
		.map((name) => path.join(dir, name));
}

export interface RunResult {
	code: number;
	stdout: string;
}

function run(exe: string, args: string[], logFile?: string): Promise<RunResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(exe, args, { cwd: REPO_ROOT, windowsHide: true });
		let stdout = '';
		child.stdout?.on('data', (chunk: Buffer) => {
			stdout += chunk.toString('utf8');
			if (process.env.TSX2UMG_VERBOSE) process.stdout.write(chunk);
		});
		child.stderr?.on('data', (chunk: Buffer) => {
			stdout += chunk.toString('utf8');
			if (process.env.TSX2UMG_VERBOSE) process.stderr.write(chunk);
		});
		child.on('error', reject);
		child.on('close', async (code) => {
			if (logFile) {
				const { writeFile } = await import('node:fs/promises');
				await writeFile(logFile, stdout, 'utf8').catch(() => undefined);
			}
			resolve({ code: code ?? 1, stdout });
		});
	});
}

export interface BakeOptions {
	irPath: string;
	outRoot?: string;
	assetsPath?: string;
	reportPath?: string;
	force?: boolean;
	logPath?: string;
	projectPath?: string;
}

export async function bake(options: BakeOptions): Promise<RunResult> {
	const engine = findEngine();
	const exe = editorExe(engine);
	if (!exe) throw new Error(`TSX2UMG: ${engine} has no UnrealEditor-Cmd binary`);
	const project = findProject(options.projectPath);

	const args = [project, '-run=TSX2UMG', '-unattended', '-nosplash', '-nopause', `-Ir=${path.resolve(options.irPath)}`];
	if (options.outRoot) args.push(`-Out=${options.outRoot}`);
	if (options.assetsPath) args.push(`-Assets=${path.resolve(options.assetsPath)}`);
	if (options.reportPath) args.push(`-Report=${path.resolve(options.reportPath)}`);
	if (options.force) args.push('-Force');
	args.push('-log');
	return run(exe, args, options.logPath);
}

export interface ShotOptions {
	assetPath: string;
	outPng: string;
	size?: string;
	verbosePath?: string;
	logPath?: string;
	projectPath?: string;
}

export async function shot(options: ShotOptions): Promise<RunResult> {
	const engine = findEngine();
	const exe = editorExe(engine);
	if (!exe) throw new Error(`TSX2UMG: ${engine} has no UnrealEditor-Cmd binary`);
	const project = findProject(options.projectPath);

	const args = [
		project,
		'-ExecCmds=Automation RunTests TSX2UMG.Shot;Quit',
		'-TestExit=Automation Test Queue Empty',
		'-unattended',
		'-nosplash',
		'-nopause',
		`-ShotAsset=${options.assetPath}`,
		`-ShotOut=${path.resolve(options.outPng)}`,
		`-ShotSize=${options.size ?? '1920x1080'}`,
		'-log',
	];
	if (options.verbosePath) args.push(`-ShotVerbose=${path.resolve(options.verbosePath)}`);
	return run(exe, args, options.logPath);
}

export interface BakeReport {
	schema?: string;
	ok?: boolean;
	page?: string;
	stats?: Record<string, number>;
	error?: { code?: string; message?: string; path?: string };
	warnings?: string[];
}

export async function readReport(reportPath: string): Promise<BakeReport | undefined> {
	const { readFile } = await import('node:fs/promises');
	if (!existsSync(reportPath)) return undefined;
	try {
		return JSON.parse(await readFile(reportPath, 'utf8')) as BakeReport;
	} catch {
		return undefined;
	}
}

