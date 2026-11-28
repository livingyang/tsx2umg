/**
 * ComponentHost — the acceptance page for sub-widget instances (`<wbp ref="..." />`).
 *
 * It places two component *kinds* in three ways that all have to survive a bake:
 *
 *  1. `StatCard` in a canvas slot (absolute rect, the common case).
 *  2. `StatPair` — a component that itself contains two `StatCard`s — in a canvas slot. This is
 *     the DAG case: StatCard must be baked before StatPair, and StatPair before this page.
 *  3. `StatCard` inside a VBox slot, i.e. a sub-widget laid out by a box rather than a canvas,
 *     which is where an instance with a wrong desired size shows up first.
 *
 * Everything is a sibling of a plain <text> baseline so a size mismatch is obvious: the component
 * is supposed to fill exactly its slot rect.
 */

import { definePage } from '../src/page.ts';

const TEXT = '#F2F2F5FF';
const DIM = '#A7A7B4FF';

function cardSlot(left: number, top: number, width: number, height: number) {
	return {
		anchors: [0, 0, 0, 0] as [number, number, number, number],
		offsets: [left, top, left + width, top + height] as [number, number, number, number],
	};
}

export default definePage({
	name: 'ComponentHost',
	design: { width: 1920, height: 1080 },
	root: (
		<canvas name="Root">
			<border name="Bg" color="#15151CFF" slot={{ anchors: [0, 0, 1, 1], offsets: [0, 0, 0, 0] }} />

			<text name="Title" text="Component host — 子 WBP 实例" size={48} color={TEXT} slot={cardSlot(80, 60, 1200, 60)} />

			{/* 1 — one component, canvas slot */}
			<text name="CapOne" text="1 / StatCard @ canvas slot (560×260)" size={20} color={DIM} slot={cardSlot(80, 140, 620, 30)} />
			<wbp name="Host_StatCard" ref="StatCard" slot={cardSlot(80, 176, 560, 260)} />

			{/* 2 — component whose content is components (DAG + recursive preview) */}
			<text name="CapPair" text="2 / StatPair = 2 × StatCard @ canvas slot (1140×260)" size={20} color={DIM} slot={cardSlot(80, 470, 1200, 30)} />
			<wbp name="Host_StatPair" ref="StatPair" slot={cardSlot(80, 506, 1140, 260)} />

			{/* 3 — component inside a box slot, sized by a SizeBox so the box cannot collapse it */}
			<text name="CapBox" text="3 / StatCard @ VBox slot, wrapped in SizeBox 520×240" size={20} color={DIM} slot={cardSlot(1260, 470, 620, 30)} />
			<vbox name="HostBox" slot={cardSlot(1260, 506, 560, 260)}>
				<sizebox name="Size_HostCard" height={240} width={520} slot={{ align: 'start' }}>
					<wbp name="Host_BoxedCard" ref="StatCard" />
				</sizebox>
			</vbox>

			{/* 4 — two shallow instances side by side: the left one is the component as authored, the
			    right one carries per-instance `props`, which the CLI bakes as a variant
			    (WBP_StatCard__<hash>) so the preview and the UMG shot must differ on those two
			    widgets only. */}
			<text name="CapTwo" text="4 / StatCard × 3 @ canvas slots — the two on the right carry props" size={20} color={DIM} slot={cardSlot(80, 800, 1200, 30)} />
			<wbp name="Host_A" ref="StatCard" slot={cardSlot(80, 836, 480, 220)} />
			<wbp
				name="Host_B"
				ref="StatCard"
				props={{ CardValue: { text: '12.4k' }, CardLabel: { text: 'VARIANT / 变体', color: '#6FB3FFFF' } }}
				slot={cardSlot(600, 836, 480, 220)}
			/>
			<wbp
				name="Host_C"
				ref="StatCard"
				props={{ CardValue: { text: '12.4k' }, CardLabel: { text: 'VARIANT / 变体', color: '#6FB3FFFF' } }}
				slot={cardSlot(1260, 836, 480, 220)}
			/>
		</canvas>
	),
});
