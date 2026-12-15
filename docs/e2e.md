# E2E 与截图测试指南

位置:`apps/web/tests/e2e/`(约 50 个 spec、230+ 用例),Playwright + chromium,跑在 `pnpm preview`(localhost:4173)上。

## 常用命令(在 `apps/web` 下执行)

| 目的           | 命令                                                      |
| -------------- | --------------------------------------------------------- |
| 全量本地跑     | `pnpm test:e2e`(pretest 钩子自动 `VITE_E2E=1 vite build`) |
| 看全部用例清单 | `pnpm test:e2e:list`                                      |
| 按关键词过滤   | `pnpm exec playwright test --grep '关键词'`               |
| 单文件         | `pnpm exec playwright test priority-matrix`               |
| 交互式 UI      | `pnpm test:e2e:ui`                                        |

注意:本地跑 e2e 前先停掉占用 5173/3001 的 dev server(preview 会继承代理);测试 dist 必须是 `VITE_E2E=1` 构建,否则 preview 进空项目中心、全部用例卡页面加载。

## CI 结构(`.github/workflows/ci.yml`,2026-12-15 起)

- `quality`(lint/typecheck/单测/build)与 e2e **并行**,不再串行等待。
- 主套件:**4 个 shard 并行**(`--shard=x/4`),每 shard `workers: 2`;报告按 `playwright-report-shard-N` 上传。
- perf 守护:`@perf` 标记的 2 个用例**单独 job 串行跑**(`--grep '@perf' --workers=1`)。它们测每帧渲染耗时,并行 worker 会抢 CPU 污染测量;改造前它们曾迫使整个套件 CI 上 `workers: 1`。
- Playwright 浏览器走 actions/cache(随 `pnpm-lock.yaml` 失效),系统依赖每次 `install-deps`。
- CI `retries: 1`:重试通过的用例在 check 里会标 **flaky**——反复 flaky 要当真修,别当环境噪音。

## 约定

- **截图基线**(`toHaveScreenshot`)全平台共享一份 PNG(`snapshotPathTemplate` 去平台后缀),只在 CI(linux + chromium)环境有效;本地像素 diff 先当环境性差异,不要随手 `--update-snapshots` 污染基线。CI 环境重生成走手动工作流 `Regenerate screenshot baselines`。
- **perf 断言是相对指标**:滚动帧耗时中位数 ÷ 同机空闲帧耗时中位数 ≤ 12(perf.spec.ts),机器无关;不再用绝对 FPS(历史校准值 CI 8 / 本地 20 已废弃)。
- **启动期不得发真实网络请求**(须 VITE_E2E 门控),smoke 用例断言零 console error。
- 新增用例选择器约定:卡片不用 `role="row"`、非抽屉组件不用 `<aside>`(它们是既有用例的定位符)。
