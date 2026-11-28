/**
 * MainMenu — the reference page for the authoring side.
 *
 * Same content as build/umg/smoke2.json (the hand-written IR used for M0/M1 verification), but
 * now type-checked: the tags come from the whitelist, and `font` / `src` must name assets
 * declared in the assets manifest.
 *
 * The page is one Widget Blueprint. Everything here is static: no events, no bindings, no
 * per-frame logic. Gameplay reaches these widgets by name through `variable`.
 */

import { definePage } from '../src/page.ts';

export default definePage({
	name: 'MainMenu',
	design: { width: 1920, height: 1080 },
	root: (
		<canvas name="Root">
			<image name="Bg" src="T_Bg" slot={{ anchors: [0, 0, 1, 1], offsets: [0, 0, 0, 0] }} />

			<vbox
				name="MenuBox"
				slot={{ anchors: [0.5, 0.5, 0.5, 0.5], offsets: [-260, -220, 260, 220] }}
			>
				<text
					name="Txt_Title"
					variable
					text="Puerts Web"
					textKey="mainmenu.title"
					size={72}
					font="F_Title"
					justify="center"
					color="#FFFFFFFF"
					slot={{ padding: [0, 0, 0, 40], vAlign: 'start' }}
				/>
				<button
					name="Btn_Start"
					variable
					color="#2D6CDFFF"
					slot={{ padding: [0, 0, 0, 16], vAlign: 'start' }}
				>
					<text name="Txt_Start" text="开始游戏" textKey="mainmenu.start" size={32} justify="center" color="#FFFFFFFF" />
				</button>
				<button
					name="Btn_Quit"
					variable
					color="#3A3A3AFF"
					slot={{ padding: [0, 0, 0, 16], vAlign: 'start' }}
				>
					<text name="Txt_Quit" text="退出游戏" textKey="mainmenu.quit" size={32} justify="center" color="#FFFFFFFF" />
				</button>
			</vbox>
		</canvas>
	),
});
