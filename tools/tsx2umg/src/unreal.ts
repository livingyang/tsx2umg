/**
 * Thin wrapper over the UE command line: bake a page, capture a screenshot, and read back the
 * bake report. Every command here is already proven on this machine (see docs §10.5); the CLI
 * only adds argument assembly and exit-code mapping.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const DEFAULT_PROJECT = path.join(REPO_ROOT, 'PuertsWebDemo', 'PuertsWebDemo.uproject');

export function findEngine(): string {
	const candidates = [
		process.env.UE_ROOT,
		'C:\\Program Files\\Epic Games\\UE_5.7',
		'C:\\Program Files\\Epic Games\\UE_5.8',
		'C:\\Program Files\\Epic Games\\UE_5.0',
	]
		.filter((value): value is string => typeof value === 'string' && value.length > 0)
		.map((root) => path.resolve(root));

	for (const root of candidates) {
		if (existsSync(path.join(root, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe'))) {
			return root;
		}
	}
	throw new Error('TSX2UMG: no Unreal Engine found. Set UE_ROOT to the engine install directory.');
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
	const exe = path.join(engine, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');
	const project = options.projectPath ?? DEFAULT_PROJECT;

	const args = [
		project,
		'-run=TSX2UMG',
		'-unattended',
		'-nosplash',
		'-nopause',
		`-Ir=${options.irPath}`,
	];
	if (options.outRoot) args.push(`-Out=${options.outRoot}`);
	if (options.assetsPath) args.push(`-Assets=${options.assetsPath}`);
	if (options.reportPath) args.push(`-Report=${options.reportPath}`);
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
	const exe = path.join(engine, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');
	const project = options.projectPath ?? DEFAULT_PROJECT;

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
