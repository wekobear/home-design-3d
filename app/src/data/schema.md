# 户型数据

户型采用米制三维坐标，平面位置为 `[x, z]`，高度为 `y`。可编辑的房间、墙和门窗格式见[项目数据说明](../../../docs/DESIGN-PROJECTS.md)，完整文件见[示例项目](../../../docs/examples/reading-flat.project.json)。

- [默认户型](house.json) 定义墙体、门窗、房间和初始视角。
- [默认布局](default-layout.json) 存储可编辑的家具。
- [家具目录](furnitureCatalog.ts) 注册内置资产和配色。
- [示例管线](mepPipelines.json) 和 [智能设备](smartHomeDefaults.json) 提供演示数据。
