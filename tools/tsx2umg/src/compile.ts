/**
 * Compiles one `.umg.tsx` page with the TypeScript compiler API and imports the result.
 *
 * Why compile at all: Node cannot evaluate TSX directly. We use `transpileModule` with the
 * automatic JSX runtime, then rewrite the single runtime import specifier to the absolute
 * `jsx-runtime.ts` path so the emitted module has no package resolution to worry about. The
 * emitted module is written next to the source (so relative imports such as `../src/page.ts`
 * keep working) and removed immediately after import.
 */

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PageDefinition } from './page.ts';

const require = createRequire(import.meta.url);
// Local devDependency; resolved from the workspace so the CLI behaves the same everywhere.
const ts = require('typescript') as typeof import('typescript');

const RUNTIME_SPECIFIER = 'tsx2umg/jsx-runtime';

export interface CompileResult {
	page: PageDefinition;
	dependencies: string[];
}

export async function loadPage(sourceFile: string): Promise<CompileResult> {
	const absolute = path.resolve(sourceFile);
	const source = await readFile(absolute, 'utf8');

	const output = ts.transpileModule(source, {
		fileName: absolute,
		compilerOptions: {
			target: ts.ScriptTarget.ES2022,
			module: ts.ModuleKind.ESNext,
			jsx: ts.JsxEmit.ReactJSX,
			jsxImportSource: 'tsx2umg',
			inlineSourceMap: true,
			isolatedModules: true,
		},
		reportDiagnostics: true,
	});

	const syntactic = (output.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
	if (syntactic.length) {
		throw new Error(`TSX2UMG: ${absolute} has syntax errors:\n${syntactic.map(formatDiagnostic).join('\n')}`);
	}

	const runtimeUrl = pathToFileURL(path.join(import.meta.dirname, 'jsx-runtime.ts')).href;
	const js = output.outputText.replace(new RegExp(`"${RUNTIME_SPECIFIER}"`, 'g'), `"${runtimeUrl}"`);

	const tempFile = path.join(path.dirname(absolute), `.${path.basename(absolute)}.tsx2umg.mjs`);
	await writeFile(tempFile, js, 'utf8');
	try {
		const mod = await import(`${pathToFileURL(tempFile).href}?v=${Date.now()}`);
		const page = (mod.default ?? mod.page) as PageDefinition | undefined;
		if (!page || typeof page !== 'object' || !page.root) {
			throw new Error(`TSX2UMG: ${absolute} has no default export produced by definePage()`);
		}
		return { page, dependencies: [absolute] };
	} finally {
		await unlink(tempFile).catch(() => undefined);
	}
}

function formatDiagnostic(diagnostic: import('typescript').Diagnostic): string {
	const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
	if (!diagnostic.file || diagnostic.start === undefined) {
		return `  error TS${diagnostic.code}: ${message}`;
	}
	const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
	return `  ${path.basename(diagnostic.file.fileName)}:${line + 1}:${character + 1} error TS${diagnostic.code}: ${message}`;
}

/**
 * Full type check (not just transpile) so prop typos and unknown tags are caught with proper
 * diagnostics. Slow-ish (a few hundred ms), so `check` runs it and `ir`/`bake` do not.
 */
export function typeCheck(projectPath: string): string[] {
	const configPath = path.join(projectPath, 'tsconfig.json');
	const parsed = ts.getParsedCommandLineOfConfigFile(configPath, undefined, {
		...ts.sys,
		onUnRecoverableConfigFileDiagnostic: () => undefined,
	} as import('typescript').ParseConfigFileHost);
	if (!parsed) {
		return [`cannot read ${configPath}`];
	}
	const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
	const diagnostics = ts.getPreEmitDiagnostics(program).filter((d) => d.category === ts.DiagnosticCategory.Error);
	return diagnostics.map(formatDiagnostic);
}
