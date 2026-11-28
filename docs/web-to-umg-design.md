# Web 模板 → UMG 蓝图：离线烘焙方案（v0.8）

> 状态：方向与验收基准已定，待开工 M0
> 一句话：**`.umg.tsx` 模板（受限 TSX）+ PNG/TTF 资产 → 编译期烘焙成原生 Widget Blueprint（`.uasset`）+ 自动导入的 Texture/Font 资产；UE 运行时对 Web 零感知，不带任何桥接代码、不加载 JSON。**
>
> 三条已定约束：① 只产出烘焙资产，不做运行时加载；② **纯 C++ 编辑器插件，不依赖 Python、不依赖第三方插件**；③ 目标版本 **4.27 – 5.9**：插件不锁版本号，5.7 验收通过后用集中式条件编译逐版本补齐。

---

## 1. 已定方向（相对早期设想的修正）

| 项 | 早期设想 | 定稿 |
|---|---|---|
| 产物 | 运行时 IR + 可选烘焙 | **只有烘焙产物**：WBP + Texture2D + Font |
| IR 地位 | 运行时契约 | **仅编译中间物**，只存在于构建机与预览器，不进 Content、不进包体 |
| UE 侧依赖 | Runtime + Editor 两个模块 | **只有 Editor 模块**（`Type: Editor`），cook 后完全剥离 |
| 交互归属 | IR 里描述 action | **蓝图里不做业务逻辑**，控件名稳定暴露给 TS/宿主蓝图绑定 |
| 自定义控件 | 未限制 | **禁止**：只允许原生 `UWidget` 子类，否则破坏"零感知" |
| WebBrowser | 二选一分流 | 保留：作为独立 WBP 使用，不参与本产线 |

这样做的直接收益：**打包出来的游戏里不存在"这是网页做的 UI"这件事**——没有 CEF、没有 JSON 解析器、没有 Puerts 依赖，只有一堆美术能在 Designer 里双击打开、能拖能改的原生控件。

代价也很明确：**热更新没有了**，改 UI 必须重跑烘焙 + 重打包（或走 Patch 资产）。这是本方案最需要确认的业务前提。

### 1.1 当前工程现状（已核实，2026-11-28）

| 项 | 事实 | 对本方案的影响 |
|---|---|---|
| `Host/Host.uproject` 的 `EngineAssociation` | `5.7` | 正好是首发的目标版本，不用改工程就能开工 |
| 本机引擎 | `UE_5.0` / `UE_5.7` / `UE_5.8`（无 4.27、无 5.9） | 5.7 先行；4.27/5.9 需另装才能宣称已支持 |
| 编译环境 | VS2022 已装 | 插件（C++ 模块）可以直接编 Editor target |
| 现有插件 | 无（`Host/` 是空工程，只启用 TSX2UMG） | 独立仓库不依赖任何宿主插件 |
| Content 目录 | 有 `Web`、`UMG`（`WB_WebUMG` 那批），**没有 `UI`** | `/Game/Generated/UI` 与 `/Game/UI` 都不撞名 |

---

## 2. 输入与输出

### 2.1 输入（作者侧，仓库内）

```
ui-src/
├── pages/
│   ├── main-menu.umg.tsx         # 页面模板（唯一真源，TSX 子集）
│   └── hud.umg.tsx
├── assets/
│   ├── images/
│   │   ├── main_bg.png            # 单图；九宫格 margin 不在图里，写在 TSX 的 brush
│   │   └── btn_normal.png
│   └── fonts/
│       └── SourceHanSansCN-Regular.ttf
└── theme.json                     # 颜色/字号/间距 token
```

### 2.2 输出（UE 工程内，全部是引擎标准资产）

```
<Out>/MainMenu/                   # Out 默认 /Game/Generated/UI，可用 -Out 覆盖
├── WBP_MainMenu.uasset           # 目标产物：Widget Blueprint
├── T_MainBg.uasset               # 自动导入的纹理
├── T_BtnNormal.uasset
└── F_SourceHanSansCN.uasset      # 字体（FontFace + Runtime Font）
```

外加仓库里的两份记录文件（不进 Content）：

- `build/umg/MainMenu.json` —— 编译出的 IR（调试、diff、预览器输入）
- `build/umg/bake-manifest.json` —— 本次烘焙的资产清单、源文件哈希、生成指纹（用于增量与"是否被人工改过"判断）

### 2.3 产物形态

- **一个页面 = 一个 WBP**（`WBP_MainMenu`），内部是完整的原生控件树；
- 可选的复用组件（按钮组、列表项）单独出 WBP，被页面 WBP 以 `UserWidget` 子控件引用（M3）；
- 生成出来的 WBP 与手工做的 WBP 在引擎里**没有任何区别**，可以 `CreateWidget`、可以放进 `WidgetSwitcher`、可以被 `BindWidget`。

---

## 3. 技术路径定稿：纯 C++ 编辑器插件（无 Python、无第三方）

### 3.1 三条硬约束

1. **控件树只能由编辑器 API 构造**：`UWidgetTree::ConstructWidget` + 父容器 `AddChild` + Slot 设值，接口都在 editor-only 模块（`UMGEditor` / `UMG`）。
2. **运行时构造不可行**：拼装 `UWidgetTree` 与 SWidget 需要 Slate 层能力，且违背"运行时零感知"，排除。
3. **纯 Python 做不到**（调研已核实）：`unreal.WidgetTree` 是空壳、`WidgetBlueprint` 只暴露元数据、`ConstructWidget` 是模板函数无法反射。所以 Python 至多当"触发器"，而触发器对我们没有价值——它只是把同一件事拆到两种语言里。

因此定稿：**所有步骤都在 C++ 插件里完成，入口是 Commandlet（无头）+ 编辑器 Tools 菜单（本地）**。不引入 Python Editor Script Plugin、不引入第三方插件。

### 3.2 各步骤的 C++ 实现与版本风险

| 步骤 | C++ 实现 | 版本风险 |
|---|---|---|
| 创建 WBP 资产 | `UWidgetBlueprintFactory` + `IAssetTools::CreateAsset` | 中：commandlet 下要防弹窗；不稳时退化为"复制空白模板 WBP" |
| 导入纹理 / 字体 | `UAssetImportTask` + `IAssetTools::ImportAssetTasks` | 中：`Factory` / `Options` 字段在 4.x 与 5.x 有差异 → **导入后改纹理属性再存**，不依赖工厂选项 |
| 加控件 | `WidgetTree->ConstructWidget<T>(Class, Name)`，`Panel->AddChild` | 低：模板函数 C++ 直接用（5.7 已核实签名） |
| 设 Slot | `UCanvasPanelSlot::SetLayout(FAnchorData)` 一次到位；Box/Overlay 用 `SetPadding/SetSize/SetHorizontalAlignment` | 低（5.7 / 4.27.2 均已核实 `SetLayout` 存在） |
| 生成控件变量 | 5.7+：`UWidgetBlueprint::OnVariableAdded(FName)` + `WidgetVariableNameToGuidMap`；**5.0 无此 API**（`WidgetTree` 在 `UnrealEd/BaseWidgetBlueprint.h`） | **高**：三套写法，必须分代处理（见 §3.3） |
| 九宫格 | `FSlateBrush::Margin`（4.27.2 / 5.7 均已核实为 `FMargin`，且都是**纹理比例 0–1**，见 §7.2.1） | 中：像素写法会静默炸（四角糊满、中间消失），`check` 已拦 |
| 编译 | `FKismetEditorUtilities::CompileBlueprint(BP, SkipSave)` | 低 |
| 保存包 | **`UEditorAssetLibrary::SaveLoadedAsset`**（不要直接调 `UPackage::SavePackage`） | 高：`SavePackage` 签名在 5.0 大改过，包装函数能躲掉 |
| IR 解析 / 报告 | `Json` + `JsonUtilities`（`FJsonObjectConverter`）+ `FFileHelper` | 低（4.27 起就有） |

一句话原则：**凡是"引擎改过签名"的 API，都走一层我们自己的包装；凡是"业务逻辑"，都不碰引擎内部结构。**

### 3.3 4.27 → 5.9 的跨版本策略：一套代码 + 集中式条件编译，不锁版本号

**插件本身不声明引擎版本。** `.uplugin` 里**不写 `EngineVersion`**——这个字段一填，Launcher/编辑器就会把它当成"需要那个版本"，换引擎就报不匹配；也不写 `ExplicitlyLoaded`。只保留真正必要的键：`FileVersion`、`Version`、`VersionName`、`FriendlyName`、`Description`、`Category`、`CreatedBy`、`CanContainContent: false`、`Modules`（`Type: Editor`、`LoadingPhase: PostEngineInit`）。

**版本判断只用引擎自带宏。** 统一走 `Misc/EngineVersionComparison.h` 的 `UE_VERSION_OLDER_THAN(Major,Minor,Patch)` / `UE_VERSION_NEWER_THAN_OR_EQUAL(...)`（已在本机源码核实 **5.0 与 5.7** 均存在），不自造 `#if ENGINE_MINOR_VERSION >= 7` 这类判断，也不依赖 `ENGINE_MINOR_VERSION` 手写比较——避免各版本间宏命名/取值差异带来的隐性坑。

**差异集中在一个头，业务代码零 `#if`。** 早期草案是"G1/G2/G3 三份 cpp"，现在取消：三份文件等于公共逻辑维护三遍，而真正的差异其实只有几处（`WidgetTree` 归属、变量表怎么建、Slot/Brush 类型）。收敛成：

```
Plugins/TSX2UMG/Source/TSX2UMG/
  Public/TSX2UMGCompat.h      // 语义接口（CreateAsset/AddWidget/SetSlot/MarkVariable/CommitAndSave）
  Public/TSX2UMGRunner.h
  Private/TSX2UMGCompat.inl   // 唯一允许出现 UE_VERSION_* 的地方，逐处带版本区间注释
  Private/TSX2UMGBuilder.cpp  // 递归建树，调 Compat，无版本分支
  Private/TSX2UMGImporter.cpp // 纹理/字体导入 + 属性后处理
  Private/TSX2UMGReport.cpp   // manifest / 指纹 / 增量
  Private/TSX2UMGCommandlet.cpp
  Private/TSX2UMGShot.cpp     // FWidgetRenderer 截图（10.4 通道 B）
  Private/TSX2UMGMenu.cpp     // Tools 菜单
```

规矩：每处条件编译必须写成"区间 + 原因 + 对应引擎文件:行号"三行注释，评审只审这一个文件；业务文件里出现任何 `UE_VERSION_*` 都算缺陷。

**排期：5.7 先验收，再逐版本加条件块。** 5.7 通过 golden page 后，再动 G2 那支（`WidgetTree` 在 `BaseWidgetBlueprint.h`、变量要手工建 `FBPVariableDescription`），最后 5.9 forward-compat。**G1（4.27）已于 2026-11-28 适配并通过 `check → bake → shot/shot-web` 闭环**，现为日常开发目标版本。**未适配的版本必须编译期 `#error` 明确报出**，不允许"编过了但产坏资产"；运行期 report 里也要标 `engine: 5.x.y (unverified)`。

| 代 | 版本 | 关键差异（已核实/待核实） |
|---|---|---|
| G1 | 4.27（**已适配，2026-11-28 在 4.27.2 上验收**） | `WidgetTree` 已由 `UBaseWidgetBlueprint` 持有（`BaseWidgetBlueprint.h`），与 5.x 同写法；无 `WidgetVariableNameToGuidMap` / `bCanCallInitializedWithoutPlayerContext`；`UImage::GetBrush` / `UTextBlock::GetFont` / `UTexture::GetPlatformData` 均不存在（是公有 UPROPERTY）；无 `ConvertFLinearColorsToFColorSRGB`、`PNGCompressImageArray`、`FAssetCompilingManager`、`BlockOnAnyAsyncBuild`、`FText::AsLocalizable_Advanced`；`UPackage::SavePackage` 仍是 9 参数旧签名；编辑器 exe 叫 `UE4Editor-Cmd.exe` |
| G2 | 5.0 – 5.6 | `WidgetTree` 搬进 `UnrealEd/BaseWidgetBlueprint.h`（**已在 5.0 核实**）；`WidgetBlueprint.h` 不再持有变量表；`OnVariableAdded` 尚未出现，变量要手工建 `FBPVariableDescription` |
| G3 | 5.7 – 5.9 | 5.7 起有 `OnVariableAdded(const FName&)` + `WidgetVariableNameToGuidMap`（**已核实**）；5.7+ 要求 `can_call_initialized_without_player_context = true` |

- `TSX2UMG.Build.cs` 用 `ENGINE_MAJOR_VERSION` / `ENGINE_MINOR_VERSION` 条件块拼模块依赖（`UMG` `UMGEditor` `UnrealEd` `AssetTools` `Kismet` `KismetCompiler` `BlueprintGraph` `Slate` `SlateCore` `Json` `JsonUtilities` `EditorScriptingUtilities`）——这是唯一允许按版本切依赖的地方，且只影响链接，不影响语义。
- 版本矩阵 CI：每个目标版本"编译插件 + 跑同一个 golden 页面 + 结构 diff"，4.27/5.0/5.7/5.8 必过，5.9 跟随发布。

### 3.4 执行入口（纯 C++）

```
# 4.27
UE4Editor-Cmd.exe Host/Host.uproject -run=TSX2UMG -unattended -nosplash
  -Ir="build/umg/MainMenu.json" -Assets="build/umg/assets.manifest.json"
  -Out="/Game/Generated/UI" -Report="build/umg/bake-report.json"

# 5.x
UnrealEditor-Cmd.exe Host/Host.uproject -run=TSX2UMG -unattended -nosplash <同上参数>
```

- 参数由 `UCommandlet::Main(const FString& Params)` 解析（`FParse::Value`），返回值即进程退出码：`0` 成功、`2` 模板/资产校验失败、`3` 烘焙失败；
- 编辑器内：Tools → `TSX2UMG` 面板，跑同一个 Core，输出同样的 report（本地调样式时不用开命令行）；
- 无头注意：`-unattended` 下任何会弹 Slate 对话框的路径（`CreateAsset` 的命名冲突提示、导入器的替换确认）都必须提前用参数/标志关掉，否则 CI 会挂。

**`-Out` 的输出根目录**：默认 `/Game/Generated/UI`，可用 `-Out="..."` 覆盖（CLI 侧对应 `tsx2umg bake --out=...`，编辑器面板是一个目录选择框）。约定如下：

| 规则 | 说明 |
|---|---|
| 页面子目录 | 资产落在 `<Out>/<PageName>/`，如 `/Game/CustomUI/MainMenu/WBP_MainMenu`——`Out` 换掉后整棵子树跟着走，页面内引用全部用**同一根目录下的相对资产名**，不写死绝对路径 |
| 参数校验 | 必须是 `/Game/` 开头的合法长包名（不是 `/Script/`、`/Engine/`、`/Temp/`），否则 `code 2` |
| manifest | `bake-manifest.json` 记录本次 `outRoot`；若与上次不同，不做增量、按全量重建处理（避免指纹错配） |
| 覆盖保护 | 扫描范围跟着 `Out` 走，不是写死默认目录；换根目录等于换一块"生成区"，互不影响 |
| 生成区只读约定 | 无论 `Out` 指到哪，该目录仍视为生成区：被手改且指纹不匹配时默认拒绝覆盖（`-Force` 越过） |

默认值放在一个地方（`TSX2UMGConfig` 的 `DefaultOutRoot = "/Game/Generated/UI"`），Commandlet / 菜单 / 未来的 CI 配置都从这个常量取，避免三处各写一个默认值。

### 3.5 命名：统一用 `TSX2UMG`（附各层命名规则）

采纳 `tsx2umg` 作为整条产线的名字：插件目录 `Plugins/TSX2UMG`、模块 `TSX2UMG`、Commandlet `-run=TSX2UMG`、CLI 命令 `tsx2umg`、Node workspace `tsx2umg/`。好处是**全链路一个名字**，文档、命令、目录、`.uplugin` 都对得上，团队只需要记一个词。

需要写清一件事，避免后人对代码产生误解：

| 层 | 名字 | 输入 | 输出 |
|---|---|---|---|
| 作者层 | `.umg.tsx` | 人手写 | TSX 源码 |
| 编译层（Node） | `tsx2umg build` | TSX + assets | `umg-ir/1` JSON + manifest |
| 烘焙层（UE 插件） | `TSX2UMG` | **IR JSON** | `WBP_*.uasset` + `T_*.uasset` / `F_*.uasset` |

也就是说：**插件名字里有 TSX，但它解析的是 IR，不解析 TSX**（C++ 里做 TSX 解析得不偿失，Node 侧的 TS 解析器才是正解）。所以插件内部的文件命名刻意不带 TSX：

- `TSX2UMGCompat.h`（对外语义接口，唯一允许出现版本宏的地方）
- `FTSX2UMGRunner`（Core，读 IR 串流程）
- `TSX2UMGBuilder.cpp` / `TSX2UMGImporter.cpp` / `TSX2UMGReport.cpp`
- `UTSX2UMGCommandlet`、`FTSX2UMGMenu`

如果以后加了 Vue SFC 外壳或可视化编辑器（都只产出 IR），这个名字依然成立——因为"2UMG"描述的是这一层的职责，"TSX"描述的是当前主入口，CLI 侧改名比插件侧改名便宜得多。

---

## 4. 作者层语法：定稿用 TSX（`.umg.tsx`），不做 Vue SFC

### 4.1 结论与理由

**用 TSX 作为唯一作者层语法。** 不是因为它"更现代"，而是因为这份模板的核心任务不是"长得像网页"，而是**在写的时候就能证明"能被烘焙成 UMG"**——这件事只有类型系统能低成本做到。

| 维度 | Vue SFC（`.uvue`） | TSX（`.umg.tsx`） | 判定 |
|---|---|---|---|
| 规范怎么强制 | 标签/属性白名单只能靠自写 lint 规则，规则和类型是两套漂移的东西 | `JSX.IntrinsicElements` = 标签白名单，每个标签 props 就是类型；写错标签/属性/枚举值 = **编译错误** | TSX 胜 |
| 依赖 | 需要 `@vue/compiler-sfc`，且要自己适配 Vue 指令语义 | 只需要 `typescript` 的解析器；`jsx: "react-jsx"` + 自建 `h()`，**没有 React、没有运行时** | TSX 胜 |
| layout 归属规则的表达 | `class` / `:style` 的肌肉记忆与"padding 属于父 Slot"直接冲突，越熟越容易写错 | Slot 属性从父组件显式传下去（`<VBox><Button slot={{padding:8}}/></VBox>`），规则写在类型里，写错就红 | TSX 胜 |
| "看起来支持其实不支持" | `v-model`、`ref`、响应式、scoped slot、`<transition>` 都会被误以为能用 | 表达式可以被工具约束到字面量/常量/主题 token，越界就报错 | TSX 胜 |
| 列表/条件 | `v-for` / `v-if` 直观 | 用数组 `{items.map(...)}` + 三元，同样直观，且天然是"编译期常量集合" | 平 |
| 前端同学上手 | 更熟（仓库已有 Vue 3 前端） | 需适应"JSX 但不是 React" | Vue 略胜 |
| 与 WBP 复用的心智 | Vue 组件是编译期内联，和"一个 WBP 一个资产"不是一回事 | 同样不是一回事，但可以用显式标签区分（`<WBP ref="WBP_Item" />` vs `<Slot>` 内联） | 平 |

唯一让 Vue 得分的是"熟悉度"，但它换来的是两套规范（lint + 运行时语义），而这类产线最贵的失败模式恰恰是"写的时候没报错、烘焙出来不对"。所以选类型。

> 若之后前端同学强烈要求 Vue 写法，正确做法是加一个"Vue 语法 → 同一份 IR"的**外壳编译**（M3 之后评估），而不是把 Vue 语义引进模板。IR 是唯一契约，外壳随便加。

### 4.2 语法示例（受限 TSX）

```tsx
// ui-src/pages/main-menu.umg.tsx
import { Canvas, VBox, Btn, Text, Img, theme } from "tsx2umg";

export default (
  <Canvas design={[1920, 1080]}>
    <Img
      name="Img_Bg"
      slot={{ anchors: "stretch", z: 0 }}
      brush={{ image: "T_MainBg", drawAs: "box", margin: [0.125, 0.125, 0.125, 0.125] }}
    />
    <VBox name="VBox_Menu" slot={{ anchors: "center", autoSize: true, padding: 24 }}>
      <Text
        name="Txt_Title"
        k="MainMenu.Title"        /* 本地化 key，烘成 NSLOCTEXT */
        default="开始游戏"
        style={{ font: theme.font.title, size: 42, color: theme.color.gold, justify: "center" }}
      />
      <Btn name="Btn_Start" slot={{ padding: [8, 8, 8, 8] }} style={theme.btn.primary} />
    </VBox>
  </Canvas>
);
```

约束（由类型 + 编译期检查共同保证）：

- `slot` 只能出现在**父容器允许的类型**里（`VBox` 的子节点只接受 `BoxSlot`，`Canvas` 的子节点只接受 `CanvasSlot`）；写错容器就编译不过；
- `style` 只接受 token 或字面量，**不接受任意表达式**（不允许 `style={{ color: getColor() }}`）；
- `design` 只出现在根节点上；
- 禁止 `<div>`、禁止 `class`、禁止 `margin`（这些根本不在类型里，写了直接报错）。

### 4.3 标签白名单（= 类型里可用的 JSX 标签）

**标签一律小写**（§10.2.1 实测：大写会被 TS 当成组件引用而绕过 `JSX.IntrinsicElements`）。唯一同源表是 `tools/tsx2umg/src/jsx-runtime.ts` 的 `TAG_TO_TYPE`，C++ 侧 `TSX2UMGBuilder::ResolveWidgetClass` 必须与它逐项对应，缺一个就报 `E_IR_SCHEMA`。

已落地（2026-11-28，`examples/controls-gallery.umg.tsx` 逐项出图验收）：

| 标签 | 目标类 | 子控件 | slot 类型 | 专属 props（`control`） |
|---|---|---|---|---|
| `<canvas>` | `UCanvasPanel` | 多 | `CanvasPanelSlot`：`anchors/offsets/alignment/autoSize/z` | — |
| `<vbox>` `<hbox>` | `UVerticalBox` / `UHorizontalBox` | 多 | Box：`padding/hAlign/vAlign/size/fillWeight` | — |
| `<overlay>` | `UOverlay` | 多 | Overlay：`padding/hAlign/vAlign` | — |
| `<grid>` | `UGridPanel` | 多 | Grid：`row/column/layer/rowSpan/columnSpan` + padding/align | — |
| `<uniformgrid>` | `UUniformGridPanel` | 多 | UniformGrid：`row/column` + align | `slotPadding/minSlotWidth/minSlotHeight` |
| `<wrap>` | `UWrapBox` | 多 | Wrap：`fill/fillSpanWhenLessThan` + padding/align | `innerPadding` |
| `<scroll>` | `UScrollBox` | 1 | ScrollBox：`padding/hAlign/vAlign` | `orientation` |
| `<switcher>` | `UWidgetSwitcher` | 多 | Switcher：`padding/hAlign/vAlign` | `index` |
| `<sizebox>` | `USizeBox` | 1 | SizeBox：`padding/hAlign/vAlign` | `width/height/minWidth/minHeight` |
| `<scalebox>` | `UScaleBox` | 1 | ScaleBox：`padding/hAlign/vAlign` | `stretch/userScale` |
| `<border>` | `UBorder` | 1 | Border：`padding/hAlign/vAlign` | `padding/hAlign/vAlign`（Border 自身） |
| `<button>` | `UButton` | 1 | Button：`padding/hAlign/vAlign` | — |
| `<checkbox>` | `UCheckBox` | 1（标签文本） | CheckBox：`padding/hAlign/vAlign` | `checked` |
| `<slider>` | `USlider` | — | — | `value/min/max` |
| `<spinbox>` | `USpinBox` | — | — | `value/min/max/fractionalDigits` |
| `<progress>` | `UProgressBar` | — | — | `percent/fillColor/trackColor` |
| `<image>` | `UImage` | — | — | `src/drawAs/margin` |
| `<text>` | `UTextBlock` | — | — | `text/textKey/ns/size/font/typeface/justify` |
| `<richtext>` | `URichTextBlock` | — | — | `text/size/justify`，**必须给 `font`** |
| `<wbp>` | 已烘的子 WBP 类 | 0 | 父容器的普通 slot | `ref`（**只此一个**，见 §4.6） |
| `<spacer>` | `USpacer` | — | — | — |

三条实测得出的硬约束：

1. **`<richtext>` 必须带 `font`**。`URichTextBlock` 没有 Slate 兜底字体：不带字体时每个字符渲染成一个"缺字方块"，而且它不接受 `<red>` 这类内联标记（那需要 `TextStyleSet` DataTable，属 C 档）。
2. **内容控件只有 1 个 slot**：`button/border/sizebox/scalebox/scroll/checkbox` 都是 `UContentWidget`（`ScrollBox` 也是单 slot），多给一个子控件直接 `E_IR_SCHEMA`。
3. **slot 字段按父控件校验**：`grid` 只认 `row/column/layer/rowSpan/columnSpan`，`uniformgrid` 不认 `padding`，`wrap` 多认 `fill/fillSpanWhenLessThan`，写错就是 `E_IR_SLOT`（Node 侧 `check.ts` 与 C++ 侧 `ApplySlot` 各报一次，同一套键表）。

未进白名单（C/D 档，理由见 §12.1）：`<input>`（`UEditableTextBox`，焦点/输入法要单测）、`<list>`/`<tile>`/`<tree>`（`EntryWidgetClass` 必须先有子 WBP）、`<combo>`（需要 options 数组）、`<retainer>`/`<blur>`（需要材质）、`NativeWidgetHost`/`Viewport`/`WidgetComponent`（作者层不该出现）。

样式/布局按**归属**分三组，在 TSX 里对应三种 props（编译期分别落到不同对象，这是对齐 UMG 的关键）：

| 组 | 落到哪 | 属性 | TSX 里长什么样 |
|---|---|---|---|
| `slot` | 父容器 Slot（`UCanvasPanelSlot` / `UBoxSlot` / `UOverlaySlot`） | `anchors` `offsets` `align` `padding` `size` `z` | `<Text slot={{ ... }} />` |
| `style` | 控件自身属性 | `color` `font` `size` `brush` `brushHover` `opacity` | `<Text style={{ ... }} />` |
| `bind` | 生成时只做"标记"，不生成逻辑 | `name`（稳定性要求，见 §7.3） | `<Btn name="Btn_Start" />` |

"不支持"的东西不是靠 lint 才拦，而是**类型里根本没有**：`class` / `margin` / `boxShadow` / `gradient` / `filter` / `clipPath` / `position` / `<div>` 都不存在，写了就是编译错误。阴影在美术侧直接烘进图片（方案里就这么写，不假装支持）。

### 4.4 布局语义：IR 说"绝对边"，UMG 说"尺寸"（2026-11-28 实测修正）

这一组问题是同一类：IR 与 Web 预览用的是 CSS 那套"绝对边"坐标，UMG 的 slot 不是。三个坑都是**内容控件会 shrink-wrap 时才被掩盖**，一旦有一处要"填满 slot"就暴露（子 WBP 一挂立刻全露）。

1. **`UCanvasPanelSlot` 的 `Offsets.Right/Bottom` 不是右下边，而是宽高**。`UCanvasPanelSlot::SetSize` 写的正是 `Offsets.Right = Size.X`、`Offsets.Bottom = Size.Y`；只有**被拉伸的轴**（anchors min≠max）才是相对两个锚点的 margin。烘焙器因此必须按轴换算：非拉伸轴写 `right-left` / `bottom-top`，拉伸轴原样写。原样透传的症状是每个 canvas 子控件都比设计大出一个自己的 left/top 偏移——`Host_StatCard` 槽给 560×260，实测出来 640×436。
2. **`GridPanel`/`UniformGridPanel` 的轨道按内容定尺寸**，不是均分。Web 侧曾用 `repeat(N, minmax(0,1fr))` 把轨道拉平，看着比 UMG 好看但不是 UMG 行为；现在改成 `repeat(N, auto)` + `justify/align-content:start`，并且格子里的方块要显式给 `<sizebox width height>`（否则内容尺寸就是格子尺寸）。
3. **`Border` 的内容对齐挂在 Border 自己身上**（`UBorderSlot` 的 `HorizontalAlignment`/`VerticalAlignment` 来自 `UBorder` 的 `hAlign/vAlign`），不是子控件的 slot。所以预览里"内容控件"的 shrink-wrap 要读**父控件的 control**，不能只读子控件 slot：非 `fill` 对齐时子项 `width:max-content`。这条同时解释了历史上"按钮按内容宽 / 进度条不撑满"的偏差。

配套的两条尺寸规则：

- **`<sizebox>` 的 `width/height` 只是"期望尺寸"**：父容器是 `Fill` 时会被拉宽（`<vbox>` 子项要写 `slot={{ align: 'start' }}` 才能保持 520），`vbox` 的竖直轴是 `Auto` 所以 height 生效。想卡死宽高就同时给 width/height 并且别让父容器 Fill。
- **`<scroll>` 没有高度就 0 高**：它不自己报期望高度，必须外层 `<sizebox height>` 收口（画廊里 `Size_Scroll = 150` 只露 4 行），预览侧对应 `flex:1 1 0;min-height:0`。

### 4.5 字体：point 不是像素；默认皮肤要统一（同轮实测）

- **`FSlateFontInfo::Size` 是 point**，Slate 按 96dpi 渲染 → 1 point = 4/3 px。IR 与预览里的 `size` 是**设计像素**，所以 C++ 侧必须 `round(px * 0.75)`；导入 `UFont` 的分支与 `FCoreStyle` 兜底同样写 point（18）。这一条解释了历次"同一个 72 号标题 Web 340px、UMG 455px"的根因，之前被当成"字体度量差"。
- **默认皮肤不继承引擎**：`UProgressBar` 的 `FProgressBarStyle` 在 4.27 与 5.x 皮肤不同（4.27 浅灰轨道 + 填充再乘一层自带渐变），会让烘焙结果随版本漂移。烘焙器现在把 `BackgroundImage`/`FillImage` 都换成 flat brush：轨道 = `trackColor`（默认 `#2A2A33`）、填充 = 白 + `FillColorAndOpacity`，条高沿用引擎 marquee 图的 12px。
- **按钮同理**：`UButton::SetBackgroundColor` 只是**乘数**，引擎默认按钮刷子是一张浅色渐变图 → 每个按钮都比设计色暗约 0.75 倍（实测烘焙 `34,83,173` vs 设计 `#2D6CDF = 45,108,223`）。现在整份 `FButtonStyle` 换成 flat brush（Normal = 设计色、Hovered +12% 白、Pressed −15% 黑、Disabled 40% 透明度），实测 `46,108,223`（≤1/255）。
- **`checkbox` / `slider` / `spinbox` 也统一成 flat 皮肤**（2026-11-28 收口，`TSX2UMGBuilder::ApplyFlatSkin`）：三者的引擎皮肤在 4.27 与 5.x 不一样，IR 也够不到，Web 端更是画不出。现在两端钉死同一份规格 —— checkbox 是 22×22 实心方块、只靠颜色区分勾选（`#3A3A44` / `#6FB3FF`，勾形要贴图，不引素材就不画）；slider 是 6px 轨道 `#3A3A44` + 18×18 方形手柄 `#F2F2F5`，**没有"已填充"段**（`FSliderStyle` 只有 bar 与 thumb，预览也就不画，否则两边必然差一块）；spinbox 只换背景（`#2A2A33`），箭头仍是引擎字形，内层可编辑文本框保留自身皮肤（这就是它残差偏大的原因）。tint 一律走 `FLinearColor(FColor)`（sRGB→线性），直接写浮点三元组会把 `#3A3A44` 画成中灰。`controls-gallery` 因此 `6.74·6.98% → 6.09·6.61%`（该卡片区域 `7.90·7.31% → 6.45·6.21%`），两引擎同为 6.1 左右。

### 4.6 子 WBP：`<wbp ref="Card" />`

**契约（v1 落地版）**

| 项 | 规则 |
|---|---|
| 组件页放哪 | `tools/tsx2umg/examples/components/<slug>.umg.tsx`，且必须 `component: true` |
| 烘焙成什么 | `/Game/Generated/UI/Components/WBP_<Name>`，类路径带 `_C`（否则拿到 `UWidgetBlueprint` 而不是 `UClass`） |
| 引用写法 | `<wbp ref="Card" />`；`ref` 必须是裸标识符，**禁写资产路径** |
| 子控件 / props | 禁 `children`（NamedSlot 由运行时填）、禁 `text/brush/control`；实例参数见 §4.6.1 |
| 顺序 | `planComponents` DFS 后序，依赖先烘；缺失 `E_IR_REF`，成环 `E_IR_REF component cycle: A -> B -> A` |
| 预览 | 组件子树按实例 rect 内联渲染（缺组件画虚线红框） |

**它没有期望尺寸**——这是最容易踩的一条。子 WBP 的内容是一张 canvas，填满父容器给它的 rect；而"内容尺寸"是 0。所以：

- ✅ 能给的：`<canvas>` 槽、`<overlay>`、`<border>`、`<scrollbox>`（这些 slot 是 Fill，会把 rect 交下去），以及 **`<sizebox width height>` 包裹**。
- ❌ 不能直挂：`<vbox>` `<hbox>` `<wrap>` `<grid>` `<uniformgrid>` —— 这些按子项**期望尺寸**排布，实例会变成 0×0，里面的东西全叠在原点（`check.ts` 直接报 `E_IR_REF`，实测 `StatPair` 里 hbox 内两个实例就是这么叠起来的）。

组件页的 `design` 尺寸是它自己的画布尺寸（百分比锚点按它解析），所以**尽量与放置时的槽尺寸一致**；不一致时内容不会缩放，只会溢出或留白。

#### 4.6.1 实例 props：变体烘焙，不是运行时变量

`<wbp ref="Card" props={{ Title: { text: 'Hi' }, Value: { color: '#6FB3FFFF' } }} />`

**为什么不用 `FBPVariableDescription`**：那是"实例上有变量、运行时由蓝图图表 SetText/SetTint 应用"的机制。本产线是**离线烘焙**，页面本身不产出任何图表（`bake` 只把 IR 写成 WBP 的 widget tree，`vars=0`），所以实例上的变量存在也不会被执行——加一组没人读的变量只会多一份契约。同理也不能指望 `NamedSlot` 填内容。

**实际做法（变体烘焙）**：

| 步骤 | 行为 |
|---|---|
| 1 | `expandVariants(ir, registry)` 在 `preparePage` 里、`planComponents` 之前跑，遍历 IR 找带 `props` 的 `UserWidgetRef` |
| 2 | 取组件 IR 的**深拷贝**，按 `props` 逐个找同名子控件，`text` 覆盖 `text.default`（仅 `TextBlock`/`RichTextBlock`）、`color` 覆盖 `style.color` |
| 3 | 变体名 = `<ref>__<hash>`，hash 是**规范化 props JSON 的 FNV-1a 取 6 位十六进制**；props 完全相同的两个实例落到同一个变体 |
| 4 | 变体作为普通条目塞进 `registry.byName`，于是 DAG 遍历、预览内联、`bake` 全都照常走，**C++ 侧零改动** |
| 5 | 实例节点上的 `props` 在改写后删除，IR 里只留 `ref: "Card__a1b2c3"`——IR 因此永远只描述一个已存在的组件 |

产物是 `/Game/Generated/UI/Components/WBP_Card__a1b2c3`，与基础 `WBP_Card` 是两个独立资产；变体**不**依赖基础组件（它抄了整棵树），所以只被变体引用时基础组件不必烘。

约束：`props` 的键必须是组件内的控件名（`E_IR_REF` 报"target is not a widget name in that component"）；`text` 只能落在文本控件上（`E_IR_SCHEMA`）；`color` 必须 `#RRGGBB(AA)`；其余键一律 `E_IR_SCHEMA`（`check.ts` 先拦，烘焙前就能看到）。`expandVariants` 必须在 IR 副本上改写——`toIr` 返回的节点对象与页面模块的 JSX 树共享引用，原地改会让 `check`→`preview`→`bake` 同进程后续调用拿到已改写过的 ref。

验收现场：`component-host` 第 4 组三张卡——左连基础组件，右两张带同一份 props（文本 `12.4k` + 标签改字改色），4.27 / 5.7 两通道出图一致，变体只烘一次。

---

## 5. IR：只是构建中间物

结构上与早期版本一致（`slot` / `widget` / `brush` / `names`），但语义降级为"给烘焙器和预览器同时读的一份 JSON"：

```jsonc
{
  "schema": "umg-ir/1",
  "name": "MainMenu",                       // → 资产名 WBP_MainMenu
  "design": [1920, 1080],
  "root": {
    "type": "CanvasPanel", "name": "Root",
    "children": [{
      "slot": { "anchors": [0,0,1,1], "offsets": [0,0,0,0], "z": 0 },
      "widget": { "type": "Image", "name": "Img_Bg",
                  "brush": { "image": "T_MainBg", "drawAs": "box", "margin": [0.125,0.125,0.125,0.125] } }
    }, {
      "slot": { "anchors": [0.5,0.5], "alignment": [0.5,0.5], "autoSize": true },
      "widget": { "type": "VerticalBox", "name": "VBox_Menu" }
    }]
  },
  "texts": [ { "key": "MainMenu.Title", "text": "开始游戏" } ]
}
```

两条对烘焙很重要的补充：

- **`name` 即 UE 里的对象名**，必须全局唯一且编译期固定（用 `类型前缀_语义` 命名，如 `Img_Bg`、`Btn_Start`）。生成后外部靠 `GetWidgetFromName("Btn_Start")` 找到它，改名等于改接口，lint 要把"改名"当破坏性变更报警。
- **文本走本地化 key**，烘焙时写成 `NSLOCTEXT("UMGGen","MainMenu.Title","开始游戏")`，这样生成资产天然能进本地化采集，而不是一堆裸字符串。

### 5.1 IR 字段定义（`umg-ir/1` 最小集，M0 即按此实现）

> 原则：**IR 只描述 UMG 能表达的东西**，不做"CSS 的超集"。任何 UMG 做不到的属性，在 TSX 层就不给入口（§4.3 白名单），而不是在 IR 里留一个烘焙器忽略的字段。

顶层：

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `schema` | string | 是 | 固定 `"umg-ir/1"`；不匹配直接 `E_IR_SCHEMA` |
| `name` | string | 是 | 页面名，`^[A-Za-z][A-Za-z0-9_]*$`；产物 `WBP_<name>` |
| `design` | [int,int] | 是 | 设计分辨率（预览与截图基准） |
| `root` | Node | 是 | 必须是容器类型（`CanvasPanel`/`Overlay` 之一） |
| `assets` | object | 否 | 引用 `umg-assets/1` manifest 里的逻辑名（见 §8.4）；烘焙器只认名字，不认路径 |
| `texts` | array | 否 | `{key, default}`；节点里 `text.key` 必须能在这里找到 |

节点 `Node`：

| 字段 | 说明 |
|---|---|
| `type` | `CanvasPanel` / `VerticalBox` / `HorizontalBox` / `Overlay` / `SizeBox` / `Image` / `TextBlock` / `Button` / `Spacer` |
| `name` | UE 对象名，全局唯一，`^[A-Za-z][A-Za-z0-9_]*$`；重复即 `E_IR_NAME` |
| `slot` | 由父容器类型决定（见下表），根节点无 slot |
| `style` | 通用样式：`color`(`#RRGGBB`/`#RRGGBBAA`)、`opacity`(0–1)、`padding`([t,r,b,l])、`visible` |
| `brush` | 仅 `Image`/`Button`：`{image, drawAs:"image"|"box"|"border", margin:[t,r,b,l], tint, size:[w,h]}`。`margin` 是**纹理比例（0–1）**，不是像素 |
| `text` | 仅 `TextBlock`：`{key, default, size, typeface:"Regular"|"Bold"|"Italic"|"Light", color, justify:"left"|"center"|"right", lineHeight?, wrapWidth?}` |
| `children` | 容器才有；`Button` 只允许 0 或 1 个 |

Slot 归属（**写错父容器 = 编译失败，不是忽略**）：

| 父容器 | slot 字段 | 映射到 |
|---|---|---|
| `CanvasPanel` | `anchors:[x,y,x,y]`、`offsets:[l,t,r,b]`、`alignment:[x,y]`、`autoSize:bool`、`z:int` | `UCanvasPanelSlot`（`SetLayout(FAnchorData)` 一次设完，`z` 单独 `SetZOrder`） |
| `VerticalBox` / `HorizontalBox` | `padding:[t,r,b,l]`、`align:"fill"|"start"|"center"|"end"`、`size:"auto"|"fill"`、`fillWeight:number` | `UVBoxSlot`/`UHSlot`（`SetPadding`/`SetHorizontalAlignment`/`SetSize`） |
| `Overlay` | `padding:[t,r,b,l]`、`hAlign`、`vAlign` | `UOverlaySlot` |
| `SizeBox` | `widthOverride`、`heightOverride`、`minDesiredWidth/Height`、`maxDesiredWidth/Height`（0 表示不限） | `USizeBoxSlot` + 控件自身属性 |
| `Button` | 无 slot（单子节点占满） | `UButtonSlot` 默认 `Fill` |

坐标统一用**像素**（相对父容器左上角），不用百分比；百分比/`vw` 这类在 TSX 层就不存在。`design` 只用于预览与截图基准，不影响烘焙数值（UMG 用 anchors 自适应，见 §7.2）。

`z` 只对 `CanvasPanel` 有意义；同值时的顺序由 children 数组顺序决定（后者在上）。

以上字段之外一律视为非法：烘焙器遇到未知 `type`、未知 `style` 键、slot 字段与父容器不匹配，都返回 `E_IR_SCHEMA` 并指出 `nodePath`（如 `Root/children[2]/widget`），不静默忽略。

---

## 6. Web 预览器（作者侧，不进包体）

保留早期方案的理由不变：**预览不能拿 CSS 近似 Slate**，否则"预览准不准"没法收敛。做法是自建小布局内核（Canvas/Box/Overlay/SizeBox 的 Slot 算法 + 文本度量 + DPI 曲线），按计算出的绝对矩形用 Canvas 2D 画。

它现在的定位更明确：**烘焙之前的快速视觉迭代工具**，以及 `tsx2umg verify` 的对照基准。它不参与产线交付，也不会被打进游戏。

### 6.1 已落地的实现：DOM 版，而不是 Canvas 2D 版

实际实现改成了"IR → 静态 HTML"，理由有三条：

1. Slate 布局本来就把绝对矩形算完之后再画，DOM 用 `position:absolute` + `calc()` 就能表达同一套 Canvas Slot 语义，代价远低于自己写一个 Canvas 2D 布局内核。
2. 浏览器自己是唯一的排版真值来源：文本度量、换行、字体回退不需要我们复刻。
3. 预览要能被截图工具直接消费（`src/shot-web.ts` 用 headless Edge 出 PNG），HTML 天然支持；Canvas 2D 还要额外处理 DPI 与缩放。

代价必须写在明面上：**DOM 版只保证"结构 / 间距 / 锚点 / 文案 / 资产位置"对齐，不保证像素级一致**。它刻意做得很"笨"（每个标签一种 flex/grid 写法，不做任何智能推断），因为越聪明越容易在预览里掩盖真实的烘焙缺陷。像素真值仍然只有通道 B。

两个已经踩过、只在 DOM 版存在的坑，记下来免得重犯：

- Canvas Slot 的点锚点（`MinX == MaxX`）不能按 `(MaxX-MinX)*100% - (left+right)` 算宽高，那样宽度恒为 0；Slate 的语义是两个 offset 就是两条边，宽高应为 `right - left` / `bottom - top`。
- 内联 `style="..."` 里不能出现双引号（`font-family:"Segoe UI"` 会把属性截断，后面的 `font-size` 整条失效，表现为"字全变成 16px"）。字体栈统一走 CSS 变量。


---

## 7. 烘焙器设计（核心）

### 7.1 执行顺序（顺序很关键）

```
1. 读 IR + assets.manifest.json
2. 依赖校验：所有 brush/font 引用的资产是否都已在清单里
3. 导入资产（Texture / Font），拿到最终对象路径          ← 必须先于建控件
4. 建 WBP 资产（Compat::CreateAsset）
5. 递归 ConstructWidget → 设属性 → AddChild → 设 Slot
6. 逐个 Compat::MarkVariable，让需要外部交互的控件成为可引用变量
7. MarkBlueprintAsStructurallyModified → CompileBlueprint
8. 清理旧的多余节点（重生成时删除 IR 里已不存在的控件）
9. Compat::SaveAsset（内部走 `UEditorAssetLibrary`，不碰 `UPackage::SavePackage`）
10. 写 bake-report.json（新增/修改/删除/警告）
```

**执行顺序的理由**：第 3 步先行是因为 `UImage::SetBrush` 要填 `FSlateBrush::ImageSize` 与 `ResourceObject`，依赖纹理已存在；顺序错了会得到空白图。第 5 步递归时**父先于子**，控件名由 IR 直接给定（不再"先建无名再改名"），重跑时靠同名复用实现幂等。

全部步骤由一个 Core 类（`FTSX2UMGRunner`）串起来，Commandlet 与编辑器菜单只是两个入口；资产层（导入/保存）走 `TSX2UMGImporter`，建树走 `TSX2UMGBuilder`，两边都不含版本宏——版本差异只在 `TSX2UMGCompat` 里。

### 7.2 参数映射（易错点清单）

| IR | UE API | 坑 |
|---|---|---|
| `anchors` / `offsets` / `alignment` / `autoSize` | `UCanvasPanelSlot::SetLayout(FAnchorData)`（5.7 已核实；`FAnchorData` 装齐 Offsets/Anchors/Alignment/bAutoSize） | 必须先 `AddChild` 拿到 Slot 再设值；`autoSize=true` 时 offsets 会被忽略；`ZOrder` 单独 `SetZOrder` |
| `size: fill` | `UBoxSlot::SetSize(FSlateChildSize(ESlateSizeRule::Fill))` | `Fill` 的 `Value`（权重）与 CSS `flex-grow` 不是一回事，默认 1 |
| `padding` | Slot 的 `Padding`（`FMargin`） | 属于父 Slot，不是子控件 |
| `brush` | `FSlateBrush`（`ImageSize`、`Margin` 九宫格、`TintColor`、`DrawAs`） | 九宫格靠 brush `Margin`，**不是**纹理导入设置；`Margin` 是**纹理比例**（0–1），写 16 会被当成 16 倍 UV 直接糊满（见 §7.2.1） |
| `font` | `FSlateFontInfo(FontObject=FontFace, Size, TypefaceFontName)` | 中文字体不要做 Offline 复合字体（字符集爆炸），用 Runtime 类型 |
| `text` | `SetText(FText)`，用 `NSLOCTEXT` 生成 | 直接 `FromString` 会丢本地化能力 |
| `enabled` | `UWidget::SetIsEnabled` | 与 `Visibility` 不等价，别混 |
| `opacity` | `SetRenderOpacity` | 容器上会整体乘算，注意叠加 |

#### 7.2.1 九宫格（`drawAs: "box"`）：margin 是纹理比例，不是像素

`FSlateBrush::Margin` 喂给 Slate 的是 UV 运算的输入，所以它是**纹理比例**：一行 64px、四角 16px 的白图，正确写法是 `[0.25, 0.25, 0.25, 0.25]`。写 `[16,16,16,16]` 会被当成 16 倍 UV，四个角直接糊满整块、中间那片乘 0 消失（烘焙不报错，成图才是证据）。实测（4.27 与 5.7 一致）：

| 写法 | 200×200 上的角 | 中间 |
|---|---|---|
| `[0.25×4]` | 16px（正好是纹理角像素） | 有填充 |
| `[16×4]` | 糊满，只剩 1px 描边 | 无 |
| `[4×4]`（原以为像素） | 21px 且随尺寸漂移 | 无 |

两条由此得出的结论：

1. **角尺寸 = 比例 × 纹理边像素，且不随控件尺寸缩放**——大卡片和小按钮用同一张 64px 图，角都是 16px。
2. **纯色不要走九宫格**：`drawAs:"box"` 时颜色走 brush tint；一个只想要圆角纯色块的场景，直接给 `<border>` 一个纯色 brush 更省，作者在 TSX 里自己选（`<border>` 纯色 / `<image drawAs="box">` 九宫格）。

Web 预览（`src/preview.ts`）按同一套语义渲染：CSS 没有"给透明底九宫格上色"的原生写法，所以颜色画成 `background-color`，九宫格画成 mask（`-webkit-mask-box-image-*`，Chromium/WebKit），切片值在渲染期按纹理像素换算（`border-image-slice` 的数字就是源图像素）。`examples/nine-slice.umg.tsx` 就是这个对照用例：一张白图 × 四种尺寸 × 四种颜色 + 一个旧拉伸对照，进 `accept` 基线且两引擎都是 **0.34/255、>8 阈值 0.70%**（对比：只有文字的 `text-probe` 是 3.12/1.96%，所以这 0.34 已经等于"角只有抗锯齿差"）。浏览器不支持 mask 的降级路径是 `border-image`（几何一致、但拿不到 tint）。

`drawAs:"border"`（中间留空、Sides 平铺）没有对应的可上色 CSS 写法，`check` 对它只报 `W_IR_SCHEMA` 警告：能烘，但 Web 预览不会一致。

### 7.3 交互：蓝图不做逻辑

生成的 WBP **不生成任何事件节点**，只做三件事：

1. 需要交互的控件 `bIsVariable = true`（`OnVariableAdded`），名字进 IR 时已固定；
2. 生成报告里列出"对外契约"：`{ asset, widget, event }` 组合（如 `Btn_Start / OnClicked`）；
3. 由业务侧（TS 或宿主蓝图）在拿到 WBP 实例后绑定：

```ts
const w = UE.WidgetBlueprintLibrary.Create<UE.UserWidget>(world, WBP_MainMenu, pc);
const btn = w.GetWidgetFromName("Btn_Start") as UE.Button;
btn.OnClicked.Add(() => startGame());
```

这样做的好处是：生成资产可以随便重生成、随便覆盖，**不会因为"里面写过逻辑"而丢东西**；业务逻辑集中在代码侧，可版本化、可 review。

### 7.4 幂等与"再生"

- 结构指纹 = IR 规范化后的哈希 + 资产哈希；指纹一致则跳过（增量烘焙）；
- 重生成时按 IR 名称对齐已有节点：同名则复用并改属性，IR 里删掉的节点连同其子节点一并移除，避免越生成越脏；
- `.uasset` 的**字节级一致性做不到**（内部 GUID、时间戳会变），所以 CI 的判定标准是**结构 diff + 截图 diff**，不是二进制比对。这点必须提前对齐预期，否则每次 CI 都会"假失败"。

### 7.5 report 与错误码（CI 与 Agent 都靠这个判断成败）

`bake-report.json` 固定结构，成功失败都写（失败时也写，否则 CI 只能靠退出码猜）：

```jsonc
{
  "schema": "tsx2umg-report/1",
  "ok": false,
  "engine": { "major": 5, "minor": 7, "patch": 4, "verified": true },
  "page": "MainMenu",
  "outRoot": "/Game/Generated/UI",
  "inputs": { "ir": "build/umg/MainMenu.json", "assets": "build/umg/assets.manifest.json" },
  "stats": { "widgets": 0, "assetsAdded": 0, "assetsReimported": 0, "assetsRemoved": 0, "durationMs": 0 },
  "contracts": [ { "asset": "WBP_MainMenu", "widget": "Btn_Start", "event": "OnClicked" } ],
  "errors": [ { "code": "E_IR_SCHEMA", "nodePath": "root/children[1]", "message": "unknown slot key 'margin' for VerticalBox" } ],
  "warnings": [ { "code": "W_IR_NON_POT_TEXTURE", "nodePath": "root/children[0]/widget", "message": "texture 300x120 is not power-of-two" } ]
}
```

错误码（`errors[].code` 是**稳定契约**，Agent 与 CI 按码分支，不看文案）：

| 码 | 触发 | 退出码 |
|---|---|---|
| `E_IR_MISSING` / `E_IR_JSON` | IR 文件不存在 / 解析失败 | 2 |
| `E_IR_SCHEMA` | 未知 `type`、未知字段、slot 与父容器不匹配、`text.key` 找不到 | 2 |
| `E_IR_NAME` | 名字不合法或重复 | 2 |
| `E_ASSET_MISSING` | brush/font 引用不在 manifest，或文件落盘不存在 | 2 |
| `E_OUT_INVALID` | `-Out` 不是 `/Game/` 下的合法长包名 | 2 |
| `E_UNSUPPORTED_VERSION` | 编译期未适配的引擎版本（运行期兜底） | 2 |
| `E_COVER_REFUSED` | 生成区资产被手改且指纹不匹配，未加 `-Force` | 3 |
| `E_BP_COMPILE` | `CompileBlueprint` 报错 | 3 |
| `E_SAVE` | 保存失败 | 3 |
| `E_INTERNAL` | 其它未归类的异常（带 `exception` 字段） | 3 |

退出码与 §3.4 一致：`0` 成功 / `2` 输入与校验失败（改 IR 或资产能修好）/ `3` 烘焙执行失败（引擎侧问题）。**`2` 与 `3` 的区分很重要**：CI 对 `2` 应该提示"作者侧修"，对 `3` 才重试或报基础设施问题。

warnings 不阻断（但也进报告）：非 2 的幂纹理、超过 2048 的图、文本可能溢出（预览度量预测宽度超出 slot 宽度）、`autoSize=true` 但给了 offsets。

---

## 8. 资产导入流水线

### 8.1 图片

- 走 `UAssetImportTask`（`Filename` / `DestinationPath` / `DestinationName` / `Automated=true` / `ReplaceExisting=true`）→ `IAssetTools::ImportAssetTasks`；
- 统一导入设置：`TextureGroup=UI`、`MipGenSettings=NoMipmaps`、`CompressionSettings=TC_UserInterface2D`、`SRGB=true`、关闭流送；
- 九宫格信息**不写进纹理设置、也不写 `.meta.json`**：它就是 TSX 里的 `brush={{ image, drawAs:"box", margin:[…] }}`，跟着 IR 一起走（`margin` 是纹理比例 0–1，见 §7.2.1），这样同一份 IR 才能同时驱动烘焙和 Web 预览；纹理资产本身只承担像素内容与导入设置；
- 命名规则：相对路径扁平化 + 类型前缀，`assets/images/btn_normal.png` → `<Out>/MainMenu/T_BtnNormal`（`Out` 默认 `/Game/Generated/UI`，可用 `-Out` 覆盖）；同图跨页面共用则提到公共目录（按哈希去重，manifest 记录归属页面）；
- 尺寸校验：非 2 的幂、超大图（>2048）在 lint 里给出警告并建议合图。

### 8.2 字体

- `*.ttf` → 两个资产：`UFontFace`（`<Name>_Face`，inline 数据）+ `UFont`（`<Name>`，`FontCacheType=Runtime`，`CompositeFont.DefaultTypeface` 里放一条名为 `Regular` 的 `FTypefaceEntry`）。`UTextBlock` 只引用 `UFont`；
- **两端同一份文件**：manifest 里 `type: "font"` 的 `src` 同时是 web 预览的 `@font-face` 源和烘焙导入源，预览注册 `asset-<Name>` 字族，IR 的 `text.font` 指向同一个 slug。字形/字宽/行高因此天然一致；
- 浏览器与 Slate 的 hinting、抗锯齿不同，**像素级不可能完全相同**，验收基准是"同字号下文本块外框尺寸与断行点一致"，不做截图 diff；
- 中文字形不要预烘焙（几万字级别的离线缓存资产会很大），Slate 按需栅格化；
- 需要固定字形集（如英文数字 HUD）时才用 Offline 模式 + 显式子集，这是唯一可控性能的场景；
- 许可：只用 SIL OFL 字体（如 Noto Sans SC / Inter），随包附 OFL 文本；体积吃紧时在作者侧做字符集子集化，并把子集输入哈希写进 manifest。

### 8.3 资源缺失 / 变更

- 资产不存在 → `code 2` 直接失败，不允许"跳过继续"（否则会产出空图 WBP，比失败更难查）；
- 资产哈希变化 → 重导入；`bake-report.json` 里记 `reimported / skipped / added / removed` 四类，便于 review diff。

### 8.4 `assets.manifest.json`（`umg-assets/1`）

IR 里只写**逻辑名**（`T_MainBg`、`F_SansCN`），路径与九宫格都在这份清单里，两边解耦：换图不用改 IR，改 IR 不用碰图。

```jsonc
{
  "schema": "umg-assets/1",
  "root": "../assets",                     // 相对 manifest 所在目录，解析成本地绝对路径
  "images": [
    { "name": "T_MainBg",  "file": "images/main_bg.png", "nineSlice": [0,0,0,0], "filter": "bilinear" },
    { "name": "T_BtnNormal","file": "images/btn_normal.png", "nineSlice": [12,12,12,12] }
  ],
  "fonts": [
    { "name": "F_SansCN", "faces": [ { "typeface": "Regular", "file": "fonts/NotoSansCN-Regular.ttf" } ] }
  ]
}
```

规则：

- `name` 只允许 `T_` / `F_` 前缀（纹理 / 字体），必须全局唯一，且**与 IR 引用名逐字一致**；
- `nineSlice: [t,r,b,l]` 允许 `0`（不切九宫）；非 0 时纹理尺寸必须大于 `t+b` / `l+r`，否则 `E_ASSET_MISSING`（这类图 100% 会被拉变形）；
- `fonts[].faces` 顺序无意义，`typeface` 就是 `FSlateFontInfo::TypefaceFontName`（`Regular` / `Bold` / `Italic` / `Light`），IR 只按名字引用，找不到对应 typeface 就报 `E_ASSET_MISSING`；
- 字体允许多文件多字重（一个 `F_SansCN` 组合体下挂 Regular/Bold 两个 face），这是 Runtime 复合字体的正常用法；
- manifest 里出现但 IR 未引用的资产：**不导入**，只在 report 里列 `assetsUnused`（避免生成区里堆孤儿纹理）。

---

## 9. 产物治理（最容易被低估的部分）

先说清一个前提：**本产线的目标是"Agent 写 `.umg.tsx` → Web 预览 → 一键烘焙成 WBP"，不存在"美术在 UE 里手调蓝图"这一环作为必需步骤。** 所以下面分成"必需"和"可选（以后真需要才开）"两块，别把可选项当成 M0 的交付内容。

### 9.1 必需：生成区

```
<Out>/<Page>/                # 生成区：默认 /Game/Generated/UI，可用 -Out 覆盖；只读，每次覆盖，禁止手改
```

- 生成区的唯一真相是 `ui-src/**/*.umg.tsx` + `assets/`，资产只是它的编译产物——和"改了 dist 会被下次 build 覆盖"是同一个道理；
- 因此规则只有一条硬要求：**任何人不要在生成区里手工改 WBP**，改了会在下次烘焙时被覆盖（指纹不匹配时默认拒绝覆盖并报错，`-Force` 才强推）。这条保护不是为了"允许手改"，而是为了让误改能被发现；
- 生成区目录放一份 `README`（说明"此目录由 tsx2umg 生成，改动请改 TSX"），并在资产 `AssetRegistryTags` / `AssetImportData` 里尽力写入源 `.umg.tsx` 路径（元数据不可靠时以 manifest 为准，别当唯一依据）；
- 现有的 `Content/UMG`（`WB_WebUMG` 那批 WebBrowser 页）**保持原样不动**，两条产线不混目录。

### 9.2 生成 WBP 与手工 WBP：完全互不相干

生成 WBP 是产物，**不建议、也不设计"在它上面改"这条路径**：改了会被下一次烘焙覆盖，而为了"改不被覆盖"去引入继承层（`_Ext` 子类），代价是把手工资产绑在生成资产的结构上——生成页一改控件树，继承就要跟着修，维护成本高于重来。

所以定论是：

- 生成 WBP 单独存在，不提供 `_Ext` 继承路线，也不要求手工 WBP 引用它；
- 确实需要手工精修（复杂动效、曲线、材质特效）的页面，**另建一个独立的手工 WBP**，与本产线无任何依赖关系；或者干脆这类页面继续走 WebBrowser（§1 的老方案）；
- 换句话说：**"机器生成的"和"人做的"是两条并列的产线，界面上一人一半互不影响**，别做混合继承。

好处是产线的边界极清晰：生成区里每个资产都能被无脑重建，一旦某个页面开始需要人工介入，它就是"离开产线"，而不是"半个在产线里"。

---

## 10. 工具链与里程碑

```bash
tsx2umg new      # 生成页面骨架（.umg.tsx + assets 目录），Agent/人从可编译的空页开始
tsx2umg check    # 纯 Node 自检：类型 + IR schema + 资产存在性 + 白名单，不碰 UE
tsx2umg dev      # 预览器 + HMR（只跑 TSX 编译，不碰 UE）
tsx2umg build    # .umg.tsx + assets → IR + manifest（纯 Node，CI 可跑）
tsx2umg bake     # 调 UE Commandlet 烘焙（需要引擎安装，支持 --out 覆盖生成根目录）
tsx2umg shot     # 无头截图：--target=web（Playwright）| umg（FWidgetRenderer 直出 PNG）
tsx2umg verify   # 三方比对（reference 截图 / web / umg）+ 指标 JSON + 差异热力图
```

| 阶段 | 范围 | 验收 |
|---|---|---|
| **M0**（2–3 天） | 只做一件事：在 5.7 上用 Commandlet 生成一个"Canvas + Image + Button + VBox"的 WBP，验证 `ConstructWidget` / Slot / 编译 / 保存整条链 | 命令行一条命令产出可打开、可 `CreateWidget` 的 WBP；同时把 G3 适配层骨架立起来 |
| **M1**（1–2 周） | TSX 编译（`h()` + 类型层）+ IR + 类型校验（Node 侧）；`TSX2UMG` 的 IR 驱动版；图片自动导入；`Canvas/Image/Text/Button/VBox` 子集 | 一条命令按模板产出 `WBP_MainMenu`；**并完成 §10.3 的 golden page：公开网页模板（Bootstrap card 面板 / Tabler 单页）在 Web 预览与烘焙 UMG 上双渲染，通过结构/几何/颜色/文本四级阈值**；再补第 2 个引擎版本（5.0 作 G2 代表）跑通 |
| **M2**（2 周） | 补齐控件与 Slot；字体链路；九宫格；本地化 key；增量与幂等；覆盖保护；版本矩阵 | 4.27 / 5.0 / 5.7 / 5.8 四版本各自编译 + 渲染同一 golden 页面通过；50 控件页烘焙 < 30s；重跑无脏节点 |
| **M3** | 动画轨道（→`UWidgetAnimation`）、组件级 WBP 复用、图集、真实业务页迁移 | 用 AdminLTE / CoreUI 里一个**完整 dashboard 卡片区**跑通 §10.2 同一套阈值；且跑完 `bake` 即可用、无需任何手工蓝图 |

工程落点：

```
tsx2umg/                        # Node 侧（TSX 编译 + 类型层 + 预览器 + CLI），独立 workspace
Plugins/TSX2UMG/  # 编辑器插件（只有编辑器模块，无 Python、无第三方依赖）
  TSX2UMG.uplugin               # Type: Editor, LoadingPhase: PostEngineInit（不写 EngineVersion）
  Source/TSX2UMG/
    TSX2UMG.Build.cs            # 唯一按版本切模块依赖的地方
    Public/TSX2UMGCompat.h      # 语义接口
    Public/TSX2UMGRunner.h
    Private/TSX2UMGCompat.inl   # 唯一允许 UE_VERSION_* 的地方
    Private/TSX2UMGBuilder.cpp  # IR → 控件树
    Private/TSX2UMGImporter.cpp # 纹理/字体导入 + 属性后处理
    Private/TSX2UMGReport.cpp   # manifest / 指纹 / 增量 / report
    Private/TSX2UMGCommandlet.cpp
    Private/TSX2UMGShot.cpp     # FWidgetRenderer 无窗口截图
    Private/TSX2UMGMenu.cpp     # Tools 菜单
```
    Private/TSX2UMGCommandlet.cpp
    Private/TSX2UMGMenu.cpp     # Tools 菜单
```

`Type: Editor` 是关键：**cook 与打包产物里不会带上这个插件**，也从物理上保证了"UE 不知道 Web"。

### 10.1 M0 / M1 的插件各自包含什么

两个阶段的差别是"只证明链路通"和"能当工具用"，文件清单如下（避免把 M1 的东西提前塞进 M0）：

**M0（2–3 天，只有 C++ 插件，没有 Node 工具）**

| 文件 | 作用 |
|---|---|
| `TSX2UMG.uplugin` | `Type: Editor`、`LoadingPhase: Default`（**不是** `PostEngineInit`，实测阶段见 §10.5）、**不含 `EngineVersion`** |
| `TSX2UMG.Build.cs` | 只声明必要模块依赖（`UMG` / `UMGEditor` / `UnrealEd` / `AssetTools` / `Json` …） |
| `Public/TSX2UMGCompat.h`、`Public/TSX2UMGRunner.h` | 语义接口声明（CreateAsset / AddWidget / SetSlot / MarkVariable / CommitAndSave） |
| `Private/TSX2UMGCompat.cpp` | 唯一允许 `UE_VERSION_*` 的文件；只实现 5.7 这一支，其它版本 `#error "TSX2UMG: engine version not yet adapted"` |
| `Private/TSX2UMGBuilder.cpp` | IR → 控件树，九类控件（Canvas/Image/Text/Button/VBox/HBox/Overlay/SizeBox/Spacer） |
| `Private/TSX2UMGCommandlet.cpp` | `-run=TSX2UMG -Ir= -Out= -Report=`，解析参数、返回退出码 |
| `build/umg/smoke.json` | 手写的最小 IR（不依赖 Node 侧） |

M0 验收：一条命令行产出一个能在编辑器里打开、能 `CreateWidget` 的 `WBP_MainMenu`，结构 = 5 类控件 + Slot 数值正确。

**M1（1–2 周，补齐 Node 侧与截图，插件只加三个文件）**

| 新增 | 作用 |
|---|---|
| `Private/TSX2UMGImporter.cpp` | 纹理/字体导入 + 属性后处理（`TextureGroup` / `NoMipmaps` / `TC_UserInterface2D` / 九宫格 margin 注入） |
| `Private/TSX2UMGReport.cpp` | manifest、指纹、增量、report（`reimported/skipped/add`, 拒绝覆盖） |
| `Private/TSX2UMGShot.cpp` | `FWidgetRenderer` 无窗口截图 → PNG |
| `tsx2umg/`（Node） | `h()` + JSX 类型层、IR 生成、`check`、`dev` 预览器、`new/bake/shot/verify` CLI |

M1 验收：§10.3 的 golden page 在 Web 与 UMG 双渲染通过四级阈值；`umg ↔ web` 近似 0。

### 10.5 落地记录：M0 / 资产导入已实测通过（2026-11-28）

这一节只记录**跑出来的事实**，给后续版本适配和回归用；上文的规划若与此冲突，以本节为准。

**链路（M0，纯 5.7 实测）**

```
UnrealEditor-Cmd.exe Host/Host.uproject -run=TSX2UMG -unattended -nosplash -nopause \
  -Ir=build/umg/smoke.json -Assets=build/umg/assets.json \
  -Out=/Game/Generated/UI -Report=build/umg/bake-report.json
```

| 项 | 结果 |
|---|---|
| 冒烟 IR（8 控件 / 2 变量） | `Content/Generated/UI/WBP_MainMenu.uasset`，35 KB，`exit 0`，419 ms |
| 二次烘焙（幂等） | 同尺寸重写，`exit 0`，354 ms，无报错 |
| 资产导入（`T_Bg` PNG 256×256） | `Content/Generated/UI/MainMenuAssets/T_Bg.uasset`，5.2 KB |
| 资产导入（`F_Title` TTF） | `Content/Generated/UI/MainMenuAssets/F_Title.uasset`，1.0 MB（`LoadingPolicy: Inline`，数据内嵌） |
| 资产二次运行（重导入） | `stats.assetsReimported = 2`，`exit 0`，240 ms |
| report | `tsx2umg-report/1` 全绿；`contracts` = `Btn_Start/OnClicked`、`Btn_Quit/OnClicked` |

**踩到并已绕开的坑（后面适配 5.0–5.6 / 5.9 时先看这里）**

1. `ModuleRules.ModuleType` 在 5.7 **没有** `Editor` 成员：模块类型只能写在 `.uplugin` 的 `Type` 里，`Build.cs` 不写。
2. `.uplugin` 用 `LoadingPhase: PostEngineInit` 时命令行为 `could not find the class`：commandlet 在 `PreInitPostStartupScreen()` 阶段就派发，此时模块还没加载。**必须 `Default`**。
3. `UWidgetBlueprint::OnVariableAdded()` 在 5.7 只做的事是往 `WidgetVariableNameToGuidMap` 插一条 GUID —— 这让 map 变成非空，随后 `FWidgetBlueprintCompilerContext::ValidateAndFixUpVariableGuids()` 走"校验"分支，对**每个其它控件** `ensureAlways` 报 `Widget [X] was added but did not get a GUID`；`-unattended` 下 ensure 直接算致命错误（174 errors → compile 失败）。
   **正确做法：一个都不调**，让 map 保持为空，编译器走"自动填充"分支，给整棵树填确定性 GUID。变量本身由 `bIsVariable` 生成，与 map 无关。
4. `HAlign::Type` / `VAlign::Type` 这套老命名空间在 5.7 已不存在，直接用 `EHorizontalAlignment` / `EVerticalAlignment`。
5. `KismetEditorUtilities.h` / `BlueprintEditorUtils.h` 在 5.7 都在 **`Kismet2/`** 子目录下；`AssetImportTask.h` 必须显式 include（`AssetTools.h` 里只有前向声明）。
6. `UFontFileImportFactory`（引擎里处理 `.ttf` 的那个工厂）内部调用 `GEditor->GetEditorSubsystem<UImportSubsystem>()`，**命令行的 `GEditor` 是空的**，一走必崩；而且它是靠 `FSlateNotificationManager` 弹"未知扩展名"提示的，无 Slate 时同样崩。
   **所以字体不走进口工厂**：直接 `NewObject<UFontFace>()` + `InitializeFromBulkData(SourceFilename, Hinting, Data, Size)` + `CacheSubFaces()`，再 `SaveLoadedAsset`。
7. `UFontFace::InitializeFromBulkData()` 断言 `!FontFaceData->HasData()`：**已存在的字体面不能二次初始化**，重导入必须先 `DeleteAsset` 再重建（字体在生成区，WBP 随后重建，引用不会悬空）。
8. 纹理仍可走 `AssetImportTask + UTextureFactory`（全自动、无 UI）；字体不行，见第 6 条。
9. 蓝图编译前必须 `Blueprint->Modify()` + `FBlueprintEditorUtils::MarkBlueprintAsStructurallyModified()`，否则层级视图与保存内容会丢子树。

**当前插件文件（实际落盘）**

```
Plugins/TSX2UMG/
  TSX2UMG.uplugin                 # Type: Editor, LoadingPhase: Default, 无 EngineVersion
  Source/TSX2UMG/
    TSX2UMG.Build.cs
    Public/TSX2UMGCompat.h        # 语义接口（版本无关）
    Public/TSX2UMGBuilder.h       # IR → 控件树
    Public/TSX2UMGImporter.h      # 资产导入
    Public/TSX2UMGRunner.h        # 参数 / report / 退出码
    Private/TSX2UMGCompat.cpp     # 唯一 UE_VERSION_* 文件（5.7 实现）
    Private/TSX2UMGBuilder.cpp
    Private/TSX2UMGImporter.cpp
    Private/TSX2UMGRunner.cpp
    Private/TSX2UMGCommandlet.h/.cpp
    Private/TSX2UMGModule.cpp
```

**下一步（按依赖顺序）**

1. `TSX2UMGShot.cpp`：`FWidgetRenderer` 出 PNG，同时充当"产物可打开、可渲染"的机器化证明（channel B）。
2. `tsx2umg/` Node 侧：`h()` + JSX 类型层 → IR，`check` / `dev` 预览器 / `bake` / `shot` / `verify`。
3. 5.0–5.6 / 4.27 的条件编译支路（`TSX2UMGCompat.cpp` 里按 `UE_VERSION_*` 分块，其它文件零 `#if`）。

### 10.2 Agent 作者闭环（本产线的真实使用者是 Agent）

目标形态是"人只说需求 → Agent 产出 `.umg.tsx` → 浏览器预览 → 确认 → 一键出 WBP"。这条闭环要成立，工具链必须提供四件事，缺一件 Agent 就只能瞎猜：

| 需要 | 具体做法 |
|---|---|
| 起点脚手架 | `tsx2umg new <page>` 生成 `ui-src/pages/<page>.umg.tsx` 骨架 + `assets/<page>/` + design tokens 引用，Agent 从可编译的空页面开始改，不从零想象 |
| 不依赖 UE 的自检 | `tsx2umg check`：TSX 类型 + IR schema + 资产存在性 + 白名单违规，**纯 Node**跑，毫秒级。Agent 每次改完先跑这个，不碰引擎 |
| 预览即验证 | `tsx2umg dev` 起本地服务（固定端口 + 可截图 URL），Agent 可直接用无头浏览器截图自评，或把 URL 给人看 |
| 机器可读的错误 | 所有命令的失败输出必须同时给"人话"和 JSON（`{ code, page, nodePath, tsxLine, message }`），Agent 才能定位到自己刚写的那一行而不是重读整棵树 |

配套的两条纪律：

- **Agent 只写 `ui-src/` 与 `assets/`**，绝不手改 `Content/Generated/UI`（那是产物），这样"Agent 改坏了"永远可回滚到"重跑一次烘焙"；
- **样式只允许 token 或字面量**（见 §4），不加 `class`、不加任意表达式——不是限制审美，而是让 Agent 的输出天然可预测，避免"预览对、烘出来不对"。

有了这四件东西，一次迭代的成本是"改 TSX → check（秒级）→ dev 截图（秒级）→ 满意后 bake（十几秒）"，不需要每次都开引擎。

### 10.2.1 作者侧已落地（`tsx2umg/`，2026-11-28）

工作区已建好并跑通端到端：`.umg.tsx` → `check` → `ir` → `preview`（headless 截图）→ `bake` → `shot`。

| 文件 | 作用 |
|---|---|
| `src/jsx-runtime.ts` | `jsx()` 数据构造器 + 全部 props 类型；标签名 → UMG 类的唯一映射 `TAG_TO_TYPE` |
| `src/jsx.d.ts` | 全局 `JSX.IntrinsicElements` 白名单（9 个标签，与 `ResolveWidgetClass` 一一对应） |
| `src/page.ts` | `definePage()` 与 `toIr()`：包成 `umg-ir/1`，同时收集 `texts` |
| `src/check.ts` | IR 校验，规则与 `TSX2UMGBuilder.cpp` 对齐（slot 字段、重名、容器/叶子、颜色格式） |
| `src/preview.ts` `src/serve.ts` | IR → HTML 预览；`--serve` 每次请求重新编译，改完刷新即可 |
| `src/compile.ts` | TypeScript `transpileModule` 编译 TSX + 改写 runtime import；`check` 另跑完整类型检查 |
| `src/unreal.ts` | 定位引擎、拼 `-run=TSX2UMG` / `-ExecCmds=Automation RunTests` 参数、读 report |
| `src/shot-web.ts` | headless Edge 截图，通道 A |
| `src/cli.ts` | `check / ir / preview / bake / shot / verify`，退出码沿用 §7.5（0/2/3） |
| `examples/main-menu.umg.tsx` | 参考页，内容与 `smoke2.json` 对齐，但由类型系统保证 |

**三个必须记住的设计取舍**

1. **标签一律小写**（`<canvas>` / `<text>` / `<image>`）。TypeScript 只对**小写**标签查 `JSX.IntrinsicElements`；大写 `<Text>` 会被当成"组件值引用"，甚至撞上 DOM 全局 `Text` 构造函数，直接绕过白名单（实测报 `属性 {…} 不能赋给 string` 这种莫名错误）。IR 里仍写真实 UMG 类名（`TextBlock`、`CanvasPanel`）。
2. **节点形状严格贴 `TSX2UMGBuilder.cpp`**：`widget = { type, name, style?, brush?, text?, variable?, children?: entry[] }`，`entry = { slot?, widget }`，`root` 是裸 widget。作者层一开始写成平铺结构，烘焙器直接判 `E_IR_SLOT`——IR 不是"我们随便定义"的格式，它必须逐字段等于消费方。
3. **`key` 不能当本地化键**：JSX 把 `key` 保留给 diff，会被摘出 props。属性名定为 `textKey`。

**同轮实测出的两处新事实**

- `variables` 统计的是 `contracts`（按钮事件契约）条数，不是"标了 `variable` 的控件数"：参考页标了 3 个变量，report 里 `variables=2`。这个字段名会误导人，后续要么改名 `contracts`，要么改成真的变量计数。
- 背景纹理"灰白半透明"不是异步编译的问题：加了 `FinishCachePlatformData() + UpdateResource() + 重新保存` 后，通道 B 的像素仍然是全图 `A=128, R=G=B=74` 的均匀灰。说明纹理资源在渲染进程里没被采样，而不是"没编完"。下一步要验证的是 `UImage` 的 brush 是否真的持有 `UTexture2D` 资源对象（`texValid=1 hasRes=1` 只说明字段非空），以及 `FWidgetRenderer` 在该路径下是否走了"缺资源占位"分支。


### 10.3 验收基准：用公开网页模板（首选），Figma 导出作为可选补充

结论：**换成网页模板更合适，而且比 Figma 更准。** 三条理由：

1. **参考图天生是浏览器渲染结果**——Playwright 直接截原页面就是 golden，不需要设计工具权限，也不存在"导出缩放 / 字体被替换"引入的偏差；
2. **结构可读**：DOM + computed style 是可编程的，将来做半自动抽取有路可走；Figma 的 `.fig` / REST API 拿不到完整布局树；
3. **许可干净**：选 MIT 模板（Tabler 41k★、AdminLTE 45k★、CoreUI 12k★ 均为 MIT），可商用可再分发，资产不必"只能内部用"。

但有三条前提必须先接受，否则转换会变成无底洞：

**① 不是"CSS 复刻"，是"固定分辨率下的布局收口"**

网页是流式布局（flex/grid、百分比、media query），UMG 是父 Slot 绝对定位 + anchors。做法是：把模板页锁在固定 viewport（如 1920×1080、`deviceScaleFactor=2`），关掉响应式断点，然后按视觉落点把每个容器写成 `Canvas` 的 anchors/offsets；`gap`、`min-height`、flex 换行都要显式折算成数值，`margin` 属于父 Slot 而不是子控件（这正是 §4 的类型规则要防的错）。

**② 圆角阴影、渐变、发光仍然"预烘"，UMG 不做实时效果**

| 网页里的效果 | 处理方式 |
|---|---|
| `box-shadow`、`filter: blur`、`linear-gradient`、`mix-blend-mode`、`mask` | 导出时展平成 PNG，TSX 里只当一个 `Img` |
| 圆角卡片、按钮三态、分隔线 | 九宫格切图 + TSX `drawAs="box"` + `margin`（纹理比例），走 `FSlateBrush::Margin`；Web 预览用同一份 IR 切同一张图 |
| 纯色块、纯色描边、文本 | 原生 `Image`/`Border`/`Text`，可无损 |

**③ 字体必须落地成 ttf**

模板常用 Google Fonts 或 `system-ui` 字体栈，UMG **没有字体回退链**，必须挑一款开源字体（如 Noto Sans / Source Han Sans）打进项目，两边用同一份文件。字体差异（字重、字距）是白名单里最主要的可接受差异来源。

**选型（三档递进，都不含图表页）**

| 档 | 候选 | 用途 |
|---|---|---|
| 简单 | Bootstrap 5 官方示例里的 card + list-group 面板（MIT） | M1 golden page：面板 + 图标 + 标题 + 正文 + 按钮 + 3 项列表 |
| 中等 | Tabler 的登录页 / 侧栏面板（MIT，从 demo 里裁出单页） | M1 后半段：九宫格三态按钮 + 侧栏 + 表单控件 |
| 复杂 | AdminLTE 或 CoreUI 的一个完整 dashboard 卡片区（MIT） | M3：多栏、滚动区、图标集 |

许可提醒：Tabler 的 `dist/libs` 里 **ApexCharts 自 5.x 起不是 MIT**（按营收双授权、再分发另需 OEM），所以**别拿带图表的页面做验收**；图标用 Tabler Icons（MIT）可随包分发。

**④ 阈值分层 + 差异白名单**（与来源无关，恒定适用）

- 结构：Web 预览的 Slate 树与烘焙出的 WidgetTree 一一对应（控件类型、名字、父子关系完全相同）；
- 几何：控件 bbox 中心偏差 ≤ 1px、尺寸偏差 ≤ 2px（1080p 基准）；
- 颜色：主色采样 ΔE ≤ 3；
- 文本：位置 ≤ 2px、行高与换行位置一致；
- 整页：SSIM ≥ 0.95，差异像素只允许落在白名单（字体抗锯齿边缘、1px 描边、图片缩放插值）。

**⑤ 结构怎么进来：M1 手工抄，M3 再谈半自动**

M1–M2 由人（或 Agent）用 Playwright 读 DOM 结构、对着页面把布局写成 `.umg.tsx`——这一步正好检验 TSX 表达力够不够。**先不写 CSS 解析器**：CSS 的层叠、继承、媒体查询、简写展开是另一个工程，收益不确定。等 M3 页面数量上来，再评估 `tsx2umg import-web <url>`（只产出结构骨架 + 切图清单，样式仍人工收口）。

Figma 仍然可作为补充来源（客户给设计稿时），但同样要走 §10.3 的预烘 + 阈值，不另起一套标准。

### 10.4 三条截图通道与三方比对（可自动跑，无需人工看）

结论先说：**能自动做，而且不必依赖 Python。** UE 侧有现成的无窗口渲染路径，比对放 Node 侧。

**通道 A：Web 无头截图（Playwright）**

- 固定 viewport（如 1920×1080）、`deviceScaleFactor=2`、禁用字体回退（只加载指定 ttf）、禁用滚动条；
- 预览器是自建 Slate 布局内核（§6），不用 CSS 布局，所以两边布局算法同源；
- 输出 `web.png`。

**通道 B：UE 无头截图（推荐 FWidgetRenderer）**

已核实 `FWidgetRenderer` 在 **5.0 与 5.7** 都存在（`Runtime/UMG/Public/Slate/WidgetRenderer.h`：`CreateTargetFor(FVector2D, TextureFilter, bool)`、`DrawWidget(UTextureRenderTarget2D*, TSharedRef<SWidget>, FVector2D, float DeltaTime)`），4.27 大概率同模块同 API（需现场验一次）。流程在 Commandlet 内闭环：

1. 建 transient world → `CreateWidget<UUserWidget>(World, WBPClass)` → `TakeWidget()`；
2. `FWidgetRenderer::CreateTargetFor(Size, TF_Bilinear, /*GammaCorrection=*/对齐 sRGB)`；
3. `DrawWidget(RenderTarget, SlateWidget, DrawSize, 0.0f)` → `FlushRenderingCommands()` → `ReadPixels(TArray<FColor>)` → 写 PNG（`FFileHelper::CreateBitmap`）；
4. 好处：**不需要窗口、不需要游戏循环、不需要 PIE**，和烘焙同一个进程跑完，产物直接落 `build/umg/shots/umg.png`。

已知风险（M1 就会遇到，先列出来）：Commandlet 里 Slate/RHI 需要显式初始化（`FSlateApplication::InitializeAsStandaloneApplication` 一类），字体缓存与 AssetRegistry 要等加载完成再渲染；若这条路在无头环境不稳，退到**通道 C**。

**通道 C（备胎）：`-game` 小地图 + 固定窗口截图**

- 专用截图关卡里放一个 Actor，`BeginPlay` 里 `CreateWidget` + `AddToViewport`，两帧后 `FScreenshotRequest::RequestScreenshot(path, true, false)` 再 `Quit`；
- 用 `-game -windowed -ResX=1920 -ResY=1080 -ExecCmds="..."`，CI 上给个虚拟显示；
- 优点是最接近玩家真实渲染（后处理/DPI 曲线都在），缺点是慢、依赖窗口系统，只作为 A/B 都对不上时的仲裁。

**比对（`tsx2umg verify`，纯 Node）**

三张图先归一化：同尺寸、8bit sRGB PNG、丢弃 alpha。然后三方交叉比对，这才是重点——**两两比对能定位问题来源**：

| 比对 | 差异含义 |
|---|---|
| web ↔ reference | 模板抄错/切图错/字体不对（与引擎无关） |
| umg ↔ reference | 烘焙实现错（Slot 数值、九宫格、刷子设置） |
| umg ↔ web | 两套渲染内核不一致（布局算法 or 文本度量）——这条最该接近 0 |

其中 `reference.png` 就是**网页模板原页的 Playwright 截图**（同一 viewport、同一 dpr）；若来源是 Figma，则为 2x 导出图。输出三样东西：`metrics.json`（SSIM、每控件 bbox 偏差、主色 ΔE、文本行数/换行位置）、`diff.png`（差异热力图）、以及按 §10.3 白名单遮蔽后的最终判定（`pass` / `fail` + 具体控件路径）。

**顺序建议**：M1 先跑通通道 A + 通道 B，把"umg ↔ web"打到近似 0（证明两条内核同源）；再把原网页截图当 reference 收口。这样出问题时永远知道是哪一层的事，而不会变成"看着不一样但不知道谁错了"。

#### 10.4.1 已落地：双出图通道（2026-11-28 实测）

两条通道现在都是 CLI 里的一等命令，不再依赖单独脚本：

```bash
bun src/cli.ts shot-web examples/main-menu.umg.tsx --assets build/assets.json   # 通道 A → build/shots/web_main-menu.png
bun src/cli.ts shot /Game/Generated/UI/WBP_MainMenu --size 1920x1080            # 通道 B → build/shots/umg_main-menu.png
bun src/cli.ts verify examples/main-menu.umg.tsx --assets build/assets.json     # check → ir → preview → bake → 两张图
```

`verify` 一次跑完上半段流水线并同时落两张图，路径直接打印，交给后续比对脚本消费。通道 A 用 headless Edge/Chrome 的 `--screenshot`，尺寸取 `ir.design`，因此两边天然同 viewport。

**颜色空间（踩坑记录）**：`FWidgetRenderer(/*bUseGammaCorrection*/ false)` 画进的是线性目标，直接导出 8bit PNG 会让所有颜色被"多解码一次"而变暗（同一像素 web `194` / umg `139`）。反过来把 `bUseGammaCorrection` 置 true 也不行——那会对已经是 sRGB 的值再编码一次，背景近黑处被抬成灰（`24,33,54` → `87,101,127`），色偏更明显。

正确解法在读回阶段：用 `ReadPixels` 取原始字节（注意**不要**用 `ReadLinearColorPixels`，它会再解码一次），把字节当线性值，再用 `ConvertFLinearColorsToFColorSRGB` 编码后交给 `PNGCompressImageArray`。修正后同点位误差 ≤ 2/255：

| 采样点 | web | umg（修正后） |
|---|---|---|
| (10,10) | 45,108,222 | 46,108,222 |
| (200,200) | 41,95,194 | 42,96,195 |
| (1700,900) | 24,33,54 | 22,34,53 |

对齐之后才敢谈布局差异——在此之前所有"颜色不对"的争论其实都是截图工具的问题。

**当前仍存在的差异（下一批修）**：

1. **VBox 子项宽度**：`button` 在 web 侧被拉满成 520px 的横条，在 umg 侧按内容宽度居中（约 200px）。原因是 slot 的横轴对齐默认值两边不一致（web `align-items: stretch`，umg 走 `UVerticalBoxSlot` 的 `HAlign_Fill` 但 Button 自身 DesiredSize 生效）。要选一个语义写进 §6 的 slot 规范，然后两边都按它渲染。
2. **内容整体偏移**：umg 的 MenuBox 内容中心落在 x≈828，设计点在 960，偏左约 130px；Canvas slot 的 anchor/offset 换算在 `ApplyCanvasSlot` 里还有一处没对齐（怀疑是 `SetSize` 与 `bAutoSize` 的组合）。
3. **字体度量**：同一份 TTF、同一 `size:72`，web 标题宽 340、umg 宽 455。这条正是 §10.4 里"umg ↔ web 最该接近 0"的项，需要按"外框尺寸与断行点"逐字比对，而不是看整图。

> 以上三条当日即修（canvas offsets §4.4、VBox 子项宽度 §4.4、字体 4/3 点换算 §4.5），这段保留的是走查当时的观察，不是现存 gap。

#### 10.4.2 把比对自动化：`docs/` 就是 Pages 站点（2026-11-28 落地）

`verify` 之后跑 `bun src/cli.ts site`（仓库内 `bun run site`，cwd 同 `tools/tsx2umg`），把 `build/shots/<引擎>/` 里的截图对发布成站点：

```
build/shots/<引擎>/{web,umg}_<slug>.png  →  docs/previews/<引擎>/<slug>/{web,umg}.png
                                          +  docs/previews.json   # 页面清单，元数据来自 build/<slug>.ir.json
                                          +  docs/index.html      # 自包含 viewer（数据内联，无 CDN / 无构建链）
                                          +  docs/pages/*.html    # docs/*.md 渲染出的站内页
```

- 发布方式是 **Pages「Deploy from a branch」→ `main` / `/docs`**：仓库设置里选分支目录即可，不需要任何 workflow，也不构建任何东西——站点内容等于提交进仓库的字节。`site` 会写一个空的 `docs/.nojekyll`，让 Pages 跳过 Jekyll（`previews/`、`previews.json` 原样发布，`.md` 不做渲染），顺带省掉一次部署等待。仓库里因此**没有** `pages.yml`：分支部署与 Actions 部署二选一，不要同时开。
- 引擎是一等维度：`build/shots/4.27/`、`build/shots/5.7/` 并存，viewer 的引擎选择器直接来自这些目录，同一页可以横向比"4.27 烘的 vs 5.7 烘的"。旧的扁平 `build/shots/` 布局仍被识别（当作 4.27），不会因为升级脚本而丢历史截图。
- viewer 提供三种对比：**并排**（左 web / 右该引擎）、**滑块**（`clip-path` 揭示，← → 微调）、**差异**（canvas 逐像素相减，|Δ|×6 放大输出，黑色=一致）。`1:1` 开关切到原始像素尺寸。深链接：`?engine=<ver>&page=<slug>&mode=side|slider|diff&split=<0-100>&t=<threshold>`，便于单模式截图与评审。
- 差异视图是**诊断**而不只是合格证：(a) 阈值框 0–64（默认 8）决定多少差异留下，改阈值立刻看到"红色区域"是抗锯齿噪声还是结构差异；(b) 逐列/逐行剖面画超阈像素计数，峰值那一行/列就是没对齐的控件；(c) 整体最优位移（±4 采样、480 宽下采样，常数与 `src/metrics.ts` 的 `bestShift()` 一致）告诉你"整页平移"还是"局部没对齐"。指标在浏览器里**实时算**（每通道平均 |Δ|、>阈像素占比），全分辨率、不做采样；构建时另算一份写进 `previews.json` 作为基线展示，两者应当一致（同一套算法在 Node 与浏览器各实现一次，`png.ts` 零依赖解码）。
- 门禁：`bun src/cli.ts accept` 逐页重出（含 `--component` 组件页）→ 重建站点 → 按 `tools/tsx2umg/accept-baseline.json` 断言 `mean` 与 `over`，留 0.6/1.2 的容差吸收跨机器噪声，超限 exit 2。`--ci` 只查已提交的 `docs/`（manifest↔文件↔viewer、每页有基线、`.nojekyll`、无外链、体积上限），跑在 `ci.yml` 里。这就回答了 §12.3 里"要不要落 `metrics.json`"：**不给人看的报告**不落文件，给人看的是站点实时值；落盘的只有断言输入（基线）。
- 已知差异写在页内（`gaps` 字段），`docs/*.md` 会被渲染成站内页并带导航，`pruneNested` 只清理过期产物、**永不删 `docs/*.md`**。只有**成对存在**的截图会被发布（单边截图直接跳过），上一次运行留下而本次已不存在的页面目录会被清理，`docs/` 不会带死链。
- 当前八页实测（t=8，全分辨率，4.27 / 5.7 几乎同值）：`main-menu` 1.48/255·1.31%、`component-host` 6.66·5.19%、`controls-gallery` 6.09·6.61%、`stat-card` 9.90·8.56%、`stat-pair` 9.73·8.41%、`nine-slice` 0.34·0.70%、两个探针 `anchor-probe` 0.00·0.00% 与 `text-probe` 3.12·1.96%（残差集中在文字抗锯齿、spinbox 内层可编辑文本框；4.27 与 5.7 只差在小数第二位 → 残差是 web-vs-UMG 而非引擎漂移）。位移读数 `component-host` (8,4)、`controls-gallery` (0,4)、`main-menu` (0,0)，是文字边缘互蹭的副产品（见下条）。
- **诊断已结案（同日补测）**：新增两个探针页进站点与门禁。`anchor-probe`（五个实心块在已知 canvas 矩形）两通道两引擎均 **0.00/0.00%**——渲染目标尺寸、DPI、根内缩都对，1 设计像素 = 1 图像像素。`text-probe`（纯文字）**3.12/255·1.96%**，逐字测量：字形位置差 0–1px，但 UMG 字形比浏览器栅格**小 2–5%**（Slate hinting vs 浏览器），不是 point/px 换算错。故页面级的 (8,4)/(0,4) 最优位移是文字边缘互蹭的副产品，不代表几何平移；同页 4.27 vs 5.7 的 UMG 图直接互比 mean 0.000–0.128，引擎维度不占分辨率。另修掉一处真实污染：headless 布局视口可能比 `--window-size` 宽几像素，预览页居中放置会让小尺寸截图整体右移 6px —— `shot-web` 现以 `capture` 模式把 stage 钉在 (0,0)。
- `file://` 直开 `docs/index.html` 时并排/滑块正常，但差异视图会因 canvas 跨源污染拿不到像素——viewer 会给明确提示（起本地静态服务或给浏览器加 `--allow-file-access-from-files`），线上 Pages 不受影响。

---

## 11. 风险（按发生概率排序）

1. **版本跨度是最大风险**：4.27 → 5.9 跨三代 API（`WidgetTree` 归谁、变量表怎么建、工厂与 Slot 签名都变过）。对策：分代适配（§3.3）+ 版本矩阵 CI + `.uplugin` 明确声明支持范围，编不过就报"未验证"，绝不静默产坏资产。本地已有 4.27 / 5.5 / 5.7；**4.27 与 5.7 已编译并出图验证**（5.7 只剩 3 处 deprecated 警告，见 `docs/HANDOFF.md` §5.12），5.0–5.6 与 5.9 仍需要先装引擎再谈"支持"。
2. **Commandlet 无头环境差异**：`-unattended` 下任何弹 Slate 对话框的路径（`CreateAsset` 命名冲突、导入器替换确认）都会让 CI 挂住。对策：M1 就以 Commandlet 为主入口跑通 CI，同时关掉所有交互式提示，不维护"手点编辑器"的第二套流程。
3. **创建 WBP 的稳定性**：`UWidgetBlueprintFactory` 在不同版本/无头模式下行为不完全一致。对策：把"复制空白模板 WBP 再清空控件树"作为等价实现放进 Compat 层，哪个稳用哪个（对外接口不变）。
4. **资产导入设置差异**：`UAssetImportTask` 的 `Factory` / `Options` 在 4.x 与 5.x 字段不同。对策：导入后直接改纹理对象属性（`TextureGroup` / `MipGenSettings` / `CompressionSettings` / `SRGB`）再保存，不依赖工厂选项。
5. **文本度量与换行偏差**（预览 vs UE）：锁定同一份字体文件 + 固定度量用例，误差阈值写进验收。
6. **产品预期错位**：本方案没有热更新。若业务依赖"改 UI 不发版"，需要保留 WebBrowser 页或走 Patch/资产热更，这属于产品决策，必须提前说清。
7. **生成区被人工修改后被覆盖**：靠"指纹不匹配则拒绝覆盖"硬拦。
8. **TSX 作者层被"放宽"**：一旦在类型里加上 `class` / `margin` / 任意表达式，语义会重新变模糊，回到"看起来能写、烘出来不对"的老路。守住两条铁律：**slot 属性只属于父容器、style 只接受 token 或字面量**。
9. **Node 侧是自研成本**：`h()` + JSX 类型 + 预览器都要自己写（约 1–2 周），不能指望现成库。好处是它只产出 IR，不碰引擎，风险可控。

---

## 12. 确认清单（已定 / 待定）

### 12.1 已定（不需要再讨论）

| # | 结论 | 依据 |
|---|---|---|
| 1 | 产物只有 WBP + Texture + Font，运行时零感知 | 需求方明确 |
| 2 | 纯 C++ 编辑器插件，无 Python、无第三方插件 | 需求方明确（4.27–5.9 跨度 + 不愿受制于第三方） |
| 3 | 先跑通 5.7，再回填 5.0，最后 4.27 | 本次确认 |
| 4 | 目标版本 4.27–5.9，分三代适配 | 需求方明确 + 源码核实 |
| 5 | 生成 WBP 不做业务逻辑，交互由外部绑定 | 治理考虑，已写入 §7.3 |
| 6 | 生成区只读；**生成 WBP 不提供 `_Ext` 继承，与手工 WBP 完全互不相干** | 覆盖安全 + 避免继承耦合 |
| 7 | 作者层语法用 **TSX（`.umg.tsx`）**，不做 Vue SFC | §4.1：类型即规范，零运行时依赖 |
| 8 | 生成根目录默认 `/Game/Generated/UI`，可用 `-Out` 覆盖（manifest 记录 outRoot，换根即全量重建） | 需求方明确 |
| 9 | 插件 / 模块 / Commandlet / CLI 统一命名 `TSX2UMG` | §3.5 |
| 10 | 先跑通 5.7，M0 只做 5 类控件的最小闭环 | 需求方确认 |
| 11 | 使用者是 Agent：必须有 `new` / `check` / `dev` 三段不依赖 UE 的闭环，错误输出为机器可读 JSON | §10.2 |
| 12 | 插件放 `Plugins/TSX2UMG`（`Host/Host.uproject` 通过 junction 引用） | 需求方确认 |
| 13 | M0 验收范围 = **Canvas + Image + Text + Button + VBox** 五类 | 需求方确认（覆盖 Slot/文本/九宫格/交互标记） |
| 14 | 九宫格 `margin` = **纹理比例（0–1）**；角尺寸 = 比例 × 纹理边像素，且不随控件尺寸缩放 | 4.27.2 / 5.7 九格探针实测（§7.2.1） |
| 15 | **不实现 `radius` 圆角属性**：圆角/描边一律九宫格贴图；纯色块直接用 `<border>` 的纯色 brush，九宫格用 `<image drawAs="box">`，由作者在 TSX 里自选 | 需求方明确；4.27 无 `OutlineSettings`/`RoundedBox`，5.x 原生圆角会造成两代观感不一致 |
| 16 | Web 预览必须与 UMG **像素级对齐**，且作为验收用例固化：`examples/nine-slice.umg.tsx` 进 `accept` 基线（0.34/255，>8 阈值 0.70%，两引擎一致） | 需求方明确「九宫格在 web 端效果要和 UE 一致」 |

### 12.2 开工前确认（已全部关闭）

A / B / C 三项已定：A 按默认 → 见 12.1 第 12 条；B → 手工区不做、生成 WBP 与手工 WBP 互不相干（§9.2）；C 按默认 → 见 12.1 第 13 条。**可以开工。**

### 12.3 不阻塞开工、但 M1–M2 前要定（4 项）

1. **热更新**：确认可接受"改 UI = 重烘焙 + 出包"。若有页面必须热更，走 WebBrowser 例外，不进本产线。
2. **交互归属**：确认"生成蓝图无事件节点、由 TS/宿主 `GetWidgetFromName` 绑定"；若坚持要事件桩，M2 要额外排 C++ 生成 `UK2Node_ComponentBoundEvent` 的工作量（不建议）。
3. **字体策略**：中文字体走 Runtime 组合字体（不预烘字形集）；只有英文数字 HUD 才考虑 Offline 子集。
4. **一页一 WBP**：M1 只做"一页一 WBP"，复用组件拆分（子 WBP）放 M3。

### 12.4 可以晚点再说

- **对外支持范围怎么承诺**：`.uplugin` 里写"4.27.2 与 5.7 已验证、5.0–5.6 与 5.9 待适配"，还是干脆只标"4.27+"。当前实测口径：4.27.2 + 5.7 双引擎全验收，G2（5.0–5.6）仍在 Compat 里 `#error`。
- **是否需要 UMG → IR 反向**（把手工 WBP 导回模板）。不需要的话，IR 就不为"可逆"做任何妥协。
- **图集/合图**：M3 再谈，M1–M2 按单图走。

### 12.5 知识产权（初判，供决策）

**结论：可以申请，但不要按"网页转 UMG"这个大概念申请——那一层已有公开先例（PSD2UMG、LLMDynamicUI 的 JSON→UMG），会把新颖性吃掉。** 要申请就落在本方案特有的技术组合点上。

可考虑的三个"点"（按强度排序）：

1. **分代适配式资产烘焙**：同一份 IR 在 4.27 / 5.0–5.6 / 5.7–5.9 三代 UMG API 上产出一致资产，兼容实现由编译期分层选择——这是"跨版本自动生成引擎原生控件资产"的具体技术手段，最像"技术方案"。
2. **跨端一致的刷子语义**：九宫格/描边语义在 IR 层声明（`margin` 为纹理比例，映射到 `FSlateBrush::Margin`），同一份 IR 既驱动引擎原生烘焙，也驱动 Web 端等价渲染（颜色走 `background-color`、几何走 mask 九宫格，切片按纹理像素换算），并有像素级验收门禁固化；顺带完成纹理导入与属性后处理（`TextureGroup` / `NoMipmaps` / `TC_UserInterface2D`）。
3. **增量与指纹拒绝覆盖**：基于 manifest 指纹判定"生成资产是否被人工改动"，不匹配即拒绝覆盖——偏软件管理规则，单独申请价值弱，适合作为从属权项。

不建议单独申请的：TSX 标签白名单本身（属"智力活动规则/信息表达"，纯规则难以构成技术方案）、生成区目录约定（管理约定）。

实操建议顺序：

1. **先做新颖性检索**（CNIPA、Espacenet、Google Patents；关键词：控件蓝图 自动生成、游戏引擎 用户界面 资产、中间表示 版本适配、widget blueprint generation），确认点 1、2 是否被覆盖；
2. **同时登记软件著作权**（成本低、下证快，可作为维权与投标资质的基础，不要求新颖性）；
3. 检索干净再写发明专利（方法 + 装置/电子设备 + 存储介质三套权项），预算 1–3 万、实审 1.5–3 年，可申请优先审查加速；
4. **时间纪律**：申请日前不要公开发布——GitHub 仓库转 public、博客/论坛发帖、会议宣讲都构成现有技术（中国专利仅特定情形有 6 个月宽限期，不要指望它）。当前仓库是私有的，符合要求；这也是建议"文档先内部讨论、别急着公开"的原因。

另需清醒的一点：方法专利挡不住别人"独立研发类似工具"，它的现实价值主要在对外许可/商业化插件、投标资质与防御性布局。若这套东西只自用，软著 + 商业秘密（不公开源码）性价比更高。





