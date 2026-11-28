# 后续工作计划

2026-11-28 归档。基线、优先级、验收判据。命令与引擎事实见 [HANDOFF](HANDOFF.md)，契约见 [设计文档](web-to-umg-design.md)。

## 1. 起点（可复现的现状）

八页 × 两引擎全验收通过（t=8，全分辨率，`accept-baseline.json`）：

| 页面 | mean/255 | >8 像素占比 | 说明 |
|---|---|---|---|
| anchor-probe | 0.00 | 0.00% | 渲染目标 / DPI / 根内缩精确，1 设计像素 = 1 图像像素 |
| nine-slice | 0.34 | 0.70% | 九宫格四尺寸四色 + 整图拉伸对照，残差只剩抗锯齿 |
| main-menu | 1.48 | 1.31% | 文字页 |
| text-probe | 3.12 | 1.96% | 纯文字，Slate 字形比浏览器小 2–5% |
| component-host | 6.66 | 5.19% | 子 WBP 四种放置 |
| controls-gallery | 6.09 | 6.61% | 唯一还"看得出差"的页面：spinbox 内层文本框 + 文字（flat 皮肤已换，残留是引擎内层样式） |
| stat-card | 9.90 | 8.56% | 组件页，文字占比大 |
| stat-pair | 9.73 | 8.41% | 同上 |

旁证：`bun test` 44 通过、`tsc` 干净、`accept --ci` 站点 1587 KB（预算 8 MB）。4.27 与 5.7 同页互比 `mean 0.000–0.128`，所以引擎维度不需要第三套基线。

## 2. 排期原则

1. **先让数字可信，再加新东西**。任何一项合入都要能在 `accept` 上读出前后差，否则不做。
2. **先补已有页面的"看得出的差"，再扩控件面**。画廊里那三个引擎皮肤控件是肉眼唯一的欠账，收益直接、风险低。
3. **需要运行时能力的控件（list/tile/tree）放最后**：纯离线烘焙给不出 entry widget 与 item 数据源，做也只能做空壳。
4. **跨代适配（G2 5.0–5.6）在功能面冻结后做**，否则每加一个控件就要乘三代验证成本。

## 3. P0 — 收口（1–2 天量级）

状态：**P0.2 / P0.3 / P0.4 已完成（2026-11-28，见 §3.1 结果）；P0.1 仍待人工 push。**

### P0.1 推送本地提交（阻塞项，需人工）
`origin/main` 落后本地 9 个提交（最新 `44c3636`）。push 卡在凭据交互，只能由有凭据的机器执行；推完顺带打 tag。未推送期间，任何"线上站点已更新"的说法都只对本地 `docs/` 成立。

### P0.2 `CheckBox` / `Slider` / `SpinBox` 换 flat brush 自绘 ✅
本轮唯一还剩的观感差。做法照搬 button / progress 已走通的路径：整份 `FCheckBoxStyle` / `FSliderStyle` / `USpinBox` 的 style 用纯色 flat brush 覆盖，mark（勾、手柄）按设计像素画。实际落地与判据有出入，见 §3.1。

### P0.3 静默忽略变成显式错误 ✅
`<border>` 上的 `drawAs` / `margin` 原本被烘焙器直接无视（`ApplyBrush` 只对 `Image` 分支设 DrawAs/Margin）。现在 `check` 直接报 `E_IR_SCHEMA`：`drawAs` / `margin` 只允许出现在 `<image>` 上，要九宫格就用 `<image drawAs="box">`。C++ 侧零改动，`check.test.ts` 加了一条反向用例。

### P0.4 站点把本轮结论摆到页面上 ✅
`nine-slice` / `anchor-probe` / `text-probe` / `controls-gallery` 的"已知差异"已补齐（含"mask 路径仅 Chromium/WebKit"与 flat 皮肤的取舍）。

### 3.1 P0.2 的实际结果（判据修正）
- 原判据"`over` 降到 5% 以下"没有达到：**6.98% → 6.61%**（mean 6.74 → 6.09，5.7 6.07 / 6.59）。原因是该页 12 张卡片以文字为主，文字抗锯齿是地板（`text-probe` 单页就 1.96%），控件区只占很小面积。
- 更贴近事实的口径是指标区：`CheckBox/SpinBox` 那张卡片 `7.90·7.31% → 6.45·6.21%`。
- 规格（两端一致，`TSX2UMGBuilder::ApplyFlatSkin` ↔ `preview.ts`）：checkbox 22×22 实心、只用颜色区分勾选（`#3A3A44` / `#6FB3FF`）；slider 6px 轨道 + 18×18 方手柄、**无填充段**；spinbox 只换背景 `#2A2A33`，箭头与内层可编辑文本框保留引擎样式（残留主要来自这里）。
- 踩坑记录：`FLinearColor` 是线性色，直接写 `0.227,0.227,0.267` 会把 `#3A3A44` 画成中灰；必须走 `ParseColor`（`FLinearColor(FColor)` 做 sRGB→线性）。
- 进一步降这块的残差要么引图标素材（勾形/圆手柄），要么改 spinbox 的内层文本框样式 —— 都超出"零素材、纯 C++"的现行约束，留作 P1。

## 4. P1 — 产品面（本轮五项全部落地或收口）

| 项 | 结论 | 判据结果 |
|---|---|---|
| P1.1 子 WBP 实例 props | **变体烘焙**（`<ref>__<hash>` 独立 WBP），不走 `FBPVariableDescription` | ✅ `component-host` 第 4 组三张卡两通道一致 |
| P1.2 纹理压缩与包体 | `Compat::ApplyUITextureSettings`，`TC_EditorIcon` + `TEXTUREGROUP_UI` | ✅ 像素零变化；措施见 §4.2（体积大头其实不是纹理） |
| P1.3 字体子集化 + OFL | 不内置 subsetter，改为**体积告警 + 第三方声明** | ⚠️ 部分（`THIRD-PARTY-NOTICES.md`，见 §4.3） |
| P1.4 九宫格角钳制 | 两端语义本就一致，补了两个"小于 2×角"的用例进基线 | ✅ 24×24 与 96×18 两端形状一致，`0.34→0.37`（4.27） |
| P1.5 预览 tint 跨浏览器 | 本机无 Firefox/Safari，无法实测；降级口径写进站点与本文件 | ⚠️ 文档化（见 §4.5） |

### 4.1 P1.1 实例 props = 变体烘焙

`<wbp ref="Card" props={{ CardValue: { text: '12.4k' } }} />` → `expandVariants()` 复制组件 IR、按名覆盖 `text.default` / `style.color`，注册成 `Card__<hash6>`（props JSON 的 FNV-1a），再走同一套 DAG → 烘出 `/Game/Generated/UI/Components/WBP_Card__<hash6>`。**C++ 侧零改动**，预览按变体名自动内联；同 props 的实例共享一个变体。为什么不走 `FBPVariableDescription`：本产线只写 widget tree、不产图表（`vars=0`），实例上的变量没人执行。细节见 `docs/web-to-umg-design.md` §4.6.1。

### 4.2 P1.2 纹理导入设置，以及"包体真正的大头"

原 importer 写死 `TC_EditorIcon` 但没设 LODGroup / 过滤 / 寻址。现在统一走 `Compat::ApplyUITextureSettings()`：`SRGB`、`NeverStream`、`TMGS_NoMipmaps`、`TF_Bilinear`、`TA_Clamp×2`、`LODGroup=TEXTUREGROUP_UI`、`CompressionSettings=TC_EditorIcon`。

**实测：`accept` 全部页面数字与改前逐位相同**——因为 commandlet 只存 source mips，压缩格式要到 cook/derive 才落地，命令行的截图路径根本不经过压缩。所以"改压缩设置 ⇒ 包体下降 & 像素零差"这个判据在这里拆开了：像素零差为真，包体下降为**未验证**。另量出包体事实：`Host/Content/Generated` 里 `T_Bg.uasset` 4,046 B、`T_Card.uasset` 3,743 B（package bulk 压缩已生效，纹理不是大头），真正的大头是 `F_Title_Face.uasset` **1,047,320 B**（字体 inline、不压缩）。

### 4.3 P1.3 字体：不做子集化，但把成本显性化

判据原本要求"子集字体下 `main-menu` 不升 + 许可文本齐"。本产线禁 Python / 禁第三方二进制（`mem://preference/p1_AQKSQnCcThY`），`pyftsubset` / `fonttools` 进不来，插件内自研 TrueType 子集化（重排 `glyf/loca/cmap`、重算校验和）超出本轮范围。收口方式：`ImportFont` 在 `FontBytes > 512 KB` 时打 `UE_LOG(Warning, "... inline; subset it offline if the glyph set is known (no subsetter is bundled)")`，让 CI/日志里看得见这 1 MB；许可侧补 `THIRD-PARTY-NOTICES.md`（仓库不带任何 `.ttf`，fixture 用宿主机的 Arial 且不入库；用 OFL 字体时 §3 改名与 `OFL.txt` 随发要求写清）。**仍然缺**：真正的 CJK 子集流程。

### 4.4 P1.4 角钳制的实测结论

`examples/nine-slice.umg.tsx` 加两个用例：`CardTiny` 24×24（小于 2×16 角）与 `CardSquat` 96×18（宽够、高不够），都复用 `CARD`（`T_Card` + `drawAs:"box"` + `margin [0.25×4]`）。结果：**两端行为一致**——24×24 都收成一个圆角团块、96×18 都成 pill，因为 CSS `mask-box-image` 与 Slate 的九片都按 `min(w,h)` 钳制角尺寸。残差只在下沿 1–2px 抗锯齿：该页 4.27 `0.34/0.70% → 0.37/0.77%`，其余页逐位不变。两个用例已留在基线里。

### 4.5 P1.5 浏览器降级：只能文档化

`preview.ts` 的九宫格上色依赖 `-webkit-mask-box-image`（Chromium/WebKit）；其它引擎降级到 `border-image`，几何对、tint 丢。本机只有 Chromium 内核（Edge），**没有 Firefox、也没有 Safari**：`Get-Command firefox`、`C:\Program Files\Mozilla Firefox\`、`C:\Program Files (x86)\Mozilla Firefox\`、`chrome.exe` 全部不存在。所以"实测降级"这一半判据做不到，只在站点"已知差异"与本文件里写清口径。替代方案（生成 mask PNG，`mask-image` 通用）需要每张九宫格贴图在预览期多产一张图，属于新增产物，未采纳。**要真收口，得在一台装了 Firefox 的机器上补一次截图。**

## 5. P2 — 需要新架构（不排期）

- `list` / `tile` / `tree`：需要 entry widget + 运行时 item 数据源，离线烘焙给不出条目；`combo` / `retainer` / `blur` 同理要运行时或后处理。
- G2（5.0–5.6）与 5.9 适配：Compat 里仍 `#error`；每加一个控件都乘三代验证成本，所以排在功能面之后。
- 消费侧接入：`puerts-web` 改 submodule 消费本插件。
- 软著材料（源码清单 + 50 行/页 PDF 脚本）：用户已明确让位给功能开发。

## 6. 不做的事（避免反复讨论）

- 插件内实现 `radius` 圆角属性或烘焙期生成圆角贴图 → 已定：圆角/描边一律九宫格贴图，纯色用 `<border>`，由作者在 TSX 里自选。
- 落 `metrics.json` 之类的数字报告文件 → 数字只在 `accept-baseline.json`（断言输入）与站点运行时计算里存在。
- 用 `Brush.ImageSize` 兜底九宫格 → 实测无收益且恶化画廊（`6.74 → 8.47`），已回滚，勿重试。
- `UEditorAssetLibrary::SaveLoadedAsset` 以外的手工 `SavePackage` 路径、手工填 `FTexturePlatformData` → 见 HANDOFF §7。

## 7. 建议的下一步（单点）

如果只做一件事：**P0.2**。它是当前唯一肉眼可见的差异来源，收益可量化（`controls-gallery` 一个数字），改动面被 `Compat` 层限制住，且不引入新契约。P0.1 建议同步做掉，否则所有结果只停留在本地。
