/**
 * The acceptance gate is the only thing standing between a layout regression and a green CI, so its
 * comparison rules are tested directly rather than through a screenshot run.
 */
import { describe, expect, test } from 'bun:test';
import { evaluateBaseline, type Baseline } from '../src/accept.ts';
import type { SiteResult } from '../src/site.ts';

function site(metrics: Array<{ engine: string; slug: string; mean: number; over: number } | { engine: string; slug: string; mean: null }>): SiteResult {
	return {
		pages: metrics.map((entry) => ({
			engine: entry.engine,
			slug: entry.slug,
			title: entry.slug,
			design: [1920, 1080],
			web: `${entry.slug}/web.png`,
			umg: `${entry.slug}/umg.png`,
			metric: entry.mean === null ? undefined : { mean: entry.mean, over: entry.over },
		})),
		docs: [],
		engines: [],
	} as unknown as SiteResult;
}

const universe: Baseline = {
	pages: { '4.27/main-menu': { mean: 1.48, over: 1.31 } },
	tolerance: { mean: 0.6, over: 1.2 },
};

describe('acceptance gate', () => {
	test('a run inside the tolerance passes', () => {
		const result = evaluateBaseline(site([{ engine: '4.27', slug: 'main-menu', mean: 1.6, over: 1.9 }]), universe);
		expect(result.ok).toBe(true);
		expect(result.rows[0]!.status).toBe('ok');
	});

	test('a mean drift past the tolerance fails and says by how much', () => {
		const result = evaluateBaseline(site([{ engine: '4.27', slug: 'main-menu', mean: 2.4, over: 1.9 }]), universe);
		expect(result.ok).toBe(false);
		expect(result.rows[0]!.reasons[0]).toContain('mean 2.4 > 1.48 + 0.6');
	});

	test('an over-threshold drift fails even when the mean holds', () => {
		const result = evaluateBaseline(site([{ engine: '4.27', slug: 'main-menu', mean: 1.5, over: 3.0 }]), universe);
		expect(result.ok).toBe(false);
		expect(result.rows[0]!.reasons).toHaveLength(1);
		expect(result.rows[0]!.reasons[0]).toContain('over8');
	});

	test('a page with no baseline is reported as new but does not fail the run', () => {
		const result = evaluateBaseline(site([{ engine: '5.7', slug: 'main-menu', mean: 3, over: 2 }]), universe);
		expect(result.ok).toBe(true);
		expect(result.rows[0]!.status).toBe('new');
	});

	test('a page without decodable screenshots always fails', () => {
		const result = evaluateBaseline(site([{ engine: '4.27', slug: 'main-menu', mean: null }]), universe);
		expect(result.ok).toBe(false);
		expect(result.rows[0]!.reasons[0]).toContain('no metric');
	});
});
