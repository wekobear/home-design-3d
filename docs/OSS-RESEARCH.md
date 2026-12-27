# 软装与隐蔽工程的开源调研

2026-12-24 用 `gh api repos/<owner>/<repo>` 和 `gh api repos/<owner>/<repo>/license` 交叉核对 SPDX 标识。末列为当次 LICENSE 文件的 Git blob SHA 前 12 位。

| 项目和许可证原文 | SPDX | 借鉴的设计思路 | 文件指纹 |
| --- | --- | --- | --- |
| [house-plan-designer](https://github.com/ZWD11/house-plan-designer/blob/main/LICENSE) | MIT | 家具目录、平面布置与立体预览共用同一份方案 | `7aed2710fbc4` |
| [flat-to-3d](https://github.com/Sam1983Aing/flat-to-3d/blob/main/LICENSE) | MIT | 切换投影时保持房间、家具选中状态和空间坐标一致 | `fcdcd862e6bc` |
| [renovation-progress-tracker](https://github.com/JeasonLoop/renovation-progress-tracker/blob/main/LICENSE) | MIT | 按房间和工种组织施工信息，预留验收照片位置 | `6adf36233c5c` |
| [CreaBIM](https://github.com/chopinregis/CreaBIM/blob/main/LICENSE) | GPL-3.0 | 仅参考同一建筑模型分层查看的产品概念 | `f288702d2fa1` |

四个项目均未引入源代码、依赖、模型或图片。CreaBIM 只查仓库元数据和许可证，禁止复制代码。若后续引入上述 MIT 项目的代码，须随副本保留对应版权声明和许可全文。新增家具使用本项目自行构造的几何体，沿用的 GLB 授权见 [模型许可](../app/public/models/kenney-furniture-kit-License.txt)。

公开版的管线数据是按户型构造的示例。替换时遵循 [字段说明](../app/src/data/mepPipelines.json) 中的坐标与单位约定，公开构建会包含该文件的数据。真实验收照片与个人记录应留在私有资料中。
