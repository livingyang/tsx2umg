/**
 * ControlsGallery — one page that instantiates every whitelisted UMG widget.
 *
 * Purpose: the acceptance fixture for the control set. If a widget class is in
 * `TAG_TO_TYPE` it must appear here, and `verify` must produce both the web preview and the
 * baked UMG screenshot from this single source. Nothing here is interactive: the point is that
 * every control bakes, lays out and renders in Slate exactly where the preview says it does.
 *
 * Cards are placed with canvas slots on purpose. An absolute rect removes the auto-height
 * ambiguity that otherwise dominates the web-vs-Slate comparison, so a difference in the two
 * screenshots means a real control bug, not "two layout engines disagreeing about a stretch".
 */

import { definePage } from '../src/page.ts';

const TEXT = '#F2F2F5FF';
const DIM = '#A7A7B4FF';
const CARD = '#26262EFF';
const ACCENT = '#2D6CDFFF';

/** [left, top, width, height] of the nine cards, 3 x 3 on a 1920 x 1080 design. */
const CARD_XY: Array<[number, number]> = [
	[80, 170],
	[670, 170],
	[1260, 170],
	[80, 470],
	[670, 470],
	[1260, 470],
	[80, 770],
	[670, 770],
	[1260, 770],
];

function cardSlot(index: number) {
	const [left, top] = CARD_XY[index];
	return { anchors: [0, 0, 0, 0] as [number, number, number, number], offsets: [left, top, left + 560, top + 280] as [number, number, number, number] };
}

function caption(name: string, label: string) {
	return <text name={name} text={label} size={22} color={DIM} slot={{ padding: [0, 0, 0, 8], vAlign: 'start' }} />;
}

export default definePage({
	name: 'ControlsGallery',
	design: { width: 1920, height: 1080 },
	root: (
		<canvas name="Root">
			<border name="Bg" color="#15151CFF" slot={{ anchors: [0, 0, 1, 1], offsets: [0, 0, 0, 0] }} />

			<hbox name="HBox_Title" slot={{ anchors: [0, 0, 0, 0], offsets: [80, 60, 1100, 140] }}>
				{/* F_Title is a Latin-only fixture face on purpose: it proves the font asset path,
				    while the CJK line below proves the engine fallback face still has CJK. */}
				<text name="Txt_Title" text="TSX2UMG" textKey="gallery.title" size={56} font="F_Title" color={TEXT} slot={{ padding: [0, 0, 24, 0] }} />
				<text name="Txt_TitleCjk" text="控件画廊" size={52} color={TEXT} />
			</hbox>

			{/* 1 — TextBlock / Button / HBox */}
			<border name="Card_Text" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(0)}>
				<vbox name="VBox_Text">
					{caption('Cap_Text', 'TextBlock / Button / HBox')}
					<text name="Txt_Hello" text="Hello UMG 你好" textKey="gallery.hello" size={30} color={TEXT} />
					<hbox name="HBox_Btns" slot={{ padding: [0, 12, 0, 0] }}>
						<button name="Btn_Primary" variable color={ACCENT} slot={{ padding: [0, 0, 12, 0] }}>
							<text name="Txt_Btn1" text="主要按钮" size={24} color={TEXT} justify="center" />
						</button>
						<button name="Btn_Ghost" variable color="#3A3A44FF" slot={{ padding: [0, 0, 12, 0] }}>
							<text name="Txt_Btn2" text="次要按钮" size={24} color={TEXT} justify="center" />
						</button>
					</hbox>
				</vbox>
			</border>

			{/* 2 — Border + Image + Spacer */}
			<border name="Card_Border" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(1)}>
				<vbox name="VBox_Border">
					{caption('Cap_Border', 'Border + Image + Spacer')}
					<border
						name="Border_Image"
						src="T_Bg"
						drawAs="box"
						margin={[24, 24, 24, 24]}
						padding={8}
						halign="center"
						valign="center"
						slot={{ padding: [0, 0, 0, 10] }}
					>
						<text name="Txt_InBorder" text="九宫格描边" size={22} color={TEXT} justify="center" />
					</border>
					<spacer name="Spacer_Gap" slot={{ padding: [0, 0, 0, 10] }} />
					<image name="Img_Swatch" src="T_Bg" slot={{ padding: [0, 0, 0, 8] }} />
				</vbox>
			</border>

			{/* 3 — ProgressBar / Slider */}
			<border name="Card_Progress" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(2)}>
				<vbox name="VBox_Progress">
					{caption('Cap_Progress', 'ProgressBar / Slider')}
					<progress name="Prg_25" percent={0.25} fillColor="#6FB3FFFF" slot={{ padding: [0, 0, 0, 12] }} />
					<progress name="Prg_60" percent={0.6} fillColor="#8FD3A0FF" slot={{ padding: [0, 0, 0, 12] }} />
					<progress name="Prg_100" percent={1} fillColor="#E0A050FF" slot={{ padding: [0, 0, 0, 16] }} />
					<slider name="Sld_Main" variable value={0.35} min={0} max={1} slot={{ padding: [0, 0, 0, 10] }} />
				</vbox>
			</border>

			{/* 4 — CheckBox / SpinBox / Slider */}
			<border name="Card_Input" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(3)}>
				<vbox name="VBox_Input">
					{caption('Cap_Input', 'CheckBox / SpinBox')}
					<checkbox name="Chk_On" variable checked slot={{ padding: [0, 0, 0, 10] }}>
						<text name="Txt_ChkOn" text="已勾选" size={24} color={TEXT} />
					</checkbox>
					<checkbox name="Chk_Off" variable slot={{ padding: [0, 0, 0, 14] }}>
						<text name="Txt_ChkOff" text="未勾选" size={24} color={TEXT} />
					</checkbox>
					<spinbox name="Spn_Qty" variable value={12} min={0} max={99} fractionalDigits={0} slot={{ padding: [0, 0, 0, 12] }} />
					<slider name="Sld_Qty" variable value={0.8} min={0} max={1} slot={{ padding: [0, 0, 0, 8] }} />
				</vbox>
			</border>

			{/* 5 — WrapBox */}
			<border name="Card_Wrap" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(4)}>
				<vbox name="VBox_Wrap">
					{caption('Cap_Wrap', 'WrapBox 自动换行')}
					<wrap name="Wrap_Tags" innerPadding={[8, 8]}>
						{['Canvas', 'Grid', 'Wrap', 'Scroll', 'Switcher', 'ScaleBox', 'Border', 'Spacer', 'Overlay'].map(
							(label, index) => (
								<border
									name={`Chip_${index}`}
									color="#33333FFF"
									padding={[10, 6, 10, 6]}
									halign="center"
									valign="center"
									slot={{ padding: [0, 0, 8, 8] }}
								>
									<text name={`Txt_Chip_${index}`} text={label} size={20} color={TEXT} />
								</border>
							),
						)}
					</wrap>
				</vbox>
			</border>

			{/* 6 — ScrollBox */}
			<border name="Card_Scroll" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(5)}>
				<vbox name="VBox_Scroll">
					{caption('Cap_Scroll', 'ScrollBox 滚动列表')}
					{/* A ScrollBox only clips once something gives it a height. In a VBox that is not
					    free — Slate passes the leftover height down and CSS does not — so the height
					    is stated explicitly. 6 rows ≈ 228px into 190px is a deliberate overflow. */}
					<sizebox name="Size_Scroll" height={150}>
						<scroll name="Scroll_List">
							<vbox name="VBox_Rows">
								{Array.from({ length: 6 }, (_, index) => (
									<text
										name={`Txt_Row_${index}`}
										text={`列表项 Row ${index + 1}`}
										size={22}
										color={TEXT}
										slot={{ padding: [0, 6, 0, 6], vAlign: 'start' }}
									/>
								))}
							</vbox>
						</scroll>
					</sizebox>
				</vbox>
			</border>

			{/* 7 — GridPanel + UniformGridPanel

			    Both panels size their tracks from the cells' desired size; neither can pin a cell
			    (GridSlot has no size rule in 4.27, and UniformGridSlot's only size input is the
			    panel-wide min). So the cell size is stated where UMG does honour it: a SizeBox
			    around each cell. The panel props stay as the demo of the panel API itself. */}
			<border name="Card_Grid" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(6)}>
				<vbox name="VBox_Grid">
					{caption('Cap_Grid', 'GridPanel 2×2 / UniformGridPanel 4×2')}
					<grid name="Grid_Quad" slot={{ padding: [0, 0, 0, 12] }}>
						<sizebox name="Size_Q00" width={200} height={60} slot={{ row: 0, column: 0, padding: [0, 0, 6, 6] }}>
							<border name="Quad_00" color="#2D6CDFFF" padding={6} halign="center" valign="center">
								<text name="Txt_Q00" text="0,0" size={20} color={TEXT} justify="center" />
							</border>
						</sizebox>
						<sizebox name="Size_Q01" width={200} height={60} slot={{ row: 0, column: 1, padding: [0, 0, 0, 6] }}>
							<border name="Quad_01" color="#3FA86AFF" padding={6} halign="center" valign="center">
								<text name="Txt_Q01" text="0,1" size={20} color={TEXT} justify="center" />
							</border>
						</sizebox>
						<sizebox name="Size_Q10" width={200} height={60} slot={{ row: 1, column: 0, padding: [0, 6, 6, 0] }}>
							<border name="Quad_10" color="#D98B38FF" padding={6} halign="center" valign="center">
								<text name="Txt_Q10" text="1,0" size={20} color={TEXT} justify="center" />
							</border>
						</sizebox>
						<sizebox name="Size_Q11" width={200} height={60} slot={{ row: 1, column: 1, padding: [0, 6, 0, 0] }}>
							<border name="Quad_11" color="#C4485CFF" padding={6} halign="center" valign="center">
								<text name="Txt_Q11" text="1,1" size={20} color={TEXT} justify="center" />
							</border>
						</sizebox>
					</grid>
					<uniformgrid name="UGrid_Swatches" slotPadding={4} minSlotWidth={88} minSlotHeight={30}>
						{['#2D6CDFFF', '#3FA86AFF', '#D98B38FF', '#C4485CFF', '#6A5ACDFF', '#2AA6B5FF', '#8A8A99FF', '#E6E6F2FF'].map(
							(color, index) => (
								<sizebox
									name={`Size_Swatch_${index}`}
									width={88}
									height={30}
									slot={{ row: Math.floor(index / 4), column: index % 4 }}
								>
									<border name={`Swatch_${index}`} color={color} padding={[4, 4, 4, 4]} halign="center" valign="center">
										<text name={`Txt_Swatch_${index}`} text={`#${index}`} size={16} color="#101014FF" justify="center" />
									</border>
								</sizebox>
							),
						)}
					</uniformgrid>
				</vbox>
			</border>

			{/* 8 — WidgetSwitcher */}
			<border name="Card_Switcher" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(7)}>
				<vbox name="VBox_Switcher">
					{caption('Cap_Switcher', 'WidgetSwitcher index=0')}
					<switcher name="Swt_Pages" index={0}>
						<border name="Swt_Page0" color={ACCENT} padding={14} halign="center" valign="center">
							<text name="Txt_Page0" text="第一页 / Page 0" size={26} color={TEXT} justify="center" />
						</border>
						<border name="Swt_Page1" color="#3FA86AFF" padding={14} halign="center" valign="center">
							<text name="Txt_Page1" text="第二页 / Page 1" size={26} color={TEXT} justify="center" />
						</border>
					</switcher>
				</vbox>
			</border>

			{/* 9 — ScaleBox / Overlay / SizeBox / RichText */}
			<border name="Card_Scale" color={CARD} padding={16} halign="left" valign="top" slot={cardSlot(8)}>
				<vbox name="VBox_Scale">
					{caption('Cap_Scale', 'ScaleBox / SizeBox / Overlay / RichText')}
					<scalebox name="Scale_User" stretch="userSpecified" userScale={0.6} slot={{ padding: [0, 0, 0, 12] }}>
						<overlay name="Ov_Stack">
							<border name="Ov_Back" color="#33333FFF" padding={12} halign="center" valign="center">
								<text name="Txt_OvBack" text="底层 Backdrop" size={24} color={DIM} justify="center" />
							</border>
							<text name="Txt_OvFront" text="上层 Front" size={24} color={TEXT} justify="center" />
						</overlay>
					</scalebox>
					<sizebox name="Size_Fixed" slot={{ padding: [0, 0, 0, 12] }}>
						<border name="Border_InSize" color="#20202AFF" padding={10} halign="center" valign="center">
							<text name="Txt_InSize" text="SizeBox 内" size={22} color={TEXT} justify="center" />
						</border>
					</sizebox>
					<richtext name="Rich_Note" text="RichTextBlock sample" size={22} font="F_Title" color={DIM} />
				</vbox>
			</border>
		</canvas>
	),
});
