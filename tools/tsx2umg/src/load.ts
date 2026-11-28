/**
 * Loads one `.umg.tsx` page and type-checks the workspace.
 *
 * Bun evaluates TSX natively, so there is no transpile step, no temporary `.mjs`, and no
 * specifier rewriting: the page is imported as-is and the JSX runtime is resolved through
 * tsconfig `paths` (`tsx2umg/jsx-runtime` *and* `tsx2umg/jsx-dev-runtime` — Bun picks the dev
 * runtime while TypeScript picks the production one).
 *
 * Type checking stays on `tsc`'s API because Bun does not type-check. That is the whole point of
 * this pipeline: a tag or prop UMG cannot bake must be a compile error, not a bake failure.
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PageDefinition } from './page.ts';

const require = createRequire(import.meta.url);

export interface LoadResult {
	page: PageDefinition;
	dependencies: string[];
}

export async function loadPage(sourceFile: string): Promise<LoadResult> {
	const absolute = path.resolve(sourceFile);
	let mod: { default?: unknown; page?: unknown };
	try {
		mod = await import(`${pathToFileURL(absolute).href}?v=${Date.now()}`);
	} catch (error) {
		throw new Error(`TSX2UMG: cannot load ${absolute}\n${(error as Error).message}`);
	}

	const page = (mod.default ?? mod.page) as PageDefinition | undefined;
	if (!page || typeof page !== 'object' || !page.root) {
		throw new Error(`TSX2UMG: ${absolute} has no default export produced by definePage()`);
	}
	return { page, dependencies: [absolute] };
}

/** Full type check (not just transpile) so prop typos and unknown tags are caught. */
export function typeCheck(projectPath: string): string[] {
	const ts = require('typescript') as typeof import('typescript');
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
	return diagnostics.map((diagnostic) => {
		const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
		if (!diagnostic.file || diagnostic.start === undefined) {
			return `  error TS${diagnostic.code}: ${message}`;
		}
		const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
		return `  ${path.basename(diagnostic.file.fileName)}:${line + 1}:${character + 1} error TS${diagnostic.code}: ${message}`;
	});
}
