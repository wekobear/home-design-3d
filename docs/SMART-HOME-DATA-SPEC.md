# 智能家居接入指南

打开顶部的「全屋智能」即可试用。「猫咪在哪」显示两只猫的定位和停留分布。首次进入显示 **本地演示模拟**。灯光、温湿度、冰箱、扫地机、摄像头机位、两只猫和人体传感器的初值均为本地样例。开关不会触发家里的设备。点「接入设置」可给两只猫改名，也可切换数据来源。

| 数据来源 | 数据从哪里来 | 可以做什么 |
| --- | --- | --- |
| 本地演示模拟 | [演示配置](../app/src/data/smartHomeDefaults.json)和本地计时器 | 体验全部交互，包括模拟冰箱门告警、双猫走动与暂停 |
| Home Assistant（HA） | HA 实体，通过 REST 和 WebSocket 接入 | 读取状态，向已配置的实体发送设备指令 |
| JSON 轮询 | 个人网关提供的 HTTP(S) JSON 接口 | 每 5 秒读取一次完整状态，只读 |
| Webhook 注入 | 同一网页中的桥接脚本派发事件 | 每次事件带一份完整状态，只读 |

真实模式会清空演示读数。**只有收到至少一组有效状态才显示已接入**。未配置、未匹配或离线会提示原因，缺少的字段显示为「—」或未知。关闭抽屉或切换到其他模式时会断开接入并恢复原来的户型照明，再次打开按保存的设置连接。

## 先接一盏灯

1. 在 Home Assistant 中完成米家接入。可使用小米官方 [Xiaomi Home](https://github.com/XiaoMi/ha_xiaomi_home) 或社区 [Xiaomi Miot Auto](https://github.com/al-one/hass-xiaomi-miot)。已经能在 HA 控制的设备无需重新配网。
2. 打开 HA 的「开发者工具 → 状态」，找到客厅灯，复制实体 ID。示例中的 `light.living_main` 需要换成自己看到的 ID。
3. 在 HA 个人资料的安全设置中创建长期访问令牌。在本页「接入设置」选择 Home Assistant，填入 HA 根地址和 Token。地址须包含协议和必要的端口，末尾不用加 `/api`。
4. 将「实体 ID 映射」替换成下面这一行，改好右侧的 ID，点「测试连接」。看到匹配结果再点「保存并应用」。测试只读取状态，保存后在灯光页操作会控制实际设备。

```json
{ "light.living.main": "light.living_main" }
```

如果灯具只支持开关，可填入 `switch` 域的实体，调光和色温滑杆会禁用。其他灯具的亮度与色温范围以设备实际能力为准。「回家、观影、晚安、全关」作用于当前可读取的映射灯光，选「全关」也会关闭房间以外的映射灯。

## 扩展到其他设备

左边是本页固定的设备键，右边换成 HA 中的实体 ID。删除家中没有的项目。设置页「载入示例映射」可以恢复十个房间的完整模板。

```json
{
  "light.living.main": "light.living_main",
  "light.living.strip": "light.living_strip",
  "light.master_bedroom.mood": "light.master_bedroom_mood",
  "climate": "climate.living",
  "temperature": "sensor.living_temperature",
  "humidity": "sensor.living_humidity",
  "fridge.fresh": "number.fridge_fresh",
  "fridge.frozen": "number.fridge_frozen",
  "fridge.mode": "select.fridge_mode",
  "fridge.door": "binary_sensor.fridge_door",
  "vacuum": "vacuum.robot",
  "battery": "sensor.robot_battery",
  "area": "sensor.robot_area",
  "clean.living": "script.clean_living",
  "camera.living": "camera.living",
  "camera.entry": "camera.entry",
  "camera.nest": "camera.nest",
  "presence.living": "binary_sensor.living_presence",
  "presence.master_bedroom": "binary_sensor.master_bedroom_presence",
  "cat.orange": "sensor.cat_orange",
  "cat.black": "sensor.cat_black"
}
```

| 设备 | HA 状态与控制方式 |
| --- | --- |
| 房间灯光 | `light.<房间>.main` 是主灯，`strip` 是灯带，`mood` 是氛围灯。将 HA 的 `brightness` 从 0–255 换算为百分比，优先读 `color_temp_kelvin`，兼容旧 `color_temp`。调用 [light.turn_on / turn_off](https://www.home-assistant.io/integrations/light/)，调节时使用 `brightness_pct` 或 `color_temp_kelvin`。 |
| 客厅空调 | [climate](https://www.home-assistant.io/integrations/climate/) 的状态表示运行模式，`temperature` 属性为设定值。当前温湿度优先读独立传感器，否则读 `current_temperature` 和 `current_humidity`。支持开关、`set_hvac_mode`、`set_temperature`，温度单位为摄氏度。 |
| 冰箱 | 分别使用两个 `number` 实体、一个 `select` 模式实体和一个门磁。门磁 `on` 表示门未关。模式选项要与 `normal / fast / eco` 一致。米家型号命名不同可先在 HA 用模板实体统一。 |
| 扫地机 | 用 [vacuum](https://www.home-assistant.io/integrations/vacuum/) 的 `start / pause / return_to_base`。选房清扫调用对应的 `script.turn_on`，在 HA 里先按机型建好分区清扫脚本。电量和面积也可从 `battery_level / cleaned_area` 属性读取。只有自定义属性 `floor_point` 返回本户型坐标才绘制真实位置。 |
| 摄像头 | HA `camera` 的 `idle / streaming / recording` 视为在线，也可映射在线状态的 `binary_sensor`。机位和视角锥只表示在户型里的示意方向。点击机位或「预览」单独配置 MJPEG / JPEG 本地代理地址，演示模式只显示占位画面。 |
| 人体存在 | 每个房间一个 `presence.<房间>`，`binary_sensor` 的 `on / off` 对应有人和无人。 |
| 猫咪定位 | 每只猫分别映射一个 `sensor` 或 `input_select`，状态是下表中的位置键。HA 的 `last_changed` 用作最后一次位置变化时间。 |

## 房间与猫位规则

| 名称 | 位置键 | 名称 | 位置键 |
| --- | --- | --- | --- |
| 客厅 | `living` | 主卧 | `master_bedroom` |
| 次卧 | `bedroom_b` | 书房 | `study` |
| 厨房 | `kitchen` | 阳台 | `balcony_living` |
| 玄关 | `entry` | 主卫 | `bath_main` |
| 次卫干区 | `bath_second_dry` | 次卫湿区 | `bath_second_wet` |
| 猫爬架（仅猫位） | `tower` | | |

- 毫米波人体存在数据只表示有人或无人。两只猫要分别有可识别个体的数据源，例如各自的项圈标签。可以在 HA 中用模板传感器把每只猫最近触发的接收器转成房间键。没有可靠读数时返回 `unknown`。本页不会据人体存在猜测是哪只猫。
- 真实猫位气泡锚定在房间或猫爬架示意点。停留条按本页有效观测累计，在浏览器本地午夜清零。断线或关闭抽屉期间不累计。同一页面重开同一数据源可继续统计，刷新页面或更换来源会重新计时，不补算此前的历史。
- 扫地机坐标是房屋平面上的 `[x,z]`，单位为米，见 [房间边界](../app/src/data/house.json)。设备地图需要先在网关完成原点、方向和比例换算。没有坐标时只显示设备读数。演示路径覆盖 8 个可通行区域，绕开模型中没有连通入口的次卫干湿区。

## JSON 轮询与 Webhook

两种方式使用相同的**完整快照**。可以只发一个设备，下一份快照里缺失的设备会恢复未知。使用 JSON 布尔值和数字，避免把它们写成字符串。下面的内容也可直接用作测试响应。

```json
{
  "light.living.main": { "on": true, "brightness": 80, "kelvin": 3500 },
  "climate": { "on": true, "mode": "cool", "target": 25, "current": 26.2, "humidity": 56 },
  "fridge": { "fresh": 4, "frozen": -18, "mode": "normal", "door": false },
  "vacuum": { "status": "cleaning", "battery": 84, "area": 12.5, "point": [1.2, -2.8] },
  "camera.living": true,
  "camera.entry": false,
  "camera.nest": true,
  "presence.living": true,
  "presence.study": false,
  "cat.orange": { "room": "master_bedroom" },
  "cat.black": { "room": "tower" }
}
```

- 亮度为 0–100%，面板色温为 2700–6500 K。空调模式为 `cool / heat / dry`，冰箱模式为 `normal / fast / eco`。温度为 °C，湿度与电量为百分比，清扫面积为平方米。
- 扫地机状态支持 `docked / cleaning / paused / returning / idle / error`。连续清扫坐标会连接成轨迹。
- 猫位可以再附上 `lastSeen`，使用 Unix 毫秒时间戳。缺省时采用本页首次观测到这次位置变化的时间。

**已有可访问的接口**时，在「JSON 轮询」填入返回上述对象的 GET 地址即可。通用 JSON 请求不会携带 HA 令牌。

**只有 Webhook 推送**时，让本地网关接收 POST，保存最新快照供页面轮询。若已有同页桥接脚本，也可选「Webhook 注入」，由脚本将接收到的最新完整对象作为 `detail` 传入。静态网页本身不监听 HTTP POST。打开抽屉后每隔不到 60 秒发送一次，超时显示断线。

```js
window.dispatchEvent(new CustomEvent('smart-home:snapshot', {
  detail: {
    'presence.living': true,
    'cat.orange': { room: 'living', lastSeen: Date.now() },
    'cat.black': { room: 'tower', lastSeen: Date.now() }
  }
}))
```

## 连接与排查

- 测试连接只验证 REST 或 JSON 能否读到匹配状态。HA 使用 [REST API](https://developers.home-assistant.io/docs/api/rest/) 的 `GET /api/states` 和 `POST /api/services/<domain>/<service>`。命令后重新读取状态。若读不到数据，先检查 Token、实体 ID 和实体在 HA 里是否可用。
- 看到「HA · 实时」表示 [WebSocket API](https://developers.home-assistant.io/docs/api/websocket/) 已在 `/api/websocket` 完成授权并确认订阅 `state_changed`。页面每 30 秒同步完整状态。连接中断时改用 5 秒 REST 轮询，并尝试恢复订阅。
- 跨域访问需要 HA 或代理允许当前页面来源。HTTPS 页面连接局域网服务时建议使用支持 HTTPS 和 WebSocket 升级的本地反向代理。
- 地址、实体映射、昵称和 Token 只保存在当前浏览器、当前站点的 `localStorage` 键 `smart-home.settings.v1` 中。分享预览没有智能家居入口。更改 HA 地址需重新填写 Token。切回演示会保留设置，点「清除本机接入信息」可移除令牌、映射自定义项和代理地址。请勿把令牌填入 URL、映射或分享文本。

实现时参考了 MIT 许可的 [house-control](https://github.com/0xProbabillity/house-control) 的灯光状态换算和 HA 实体接入思路。本模块按本项目户型和协议独立实现。
