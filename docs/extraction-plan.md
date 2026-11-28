# TSX2UMG 迁出独立仓库 + 软著登记计划

> 状态：已执行（2026-11-28，见 `PROVENANCE.md` 与 `CHANGELOG.md`）。仅作决策记录保留。目的：把 TSX2UMG 从 `livingyang/puerts-web` 里剥离成独立开源仓库，
> 在私有阶段完成清理与登记材料准备，软著受理后再转 public。

---

## 1. 先定三件事（已建议，可改）

| 决策点 | 建议 | 理由 |
|---|---|---|
| 新仓库名 | `livingyang/tsx2umg`（英文 slug，全小写） | 与插件名、CLI 名、模块名一致，避免二次改名 |
| 许可证 | **Apache-2.0** | 自带专利授权与终止条款，比 MIT 更能防"fork 后反过来卡你"；商业友好 |
| 宿主工程 | 仓库内带一个极简 `Host/` UE 工程（只有 `.uproject` + 插件软链/子模块） | 让别人 `clone` 就能编译验证，也让软著说明书里的"运行环境"可复现 |

软著作品名称建议：**「TSX2UMG 网页模板转虚幻引擎 UMG 蓝图烘焙软件 V1.0」**（版本 V1.0 与 `.uplugin` 的 `VersionName` 对齐，登记后不要再随意改版本号）。

---

## 2. 边界：迁什么、不迁什么

**迁出（进入新仓库）**

- `PuertsWebDemo/Plugins/TSX2UMG/` 全部源码（不含 `Intermediate/`、`Binaries/`）——2001 行 C++
- `tsx2umg/`（Node 作者侧工作区）——约 1250 行 TS/TSX，不含 `node_modules/`
- `build/umg/make-fixtures.ps1`（改写成跨平台 Node 脚本后迁入 `tools/fixtures.mjs`）
- `docs/web-to-umg-design.md`（作为新仓库的 `docs/design.md`，路径与工程名改写）
- `.gitignore` 规则（合并两边）

**不迁（留在 puerts-web，或根本不进版本库）**

| 对象 | 处理 |
|---|---|
| `PuertsWebDemo/Content/Generated/UI/**` 的 `.uasset` | 烘焙产物，不进任何仓库；新仓库只保留生成脚本 |
| `build/umg/art/*.png`、`*.ttf` | 本地 fixture；**TTF 绝对不提交**（Arial 无再分发授权），只提交生成脚本 |
| `build/umg/bake-report*.json`、`*.log`、`shots/`、`preview/` | 已在 `.gitignore`，迁移时确认不带 |
| `PuertsWebDemo` 工程本体（`Config/`、`Content/UMG` 手工资产、ue5 相关） | 属宿主工程，留在 puerts-web；新仓库只带 `Host/` 最小壳 |
| 私有 remote URL、本机绝对路径、用户目录名 | 迁移时全量扫描并清除（见 §4 清单） |

**判定标准**：新仓库 `clone` 后，不依赖 puerts-web 的任何文件，能完成「check → ir → preview → bake → shot」。

---

## 3. 迁移步骤（按顺序执行，每步有验收）

### 步骤 0：冻结源仓库（0.5 天）

1. `puerts-web` 上先打 tag：`git tag -a v0.2.0 -m "tsx2umg: pre-extraction snapshot"`，并 push。
2. 确认工作区干净、`git status` 只剩被 ignore 的产物。
3. 记录当前 HEAD：`<SOURCE_SHA>`（迁移提交信息里要引用它，便于日后对照）。

验收：`git rev-parse v0.2.0` 与远端一致。

### 步骤 1：带历史抽取（或单提交导入），0.5 天

推荐用 `git filter-repo` 保留历史（四个提交的演进对开源仓库是加分项，也让软著"开发过程"可核）：

```powershell
# 在 puerts-web 的克隆副本里执行，别在原仓库上跑
git clone https://github.com/livingyang/puerts-web.git tsx2umg-work
cd tsx2umg-work
git filter-repo --force `
  --path PuertsWebDemo/Plugins/TSX2UMG `
  --path tsx2umg `
  --path build/umg/make-fixtures.ps1 `
  --path build/umg/.gitignore `
  --path docs/web-to-umg-design.md
```

然后按 §5 重排目录（`git mv` 保留 rename 记录）。

如果 `filter-repo` 不可用（未安装 Python），退化为**单提交导入**：

```powershell
# 新仓库 main 上只有一个提交
git commit -m "import TSX2UMG from livingyang/puerts-web@<SOURCE_SHA>"
```

两种方式都能通过软著（软著看的是提交的源码，不看 git 历史），但开源仓库首选前者。

验收：新仓库 `git log --oneline` 能看到 M0/M1、channel B 等提交；文件内容与源仓库一致（`git diff --no-index` 抽查三个文件）。

### 步骤 2：重排目录（0.5 天）

目标结构（标准 UE 插件仓布局，`clone` 进任意工程就能用）：

```
tsx2umg/
├── Plugins/TSX2UMG/                  # drop-in 插件目录（源 + .uplugin）
│   ├── TSX2UMG.uplugin
│   └── Source/TSX2UMG/{Public,Private}/…
├── tools/tsx2umg/                    # Node 作者侧（原 tsx2umg/）
│   ├── src/{jsx-runtime.ts,jsx.d.ts,page.ts,check.ts,preview.ts,serve.ts,compile.ts,unreal.ts,shot-web.ts,cli.ts}
│   ├── examples/main-menu.umg.tsx
│   ├── package.json / tsconfig.json
├── Host/                             # 最小 UE 工程（.uproject + Config，插件用 submodule 或 junction）
├── tools/fixtures.mjs                # 替代 make-fixtures.ps1（跨平台）
├── docs/{design.md,quickstart.md,cli.md}
├── LICENSE / README.md / CONTRIBUTING.md / .gitignore
└── .github/workflows/{build-ue57.yml,node-ci.yml}
```

目录要点：

- 插件目录必须就叫 `Plugins/TSX2UMG`，方便 `git submodule` 挂进任何工程。
- Node 侧放 `tools/tsx2umg/`（而不是仓库根），这样 `Host/` 与 `Plugins/` 的关系不被 npm 文件污染。
- `Host/PuertsWebDemo` 之类的命名一律不准带进来；`Host/Host.uproject` 即可。

验收：`tree` 结构与上表一致；`grep -r "PuertsWebDemo"` 在新仓库命中数为 0（除 README 的历史说明一节）。

### 步骤 3：解耦硬编码（1 天，迁移期必须做）

| 位置 | 现状 | 改法 |
|---|---|---|
| `tools/tsx2umg/src/unreal.ts` `DEFAULT_PROJECT` | 写死 `PuertsWebDemo/PuertsWebDemo.uproject` | 改为 `--project` 参数 > `UE_PROJECT` 环境变量 > 从 `.uproject` 自动发现（向上/向下扫一层） |
| `findEngine()` | 三条 Windows 常见路径 + `UE_ROOT` | 保留 `UE_ROOT` 优先；Windows 走注册表/常见路径，macOS/Linux 走 `Epic Games/UE_*` glob；找不到时报 `E_ENGINE_NOT_FOUND` |
| `shot-web.ts` `EDGE_CANDIDATES` | 三条 Windows 路径 | 加 `TSX2UMG_BROWSER` 覆盖；macOS/Linux 找 `chrome/chromium/msedge` |
| `tools/fixtures.mjs` | PowerShell + `System.Drawing` + `%WINDIR%\Fonts\arial.ttf` | Node 脚本：用纯 JS 写 PNG（zlib 手写一份 256×256 渐变即可），字体只读 `TSX2UMG_FONT`，缺失就跳过字体 fixture 并给出 warning |
| `docs/design.md` 路径示例 | 含 `build/umg/*`、`PuertsWebDemo/*` | 统一改成新仓库相对路径，正文的"本工程"指 `Host/` |
| `package.json` `name` | `tsx2umg`（无 scope） | 若发布 npm 则 `@tsx2umg/cli`；不发布就保持私有 `tsx2umg` |

验收：在新机器路径（例如 `D:\tmp\clone`）clone 后，`npm i && node --experimental-strip-types src/cli.ts check examples/main-menu.umg.tsx` 输出 `type check: ok / ir: ok`。

### 步骤 4：宿主工程与"双仓同步"（0.5 天）

`puerts-web` 侧改为**消费**插件，不再维护副本：

```powershell
cd PuertsWebDemo
git rm -r --cached Plugins/TSX2UMG
git submodule add https://github.com/livingyang/tsx2umg.git Plugins/TSX2UMG
git submodule set-branch --branch main Plugins/TSX2UMG   # 或固定到 tag
```

- 日常迭代在 `tsx2umg` 仓库里做，`puerts-web` 只负责 bump 子模块指针；
- `puerts-web` 的 `docs/web-to-umg-design.md` 改为"链接到新仓库 design.md + 只保留 puerts-web 专属章节"，避免两处文档漂移；
- 图省事也可以先不 submodule，用 `scripts/sync-plugin.ps1` 单向覆盖（但**不允许**在 puerts-web 里改插件源码）。

验收：`puerts-web` 里 `git submodule status` 指到 `tsx2umg@<sha>`；修改插件源码必须发生在 `tsx2umg` 仓库。

### 步骤 5：开源前清理扫描（0.5 天）

以下命令必须全部为 0 命中（除许可声明与 changelog）：

```powershell
git grep -n -i -E "living-x18|C:\\\\developer|C:\\\\Users|puerts-web|github\.com/livingyang/puerts-web|ghp_|token|password|secret"
git grep -n -i -E "\.uasset|\.ttf|\.otf"   # 只允许出现在 .gitignore 与文档说明里
```

同时确认：

- [ ] `LICENSE` 是 Apache-2.0 全文，`NOTICE` 里写清"不含第三方字体/贴图"
- [ ] 每个源文件头部无个人隐私注释（本机路径、内部频道名）
- [ ] `.gitignore` 覆盖 `node_modules/`、`Intermediate/`、`Binaries/`、`Saved/`、`build/`、`*.tsx2umg.mjs`
- [ ] `README.md` 有：一句话定位、三张图（网页预览 / 烘焙后 UMG / 架构图）、Quickstart（5 条命令）、版本支持矩阵（5.7 已验证，4.27/5.0–5.6/5.9 待适配的如实写）

### 步骤 6：验收门禁（1 天，可并行）

新仓库首次"外部验证"必须做到：

1. `Host/` 编译通过（UE 5.7）：`Build.bat HostEditor Win64 Development -Project=Host/Host.uproject`
2. 端到端：`check → ir → preview（截网页图）→ bake → shot（截 UMG 图）`全部 exit 0
3. 幂等：同一页连烘两次，第二次 `assetsReimported=2`、无报错
4. 干净克隆：`git clone` 到新目录 + `npm ci` + 上述 1–3 重跑
5. CI：`node-ci.yml` 跑 `tsc --noEmit` + `check`（不需要引擎）；`build-ue57.yml` 只在 tag 或手动触发（自托管 runner 或带引擎缓存的机器）

---

## 4. 软著材料（与新仓库解耦，直接从代码快照生成）

### 4.1 材料清单

| 材料 | 要求 | 来源 |
|---|---|---|
| 申请表 | 中国版权保护中心线上填报（R11 表） | 手工填：软件全称/简称、版本 V1.0、开发完成日、首次发表日（**开源前登记则填"未发表"**）、权利取得方式=原始取得 |
| 源程序 | 前 30 页 + 后 30 页（每页 ≥50 行，页眉写"软件名称 + 版本 + 页码"）；不足 60 页则交全部 | 脚本从 `Plugins/` + `tools/` 抽取，见 §4.2 |
| 文档 | 设计说明书 + 用户手册（可合成一本，30–60 页），含架构图、流程图、界面截图 | `docs/design.md` 改写 + 三张截图 |
| 身份证明 | 个人：身份证正反面；公司：营业执照 | — |
| 权利归属 | 个人独立开发则无需额外材料；若公司名下需在职/委托开发协议 | — |

当前代码量约 3250 行（C++ 2001 + TS 1250），**不足 60 页×50 行 = 3000 行**，按"交全部源码"提交即可，不需要截取——这对软著反而更省事，也更完整。

### 4.2 生成源程序 PDF 的脚本（放 `tools/soft-copyright/make-source-pdf.mjs`，不进开源仓库或单独放内部仓）

要点：

1. 白名单按扩展名：`.cpp .h .cs .ts .tsx`（`.json` 不进源程序，放文档附录）
2. 按目录顺序拼接，保留文件头注释（证明"每文件的功能说明"）
3. 每页固定 50 行，等宽字体 9pt，A4，页眉左"TSX2UMG 网页模板转虚幻引擎 UMG 蓝图烘焙软件 V1.0"，右"第 N 页"
4. 首页放目录（文件名 + 起始页），末页放总行数统计
5. 输出 `soft-copyright/TSX2UMG-source-V1.0.pdf` 与 `lines.txt`（登记表要填总行数）

### 4.3 时序（关键：登记早于公开）

```
T0  打 tag v0.2.0（源仓库）
T0  抽取新仓库（私有）
T1  解耦 + Host 工程 + CI（私有仓库跑通）
T2  清理扫描 + LICENSE/README
T2  生成软著源程序 PDF + 说明书
T3  提交登记（受理 3–10 个工作日；证书 30–60 天，加急需另付费）
T3+ 受理后：仓库转 public、发 Release、README 加"软著登记号"
```

理由：软著登记表里的"首次发表日期"一旦填了公开日，就锁死了；先登记再开源，你可以填"未发表"，后续开源不影响权利，也避免"公开在先"引发的任何争议（和专利那条线正好相反，专利必须先申请后公开）。

### 4.4 登记≠公开代码

软著登记提交的源码进入版权中心存档，**不对外公开**，与仓库是否 public 无关。所以"开源 + 软著"不冲突，只是先后顺序要注意。

---

## 5. 时间表（按 1 人投入估算）

| 阶段 | 工作量 | 产出 | 卡点 |
|---|---|---|---|
| 冻结 + 抽取 | 0.5–1 天 | 私有新仓库（带历史） | filter-repo 是否可用 |
| 解耦 + 目录重排 | 1–1.5 天 | 可独立编译/运行 | `unreal.ts` 项目发现、fixtures 跨平台 |
| Host 工程 + CI | 1 天 | 干净克隆可复现 | 引擎许可（CI 机器需自备 5.7） |
| 清理 + 文档 + 截图 | 1 天 | 可开源的仓库 | 三张图的观感（当前 UMG 侧还有灰底/缺字，见 §6） |
| 软著材料 | 1–2 天 | PDF + 说明书 | 说明书排版 |
| 登记受理 | 3–10 工作日 | 受理通知书 | — |
| 证书 | 30–60 天 | 登记证书 | — |

**总计：迁移 3–4 天，材料 2 天，之后等证书。**

---

## 6. 迁移前后都要盯的两个技术债（决定开源首发观感）

1. **通道 B 背景纹理全图 0.5 alpha 灰**：已排除"纹理异步编译未完成"（补 `FinishCachePlatformData + UpdateResource + 重新保存` 后像素不变）。开源前必须收敛，否则 README 的第一张图就是坏的。下一步动作：在 `TSX2UMGShot.cpp` 里打印 `Brush.GetResourceObject()` 的真实对象名与 `GetResourceSizeBytes()`，确认 Slate 是否拿到 `UTexture2D`。
2. **`F_Title` 用 `UFontFace` 单独渲染中文/拉丁都出缺字方框**：大概率要走 `UFont`（`FontCacheType=Runtime` + `CompositeFont` 挂该 face）。这条不修，README 里"支持自定义字体"就是假的。

建议：**这两条修完再登记**——软著说明书里要放截图，图是坏的会跟着进档案。若时间紧，可先登记（源码与图无关），但开源必须等修完。

---

## 7. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 开源后被 fork 商用 | 中 | Apache-2.0 专利条款 + 商标（可选）+ 生态/文档领先 |
| 子模块指针漂移，两仓不同步 | 中 | `puerts-web` 只 bump tag；CI 校验 submodule sha 与 `tsx2umg@tag` 一致 |
| 软著登记名称/版本与仓库不一致 | 低 | V1.0 固定；登记后版本号变更走"版本变更登记" |
| 字体/贴图随仓库外泄 | 高（法律） | `.gitignore` + 提交前 `git grep "\.ttf"` 门禁；fixtures 只生成不提交 |
| 引擎版本适配没做完就开源，被提 issue 淹没 | 中 | README 写清支持矩阵；`#error` 未适配版本；issue 模板要求附 `tsx2umg-report` |
| 个人 vs 公司权利归属不清 | 高 | 若用公司资源/在职开发，走公司名下并补职务开发证明；否则一律个人 |

---

## 8. 一页 checklist（可直接照做）

- [ ] 源仓库打 tag `v0.2.0` 并 push
- [ ] `filter-repo` 抽取 → 私有仓库 `livingyang/tsx2umg`
- [ ] 目录重排为 `Plugins/` + `tools/tsx2umg/` + `Host/` + `docs/`
- [ ] `unreal.ts` / `shot-web.ts` / fixtures 去 Windows 硬编码
- [ ] `Host/` UE 5.7 编译通过，端到端 5 条命令 exit 0
- [ ] 清理扫描全 0 命中；LICENSE/README/CONTRIBUTING 就位
- [ ] `puerts-web` 改成 submodule 消费，文档去重
- [ ] 生成软著源程序 PDF（全部源码 + 行数统计）+ 说明书
- [ ] 提交软著登记，记下受理号
- [ ] 受理后转 public，README 挂登记号
- [ ] （并行）修通道 B 灰底 + 字体复合，再更新 README 截图

