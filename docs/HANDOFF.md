# 交接文档 — TSX2UMG（2026-11-28 归档）

本文件是当前状态快照：做了什么、验证到什么程度、哪里还有坑、下一步按什么顺序推。设计层面的完整契约在 `docs/web-to-umg-design.md`（尤其 §10.4.1 记录了最近的实测结论），本文件只写"接手时立刻需要知道的事"。

---

## 1. 一句话现状

`TSX (.umg.tsx) → IR → C++ 插件烘焙 → 原生 WBP + 自动导入 Texture/Font` 这条链路已经端到端跑通，并且有了**双出图验收**（web 通道 + UMG 通道各一张 PNG，颜色已对齐到 ≤2/255）。剩下的差异全部收敛在**文字栅格化**（Slate hinting 字形小 2–5%）与 spinbox 内层引擎样式上，几何已经精确。产品面（P0）已收口，P1 五项见 §5.16（props 变体烘焙、纹理导入设置、字体体积告警 + 第三方声明、九宫格角钳制、浏览器降级文档）。

---

## 2. 仓库与环境

| 项 | 值 |
|---|---|
| 仓库 | 当前工作副本 `C:\Developer\github\tsx2umg`（remote `origin` = https://github.com/livingyang/tsx2umg，**public**，main 已推送含 tag） |
| 引擎 | **`C:\Program Files\Epic Games\UE_4.27`（4.27.2，已验收）**；本机另有 `UE_5.5` / `UE_5.7` |
| 编译器 | 仅 VS2022（MSVC 14.36 / 14.38 / **14.43**，无 VS2019 / 14.29）。4.27 用 14.43 编过，只有一条 "newer than Visual Studio 2019" 的警告，无需装 14.29 |
| 工具链 | Bun 1.4.0、Node 22、TypeScript 5.9.3 |
| Shell | **PowerShell 7（pwsh）**，本机 Bash 不可用 |
| 插件性质 | 纯 C++、`Type: Editor` 模块；不引 Python、不依赖第三方插件（`mem://preference/p1_AQKSQnCcThY`） |

Host 工程是 Blueprint-only 空工程（`EngineAssociation "4.27"`），只为了让插件有地方挂载；`Host/Plugins/TSX2UMG` 是指向仓库 `Plugins/TSX2UMG` 的 junction（已 gitignore，用 `scripts/link-host.ps1` 重建）。

---

## 3. 目录结构

```
Plugins/TSX2UMG/Source/TSX2UMG/
  Private/TSX2UMGModule.cpp       模块注册（Editor-only）
  Private/TSX2UMGCommandlet.cpp   入口：-run=TSX2UMG（读 IR、调度下面的处理链）
  Private/TSX2UMGRunner.cpp       单次烘焙的编排：资产 → 控件树 → 保存
  Private/TSX2UMGImporter.cpp     纹理 / 字体导入（ImageWrapper 解码、UFontFace+UFont）
  Private/TSX2UMGBuilder.cpp      IR -> WidgetTree（slot、brush、text、font）
  Private/TSX2UMGCompat.cpp       跨版本包装（SetLayout / SetPadding / ApplyBoxAlign…）
  Private/TSX2UMGShot.cpp         通道 B：FWidgetRenderer automation test + PNG 读回
tools/tsx2umg/                    Bun workspace（作者侧全部工具）
  src/{load,jsx-runtime,page,check,preview,serve,unreal,shot-web,cli}.ts
           load.ts 负责 TSX import + 类型检查，编译期白名单在 jsx-runtime.ts 的 JSX 类型里
  test/{ir,check,preview,controls}.test.ts    17 个用例
  test/fixtures/main-menu.ir.json            golden IR（CI 逐字节比对）
  examples/{main-menu,controls-gallery,bgtest,redtest}.umg.tsx
           controls-gallery.umg.tsx = 全控件验收页（20 种控件一页出图）
Host/Host.uproject               空宿主工程
docs/                            设计文档 / 竞品调研 / 提取计划 / 本文件
scripts/{link-host.ps1,link-host.sh,make-fixtures.ps1}
build/                           全部产物（gitignore）
```

---

## 4. 命令速查

```powershell
$env:UE_ROOT="C:\Program Files\Epic Games\UE_4.27"
$env:TSX2UMG_ENGINE="4.27"          # 否则 discover 会挑较新的 5.5/5.7
$env:TSX2UMG_PROJECT="C:\Developer\github\tsx2umg\Host\Host.uproject"
cd C:\Developer\github\tsx2umg\tools\tsx2umg

bun src/cli.ts check   examples/main-menu.umg.tsx
bun src/cli.ts preview examples/main-menu.umg.tsx --assets build/assets.json
bun src/cli.ts bake    examples/main-menu.umg.tsx --assets build/assets.json --force
bun src/cli.ts shot    /Game/Generated/UI/WBP_MainMenu --out build/shots/4.27/umg_main-menu.png --size 1920x1080
bun src/cli.ts shot-web examples/main-menu.umg.tsx --assets build/assets.json
bun src/cli.ts verify  examples/main-menu.umg.tsx --assets build/assets.json   # 一次出两张图
bun src/cli.ts verify  examples/components/stat-card.umg.tsx --component       # 组件页 → /Game/Generated/UI/Components
bun src/cli.ts site                                                           # build/shots/<引擎>/ → docs/（Pages 站点）
bun src/cli.ts accept                                                         # 八页重出 + 站点重建 + 基线门禁
bun src/cli.ts accept --ci                                                    # 只查已提交 docs/（无引擎，CI 用）

bun test; bunx tsc --noEmit
```

截图目录按引擎分：`unreal.ts` 的 `engineTag()`（`TSX2UMG_ENGINE` 优先，否则引擎安装目录名去 `UE_` 前缀）决定 `build/shots/<tag>/`。切引擎只要改 `UE_ROOT`/`TSX2UMG_ENGINE`/`TSX2UMG_PROJECT` 三个变量；5.7 用 `Host57/Host57.uproject`（`Host57/Plugins` 是指向仓库 `Plugins/` 的 junction），它有自己的 `Content/Generated`，不会覆盖 4.27 的 uasset。

`UE_ROOT` 必须指到具体版本（4.27 / 5.5 / 5.7 都在本机），`TSX2UMG_ENGINE` 只是双保险：不含它时 `findEngine()` 按版本号倒序取第一个，会挑中 5.7。

首次跑序列要先 `pwsh scripts/link-host.ps1`（建 junction）和 `pwsh scripts/make-fixtures.ps1`（生成 `build/art/bg.png`、`title.ttf`、`build/assets.json`）；两者产物都在 gitignore 内，换机器要重做。

插件编译（4.27，增量约 8s）：

```powershell
& "C:\Program Files\Epic Games\UE_4.27\Engine\Build\BatchFiles\Build.bat" HostEditor Win64 Development `
  -Project="C:\Developer\github\tsx2umg\Host\Host.uproject" -WaitMutex
```

5.7 编译（首次约 70s，产出 `UnrealEditor-TSX2UMG.dll`，与 4.27 的 `UE4Editor-TSX2UMG.dll` 并存）：

```powershell
& "C:\Program Files\Epic Games\UE_5.7\Engine\Build\BatchFiles\Build.bat" Host57Editor Win64 Development `
  -Project="C:\Developer\github\tsx2umg\Host57\Host57.uproject" -WaitMutex
```

日志：`build/bake.log`、`build/shot.log`；引擎日志 `Host/Saved/Logs/Host.log`（带 `-log` 时 stdout 几乎为空，必须读这个文件）。

---

## 5. 已完成并验证

1. **IR 一致性**：迁移后新仓库产出的 IR 与旧仓库 hash 完全相同。
2. **烘焙**：`WBP_*.uasset` 落在 `/Game/Generated/UI`，变量名由 IR 指定，重复烘焙 GUID 稳定。
3. **纹理（灰度问题已解决）**：自解码 PNG → 只填 `Source` 的 BGRA8 资产 → shot 侧检测 `GetSizeX()!=PlatformData->SizeX` 时重建设备资源 → brush 显式 `SetResourceObject` + `ImageType=FullColor`。主菜单渐变正常出图。
4. **字体两端同步**：同一份 TTF，UE 侧 `UFontFace` + `UFont`(Runtime composite)，预览侧 `@font-face` 注册 `asset-<Name>`；标题不再出现 `BASIC LATIN` 方框。
5. **通道 A 接入 CLI**：`shot-web` 成为一等命令，`verify` 同时产出 `web_*.png` 与 `umg_*.png`。
6. **颜色空间**：shot 改为"读原始字节 → 当线性值 → sRGB 编码"，`bUseGammaCorrection` 保持 false。同点位与 web 误差 ≤2/255。
7. **预览侧字体 bug**：inline style 里的双引号截断属性导致 `font-size` 丢失（标题按 16px 渲染），已改单引号。
8. **4.27（G1）闭环已跑通**（2026-11-28，引擎 4.27.2 + MSVC 14.43）：插件编译 8s，`check` → `bake`（8 widgets / 2 vars / 2 assets）→ `shot` + `shot-web` 两张图均正常出图，`verify` 退出码 0；重跑 `bake` 显示 `assets=0/2`（两张均为 reimported，幂等性成立）。4.27 的差异全部收敛在 `TSX2UMGCompat.cpp`，`Builder` / `Importer` / `Shot` 零 `#if`（CI 守卫仍通过）。
9. **控件白名单扩到 20 种并全量出图**（2026-11-28）：`examples/controls-gallery.umg.tsx` 一页实例化全部标签（canvas/vbox/hbox/overlay/grid/uniformgrid/wrap/scroll/switcher/sizebox/scalebox/border/button/checkbox/slider/spinbox/progress/image/text/richtext/spacer），4.27 下 `verify` 产出 `bake 119 widgets / 7 vars`，`build/shots/{web,umg}_controls-gallery.png` 两张图控件全部可见。配套：`check.ts` 按父控件校验 slot 键、按控件校验 `control` 键；`ApplySlot` 扩到 Grid/UniformGrid/Wrap/Scroll/Switcher/Border/SizeBox/ScaleBox slot；`ApplyControl` 承接 percent/value/min/max/index/stretch/orientation/padding；`controls.test.ts` 新增 5 个用例（含"全部类型都出现""非法 control 键""非法 slot 字段"）。**`<richtext>` 必须显式给 `font`**（URichTextBlock 无 Slate 兜底字体，缺字体时每字符渲染成一个缺字方块）。

10. **子 WBP 全链路 + 布局语义修正**（2026-11-28，4.27）：`<wbp ref="Card" />` 端到端跑通——`src/components.ts` 的 `planComponents`（DFS 后序、环检测、缺失 `E_IR_REF`）→ `cmdBake` 先烘组件（`/Game/Generated/UI/Components/WBP_<Name>`）再烘页面 → C++ `ResolveComponentClass`（必须 `_C` 类路径）→ 预览按实例 rect 内联子树。验收页 `examples/component-host.umg.tsx` 四种放置（canvas 槽 / 组件里套组件 / vbox+SizeBox / 两个并排）5 个实例 rect 全部精确：`Host_StatCard 560×260`、`Host_StatPair 1140×260`（内含 `PairLeft/Right 560×260`）、`Size_HostCard 520×240`、`Host_A/B 480×220`。同步修掉三个长期偏差：canvas offsets 换算（§4.4）、字体 point/px 4/3（§4.5）、progress bar 皮肤统一（§4.5）。`bun test 22 pass`，两页 `verify` 退出码 0。

11. **`docs/` 即 Pages 站点：引擎感知的 Web vs UMG 对比 viewer**（2026-11-28 首版，同日扩成诊断版）：`src/site.ts` 的 `buildSite()` 扫 `build/shots/<引擎>/`（同时兼容旧的扁平布局，视为 4.27），把成对截图拷到 `docs/previews/<引擎>/<slug>/`，写 `docs/previews.json`（每页带 `engine/slug/title/design/widgets/component/metric/gaps`）与自包含的 `docs/index.html`。三种模式：**并排 / 滑块（clip-path，← → 微调）/ 差异**；引擎选择器直接来自磁盘上的目录，切引擎不重建。差异模式是诊断工具：阈值框（0–64，默认 8）决定多少差异留下，逐列/逐行剖面 canvas 给出"哪一行/哪一列没对齐"，`bestShift()` 搜 ±4 采样（480 宽下采样，与 `src/metrics.ts` 同常数）报整体最优位移。每页还带构建时基线数值（`src/png.ts` 零依赖解码 + `src/metrics.ts` 计算的均值/>阈占比）、已知差异列表、`docs/*.md` 渲染成的站内页（`src/md.ts`，导航 + 暗色排版，`pruneNested` 只清理过期产物、永不删 `docs/*.md`），以及深链接 `?engine=&page=&mode=&split=&t=`。

12. **5.7 进来成为第二个引擎维度**（2026-11-28）：新建 `Host57/`（`EngineAssociation 5.7`，`Source/Host57{,Editor}.Target.cs`，`Plugins` junction 到仓库 `Plugins/`），5.7 编译一次通过（只余 `C4996` deprecated 警告：`UFont::CompositeFont`、`UScaleBoxSlot::SetPadding`、`UProgressBar::WidgetStyle` —— 都不是错误，但升到下个大版本前要换成 getter/setter）。八页在 5.7 上全部 `verify` 成功，站点因此有 16 个（页 × 引擎）组合；5.7 的数值与 4.27 只差在小数第二位（`controls-gallery` 6.72 vs 6.74），说明残差来自 web-vs-UMG 而不是引擎-vs-引擎。

13. **阈值门禁 `accept` + CI 站点自检**（2026-11-28）：`src/accept.ts` 的 `evaluateBaseline()` 是纯函数（5 个单测覆盖 ok/fail/new/无图），`cli.ts` 的 `accept` 先逐页 `verify`（含 `--component` 两页），再 `buildSite`，最后按 `tools/tsx2umg/accept-baseline.json`（每页 `mean`/`over` + `tolerance: {mean 0.6, over 1.2}`，用来吸收跨机器渲染噪声）断言，超限 exit 2。`--update` 重录基线、`--no-verify` 复用磁盘截图、`--ci` 走 `checkSiteArtifacts()`：manifest↔文件↔viewer 一致、每页都有基线、`.nojekyll` 存在、无外链 script/CSS、`docs/` ≤8MB。`ci.yml` 的 author-side 作业加了 `bun run site:check`。

14. **九宫格像素一致**（2026-11-28）：`brush.margin` 是纹理比例，`preview.ts` 的 `nineSlice()` 按纹理边像素换算成 CSS mask 九片；`examples/nine-slice.umg.tsx` 进基线，4.27 / 5.7 都是 **0.34/255·0.70%**。

15. **控件皮肤扁平化（P0 收口，2026-11-28）**：`TSX2UMGBuilder::ApplyFlatSkin()` 把 `CheckBox` / `Slider` / `SpinBox` 从引擎皮肤换成 flat brush，`preview.ts` 的对应三个 case 同步成同一份规格（checkbox 22×22 只换色、slider 6px 轨道 + 18×18 方手柄且无填充段、spinbox 只换背景）。tint 必须走 `ParseColor`（`FLinearColor(FColor)` 是 sRGB→线性），直接写浮点会把 `#3A3A44` 画成中灰 —— 第一版就这么错了。`controls-gallery` **6.74·6.98% → 6.09·6.61%**（5.7 6.07·6.59%），该卡片区域 7.90·7.31% → 6.45·6.21%。`preview.test.ts` 加了 `preview/flat-skins` 三条断言锁规格（无边框、无圆手柄、slider 无填充色）。

   顺带去掉两个噪声源：`shot-web` 现在传 `{hud:false}` 渲染（预览页底部的 `page · 1920×1080 · N texts · layout preview only` 那一条在差异里就是一条无意义的带），web 五张重出后 `main-menu` 1.51→1.48、`component-host` 6.71→6.66、`controls-gallery` 6.79→6.74；`docs/index.html` 用 `file://` 打开时差异视图会因画布跨源污染失败，现在有明确提示（本地请起静态服务），并排/滑块不受影响。

当前最佳产物：`build/shots/4.27/{web,umg}_{component-host,controls-gallery,stat-card,stat-pair}.png`（`build/shots/5.7/` 同一套），站点入口 `docs/index.html`。

16. **P1 五项收口（2026-11-28，详见 ROADMAP §4）**：
    - **实例 props = 变体烘焙**：`src/components.ts:expandVariants()` 把 `<wbp ref="Card" props={{ CardValue: { text: '12.4k' } }} />` 编译成 `Card__<hash6>`（props JSON 的 FNV-1a 前 6 位），复制组件 IR 并按名覆盖 `text.default` / `style.color`，再注册进 registry 走同一套 `planComponents` → 烘出 `/Game/Generated/UI/Components/WBP_Card__<hash6>`。同 props 的两个实例共用一个变体（`component-host` 里 `Host_B`/`Host_C` 就是 `StatCard__c5a547` 两次实例化）。**C++ 侧零改动**。`check.ts` 先拦非法 props（键必须是组件内控件名、`text` 只能落文本控件、`color` 必须 `#RRGGBB(AA)`、其它键一律报错）。**必须记住的坑**：`toIr()` 返回的 WidgetNode 对象与页面模块的 JSX 树共享引用，`expandVariants` 必须先在深拷贝上改写，否则 `verify`（同进程内 `check`→`preview`→`bake` 三次 prepare）第二次就会拿"已改写但没有对应 registry 条目"的 ref 报 `E_IR_REF`。
    - **纹理导入设置**：`Compat::ApplyUITextureSettings()`（`SRGB`/`NeverStream`/`TMGS_NoMipmaps`/`TF_Bilinear`/`TA_Clamp×2`/`LODGroup=TEXTUREGROUP_UI`/`CompressionSettings=TC_EditorIcon`）。**`TC_UserInterface2D` 在 4.27 和 5.7 都不存在**（编辑器 UI 里叫 "User Interface 2D" 的枚举项名字就是 `TC_EditorIcon`，见 `TextureDefines.h`），原先按版本分支写它导致 5.7 编译 C2065。像素零变化（commandlet 只存 source mips，压缩到 cook 才落地）。
    - **字体体积告警**：`ImportFont` 在 >512 KB 时 `UE_LOG(Warning, ... no subsetter is bundled)`；`THIRD-PARTY-NOTICES.md` 写明仓库不带任何 `.ttf`、Arial 来自宿主机不入库、用 OFL 字体时的 §3 改名与随发要求。真子集化仍未做（禁 Python / 禁第三方二进制）。
    - **九宫格角钳制**：`nine-slice` 页加 `CardTiny` 24×24 与 `CardSquat` 96×18（均小于 2×16 角），两端形状一致（圆角团块 / pill），因为 CSS `mask-box-image` 与 Slate 九片都按 `min(w,h)` 钳制角；残差只在下沿 1–2px 抗锯齿，该页 `0.34/0.70% → 0.37/0.77%`。
    - **浏览器降级只能文档化**：本机只有 Chromium 内核（Edge），无 Firefox、无 Safari，`-webkit-mask-box-image` 之外的 `border-image` 分支没有实测条件；口径写进站点 `GAPS` 与 ROADMAP §4.5。

---

## 6. 已知未解决（按优先级）

**已修复，不要再当 gap 追**（2026-11-28，详见设计文档 §4.4/§4.5/§4.6）：

- **"UMG 内容整体左偏 / 卡片比设计宽"**：根因是 `UCanvasPanelSlot` 的 `Offsets.Right/Bottom` 是非拉伸轴上的**宽高**而不是右下边（`SetSize` 就是写 `Right = Size.X`）。烘焙器现在按轴换算（拉伸轴才当 margin）。原样透传时每个 canvas 子项都大出一个 left/top 偏移，`Host_StatCard` 槽 560×260 实测 640×436。
- **"VBox 子项宽度语义不一致"**：UMG 侧本来就是"内容宽 + Border 自身对齐"，是 web 预览把内容控件当 fill 了。预览改为读父控件 `control.hAlign/vAlign` 做 shrink-wrap。
- **"按钮底色偏暗"**：`UButton::SetBackgroundColor` 只是乘数，叠在引擎自带渐变刷子上 → 暗约 0.75 倍。现在整份 `FButtonStyle` 换成 flat brush（§4.5），实测烘焙色与设计色差 ≤1/255；同点位 `bg 22,22,28 / button 46,108,223 / tile 46,108,223` vs web `21,21,28 / 45,108,223 / 45,108,223`。
- **"字体度量差 115px"**：`FSlateFontInfo::Size` 是 point（96dpi → 4/3 px），IR 里的 size 是设计像素，C++ 侧已 `round(px*0.75)`。
- **"Grid/UniformGrid 子项落成内容尺寸"**：不是 bug，是 Slate 的真实行为（轨道按内容定尺寸）。画廊改为格子内显式 `<sizebox>` 给尺寸，预览轨道改 `auto` + start 对齐。
- **"ScrollBox 内容被裁切"**：给外层 `<sizebox height>` 收口即可两边一致（画廊 `Size_Scroll=150` 只露 4 行）。

剩下的：

1. **`Overlay` 两层文字叠印**：画廊里像重影，属预期（Overlay 就是叠），不是偏差。
2. **`CheckBox`/`Slider`/`SpinBox` 的 flat 皮肤是"够用"而不是"好看"**：已换平刷（见 §5.15），但 checkbox 没有勾形（要贴图）、slider 没有已填充段（`FSliderStyle` 只有 bar + thumb）、spinbox 的箭头与内层可编辑文本框仍是引擎自己的（背景之外的残余差异都在这里，是 `controls-gallery` 6.6% 的主要来源之一）。要更好看就得进图标素材或自绘贴图。
3. **子 WBP 的实例 props：已用变体烘焙落地（§5.16），但只是"离线默认值"**——覆盖的只有 `text` 与 `color` 两个字面值，不覆盖尺寸/可见性/图片；也没有运行时可变的能力（本产线本来不产图表）。要真正的运行时参数就得进 `FBPVariableDescription` + 图表或绑定。
4. **`list/tile/tree/combo/retainer/blur` 仍未进白名单**：子 WBP 只是前置条件之一；ListView/TileView/TreeView 还需要 entry widget 实现 `IUserObjectListEntry` 与运行时 item 数据源，纯编辑器烘焙给不出条目。

**待用户拍板**

- `verify` 是否要量化差异：**已定，不落 `metrics.json`**——`docs/` 站点在差异模式下每次打开都按全分辨率重算（每通道平均 |Δ| + >阈像素占比），避免又一个会过期的数字文件。唯一的例外是 `tools/tsx2umg/accept-baseline.json`：它不是给人看的报告，是 `accept` 的断言输入。当前值（t=8，全分辨率，4.27 / 5.7 同值到小数第二位）：`main-menu` 1.48/255、1.31%；`component-host` 7.56、5.96%；`controls-gallery` 6.09、6.61%；`stat-card` 9.90、8.56%；`stat-pair` 9.73、8.41%；`nine-slice` 0.37、0.77%；`anchor-probe` 0.00、0.00%；`text-probe` 3.12、1.96%（残差集中在文字抗锯齿、spinbox 内层可编辑文本框；两个组件页偏高，是组件页里文字占比大）。`component-host` 本轮从 6.66/5.19 升到 7.56/5.96 是**夹具变大**：第 4 组从 2 张卡变 3 张（两张带 props 变体），页面均值按面积加权，多出来的正是文字抗锯齿那部分，逐像素比对无回归（见 `build/shots/_p11-variants.png`）。

- **九宫格 `margin` 是纹理比例（0–1），不是像素**（2026-11-28 实测，4.27 与 5.7 同）：`FSlateBrush::Margin` 直接进 UV 运算，64px 图 / 16px 角要写 `[0.25×4]`；写 `[16×4]` 会把四角糊满整块、中间片乘 0 消失（不报错，只在成图上炸）。角尺寸 = 比例 × 纹理边像素，**且不随控件尺寸缩放**（大卡片和小按钮都是 16px）。`check` 现在拦 `margin` 越界/像素写法与 `left+right ≥ 1`。Web 预览用 `background-color` 上色 + `-webkit-mask-box-image-*` 切九片（渲染期把比例换算成纹理像素，`border-image-slice` 的数字就是源像素），`examples/nine-slice.umg.tsx` 是这条的对照用例（0.34/0.70%，基本只剩抗锯齿）。`drawAs:"border"` 无对应的可上色 CSS 写法，`check` 只发 `W_IR_SCHEMA` 警告。
- **位移读数只降 ~20%（已结案）**：当年判"缩放/留白差"，实测不是。`examples/anchor-probe.umg.tsx`（五个 20×20 实心块放在已知 canvas 矩形）在两引擎两通道上都是 **mean 0.00 / over 0.00%**——图片来源、渲染目标尺寸、DPI、根控件内缩全部精确，1 设计像素 = 1 图像像素，原点 (0,0)。真因是**文字**：`examples/text-probe.umg.tsx`（三行文字、无图形）量到 3.12/255、1.96%，逐字量出 web 与 UMG 的字形框：位置差 0–1px，但 UMG 字形**小 2–5%**（32px 的 `HxH` 61×24 vs 58×22、48px 91×37 vs 87×34、CJK 128×31 vs 125×29），即 Slate 的 FreeType hinting 与浏览器栅格化不等宽，不是 point/px 换算错（32/48px → 24/36pt 恰好整除）。页面级最优位移 `component-host (8,4)`、`stat-card (4,4)` 是把文字边缘互相"蹭"齐的副产品，文字页的位移读数没有几何意义，别再当欠账追。
- **4.27 与 5.7 的烘图直接互比（同页同尺寸）**：`mean 0.000–0.128`，`over0`（阈值为 0 的像素占比）最高 1.5%（main-menu，全在字形抗锯齿上）。也就是说引擎维度不影响分辨率，站点上"同一页两个引擎"的差值与"web vs UMG"无关，不必再建第三套基线。
- **截图起点曾被居中污染（已修）**：headless Chromium 的布局视口可能比 `--window-size` 宽几像素（有个最小窗口宽），而预览页把 stage 居中——小尺寸页面截出来整幅右移 6px。`shot-web` 现在传 `{capture:true}`，`body` 用 block 布局把 stage 钉在 (0,0)，不再依赖视口算术。
- 纹理压缩策略：**已按 UI 口径配置**（`Compat::ApplyUITextureSettings`，§5.16），但 commandlet 只存 source mips，压缩格式在 cook/derive 才落地，所以"包体下降"这条判据在仓库内无法验证。已量出的分布是：`T_Bg.uasset` 4,046 B、`T_Card.uasset` 3,743 B，`F_Title_Face.uasset` 1,047,320 B —— 包体大头是 inline 字体，不是纹理。

**已知未做**

- **`<border>` 的 `drawAs`/`margin` 被烘焙器静默忽略**：`ApplyBrush` 只在 `Image` 分支设 DrawAs/Margin，`<border brush drawAs="box">` 写了不生效、也不报错。收口选项（`check` 报错 / 补 C++ / 只写进 known gap）见 ROADMAP P0.3；在此之前九宫格卡片一律用 `<image>`。
- **预览九宫格走 `-webkit-mask-box-image`**：Chromium/WebKit 拿得到 tint，其它浏览器降级 `border-image`（几何对、颜色丢）。`drawAs="border"`（边平铺、中间空）在预览里没有可上色的等价写法，`check` 只发 `W_IR_SCHEMA`。**这一支无法实测**：本机只有 Chromium 内核（Edge），没有 Firefox/Safari（ROADMAP §4.5）。
- ~~控件小于 2×角像素时的角钳制~~ **已收口**（§5.16 / ROADMAP §4.4）：两端都是 `min(w,h)` 钳制，`nine-slice` 页有 24×24 与 96×18 两个用例进基线。
- 字体子集化仍是**未做**（现在整字体导入；CJK 会在 `F_Title_Face` 里 inline 10MB+，importer 只在 >512 KB 时打 Warning）；OFL 许可文本这次补的是 `THIRD-PARTY-NOTICES.md`（声明 + 义务），仓库依旧不带任何 `.ttf`，所以没有可随仓库的字体许可正文。
- **5.0–5.6（G2）与 5.9 未适配**：G2 仍在 Compat 里 `#error`；4.27（G1）已适配并验收。
- 消费侧未接：`puerts-web` 还没改成 submodule 消费该插件，两仓文档未去重。
- 软著材料（源码清单 + 50 行/页 PDF 生成脚本）未开始（用户已明确让位给功能开发）。

---

## 7. 引擎 API 事实与"勿重试"清单

**已核实可复用**

- 4.27 也有 `Misc/EngineVersionComparison.h`（`UE_VERSION_OLDER_THAN` 可用），所以 G1 分支不需要自造版本宏。
- 4.27/5.x 同形可直接用：`UCanvasPanelSlot::SetLayout`、`WidgetTree::ConstructWidget`、`FWidgetRenderer`（ctor / `SetIsPrepassNeeded` / `DrawWidget(SlateWidget, Size)`）、`SConstraintCanvas`、`UUserWidget::SetDesiredSizeInViewport`、`IImageWrapper::GetRaw(..., TArray64<uint8>&)`、`UTexture::Source.Init(TSF_BGRA8)`、`FinishCachePlatformData`、`TC_EditorIcon`、`UFontFace::InitializeFromBulkData/CacheSubFaces`、`FTypefaceEntry/FFontData`、`MarkBlueprintAsStructurallyModified`、`AssetRegistryModule::AssetCreated`、`EditorScriptingUtilities`（4.27 是引擎内置插件 `Engine/Plugins/Editor/...`）。
- `UTexture2D::GetSizeX()` 读 `PrivatePlatformData->SizeX`（`Texture2D.cpp:349`），加载早期可能是占位 32，与 `GetPlatformData()->SizeX` 不一致。
- `FTexturePlatformData` 5.7 无 `NumSlices` 字段，用 `SetNumSlices()`。
- `UTextureFactory` 没有 `MaxTextureSize`（`UTexture::MaxTextureSize` 默认 0 = 无限）。
- `FSlateBrush::SetResourceObject()` 是唯一刷新 `ImageType` 的接口；`ImageType` 虽是 UPROPERTY，但直接赋值不一定被 Slate 认。
- `FSlateFontInfo::FontObject` 是 `TObjectPtr<const UObject>`，构造用 `FSlateFontInfo(const UObject*, float, FName)`，需要 `#include "Engine/Font.h"`。
- `UFont::FontCacheType = Runtime` 才适合 CJK；`FTypefaceEntry("Regular")` 后挂 `FFontData(Face)`。
- `FWidgetRenderer(false)` 的目标是线性，`ReadPixels` 拿字节后需 `ConvertFLinearColorsToFColorSRGB` 编码；`ReadLinearColorPixels` 会多解码一次，别用。
- `PNGCompressImageArray` 要 `TArray<uint8, FDefaultAllocator64>` + `TArrayView<const FColor>`。
- **`TC_UserInterface2D` 不存在（4.27 和 5.7 都没有）**：编辑器纹理面板里显示为 "User Interface 2D" 的枚举项，代码里的名字是 `TC_EditorIcon`（`Classes/Engine/TextureDefines.h:400`，`Texture.cpp:4221` 的注释直接写着 `// TC_EditorIcon is "UserInterface2D"`）。按版本分支写它会立刻 `error C2065`。

**4.27 特有（都已经在 Compat 里分支掉了，业务文件不要碰）**

- `UImage::GetBrush()` / `UTextBlock::GetFont()` 不存在：4.27 是公有 UPROPERTY `Brush` / `Font`（`Image.h` / `TextBlock.h`）。
- `UTexture::GetPlatformData()` 不存在：4.27 是公有成员 `UTexture2D::PlatformData`（`Texture2D.h:83`）。
- `ConvertFLinearColorsToFColorSRGB` 不存在（5.x 色彩管理）：Compat 用 256 项 sRGB 转移表自己编码，输入本来就只有 8 bit。
- `FImageUtils::PNGCompressImageArray` 不存在：4.27 只有 `FImageUtils::CompressImageArray(int32,int32,const TArray<FColor>&,TArray<uint8>&)`，内部会做 BGRA→RGBA。
- `FAssetCompilingManager`（5.x 的异步资产编译管理器）在 4.27 不存在；`UTexture::BlockOnAnyAsyncBuild()` 也不存在（4.27 `UpdateResource` 是阻塞的）。
- `FText::AsLocalizable_Advanced` 不存在：用 `FText::ChangeKey(Namespace, Key, FromString(Source))`，产出等价（`Text.cpp` 里就是 `FText(Source, Namespace, Key, 0)`）。
- `UPackage::SavePackage` 只有 9 参数旧签名（`FSavePackageArgs` 是 5.0 起）。
- `TargetRules.IncludeOrderVersion` / `EngineIncludeOrderVersion` 不存在 → `Host*.Target.cs` 里已删（Host 无自有 C++，无影响）。
- 编辑器可执行文件叫 `UE4Editor-Cmd.exe`（CLI 的 `editorExe()` 已同时认 `UnrealEditor-Cmd` 与 `UE4Editor-Cmd`）。
- 4.27 生成的 `.uasset` 与 5.x 互不兼容：换版本必须全量重烘（`Host/Content` 不进库，代价只是重跑）。

**试过、做不通、别再试**

- `UpdateResourceWithParams(ForceRebuild|Synchronous)`（含 `PreEditChange/PostEditChange` 包裹）：commandlet 下平台数据始终 0。
- 手工塞 `FTexturePlatformData`：`GetSizeX()` 仍读占位尺寸，图完全不画。
- `FinishCachePlatformData()` 手工调用：文档禁止，会留编译管理器崩溃风险。
- `-run=TSX2UMGShot`：shot 是 automation test，不是 commandlet，只能 `-ExecCmds="Automation RunTests TSX2UMG.Shot;Quit"`。
- `UWidgetBlueprint::OnVariableAdded()`：一调就 ensure，`-unattended` 下致命。
- `UFontFileImportFactory`：取 `GEditor` 子系统，commandlet 崩。
- 大写标签（`<Text>`）绕过白名单。
- `Host.uproject` 若不禁 `NNEDenoiser`，启动即崩。

---

## 8. 索引

- 设计契约：`docs/web-to-umg-design.md`（IR schema、slot 规范、字体契约、三条截图通道、§7.2.1 九宫格、§10.4.1 实测记录）
- 下一步计划与判据：`docs/ROADMAP.md`（P0 收口 / P1 产品面 / P2 需新架构 / 明确不做的事）
- 竞品与差异：`docs/landscape.md`（结论：概念层无空白，**没有项目用 TSX 当作者层**）
- 提取与仓库重排：`docs/extraction-plan.md`、`docs/PROVENANCE.md`
- 参考实现（只读，不依赖）：`C:\Program Files\Epic Games\UE_5.0\Engine\Plugins\Marketplace\PSD2UMG\Source\PSD2UMG\Private\PSD2UMGCacheFactory.cpp`

---

## 9. 接手后第一步建议

§6 里"偏移 / 宽度 / 按钮 tint / 字体度量 / grid 尺寸 / scroll 裁切"六条已全部关闭，不必再复现。P0（含 flat 皮肤）与 P1 五项也都已收口（§5.15 / §5.16）。下一步的优先级、判据、以及"不要做的事"已单独成文：**[docs/ROADMAP.md](ROADMAP.md)**。一句话版：P2 之前只剩两笔真欠账 —— (a) 真字体子集化（要突破"禁 Python/禁第三方二进制"的约束，或接受 CJK 字体 inline 10 MB+），(b) 在装了 Firefox 的机器上实测一次 `border-image` 降级；`list/tile/tree` 与 G2 适配留到功能面冻结之后。

---

## 10. 归档动作

- 仓库已推送到 GitHub（public）：`main` 分支 + tag `v0.2.0` / `v0.3.0`。`origin` 已设好，直接 `git push` 即可。
- 公开发生在本文件提交之后，与软著登记不冲突：软著是形式审查，不要求"申请日前未公开"，登记保护的是代码表达（源代码 50 行/页 + 文档），公开只影响专利新颖性——专利路线早已放弃。
- CI（`.github/workflows/ci.yml`）在每次 push 跑三件事：`tsc` 零错误、`bun test` 全绿、**IR 与 `tools/tsx2umg/test/fixtures/main-menu.ir.json` 逐字节相同**（这条是真正锁 schema 的，旧的 `git diff` 写法比对的是 gitignore 掉的 `build/`，永远不会失败）。插件源码另有一步"只有 `TSX2UMGCompat.cpp` 允许出现 `UE_VERSION_` 宏"的守卫。
- `build/` 下产物不入库；需要复盘时按 §4 命令重跑，`verify` 一次复现两张图。
- 本地无备份需求时可 `git bundle create tsx2umg-<date>.bundle --all` 生成单文件快照；如果后续要私有化，`gh repo edit --visibility private` 即可。


