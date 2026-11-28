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

## 4. P1 — 产品面（两周量级）

| 项 | 为什么现在做 | 验收判据 |
|---|---|---|
| 子 WBP 实例 props（`FBPVariableDescription`） | 组件化只差这一步就能带默认值参数 | `component-host` 上给子 WBP 传一个颜色/文本，两通道出图一致 |
| 纹理压缩与包体 | 现在 uncompressed BGRA8 + `TC_EditorIcon`，一张 1920×1080 背景就 ~8 MB | 改 `TC_UserInterface2D` + 重压后 `uasset` 体积下降且像素级无差（`anchor-probe` 仍 0.00） |
| 字体子集化 + OFL 文本 | CJK 全量字体 10 MB+，许可文本还没随仓库 | 子集字体下 `main-menu` 文字页 `mean` 不升；`LICENSE`/`NOTICE` 齐 |
| 九宫格角钳制语义 | 控件小于 2×角像素时 CSS 与 Slate 各自钳，行为可能不一致 | 加一个 120×40（小于 2×16）的用例，写明两边结果并进基线 |
| 预览 tint 的跨浏览器保底 | Firefox/Safari 走 `border-image` 丢 tint | 给出可接受的降级说明，或用生成 mask PNG 的方案实测 |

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
