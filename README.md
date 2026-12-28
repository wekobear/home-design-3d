# Home Design 3D · 3D 家居设计 v0.8.0

在浏览器里查看 3D 户型、布置家具、绘制定制柜并比较设计方案。支持手机触控与桌面操作。内置一套完整住宅和一套带 L 形起居厅的示例项目。

## 快速开始

使用 Node.js 24 和 npm，在项目根目录运行以下命令。

```bash
npm ci --prefix app
npm run dev --prefix app -- --host 127.0.0.1
```

打开终端显示的网址，点「2D 平面」上的房间即可进入室内。也可以在网址末尾加上 `#drawing` 查看示例彩平、加上 `#walkthrough` 进入客厅，或加上 `#sun` 打开光照面板。

进入「软装搭配 → 切换项目」后，可以从房间尺寸新建户型，也可以导入[示例项目](docs/examples/reading-flat.project.json)。

| 功能 | 可以做什么 |
| --- | --- |
| 3D 漫游 | 查看全屋或进入房间，用摇杆或 WASD 移动，拖动视角或开启 360° 环视 |
| 光照与材质 | 按节气和时刻模拟日照，调整朝向、纬度、灯光亮度与色温，预览地面和家具材质 |
| 视图样式 | 3D 剖视与白模，2D 彩色平面与 CAD 线稿，可一键按图布置示例软装 |
| 软装搭配 | 两点测量、布局检查、贴墙画柜、调整分格与配色、同视角对比。拖动家具时实时预览，松手确认，按 Esc 取消 |
| 项目复用 | 跨户型家具模板、方案保存与撤销、项目 JSON 导入导出 |
| X 光与全屋智能 | 在内置住宅查看示例管线、体验灯光与家电控制 |

[设计师使用指南](docs/DESIGN-PROJECTS.md) · [操作与素材说明](app/README.md) · [智能家居接入](docs/SMART-HOME-DATA-SPEC.md)

## 数据与分享

内置住宅使用示例日照参数（北纬 30°、东经 120°），模拟未计入楼外遮挡。项目和草稿保存在当前浏览器。交接自定义户型时，导出包含户型和当前方案的项目 JSON。内置住宅的只读分享链接默认指向当前站点。管线、智能设备和家具尺寸供演示使用。

本地档案功能附带一份虚构示例清单。运行 `npm run dev:private --prefix app` 后打开 [本地档案](http://127.0.0.1:5174/private.html)。如需录入自己的资料，将 `app/sample-archive/` 复制为 `app/private/`，修改其中的 `data/archive.json` 并将附件放在 `reference/` 下。`app/private/` 已在 Git 中忽略。

## 构建和验证

```bash
npm run build --prefix app
npm test --prefix app
```

公开站点只发布 `app/dist/`。构建过程会校验产物清单和本地档案隔离。浏览器测试默认使用本机 Google Chrome，也可通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定 Chromium 可执行文件。

家具模型的来源和许可见 [Kenney Furniture Kit](app/public/models/kenney-furniture-kit-License.txt)。室内陈设模型 `interior.glb` 由 Blender 脚本生成，重建与对齐说明见[操作与素材说明](app/README.md)。
