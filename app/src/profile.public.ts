// 公开构建配置（默认）：无任何身份标识的 schema / 存储前缀。
// 分享链接的紧凑格式（{v:1,...}）本身不含 schema 字符串，公开站可直接打开历史分享链接。
// 历史兼容（线上同源旧版协议常量，机器识别码而非小区名称，允许精确出现）：
//  - ACCEPTED_SCHEMAS 接受旧 schema 'legacyhome.layout/1'：业主旧备份 JSON 可直接导入，保存时统一写当前 schema；
//  - planStore 首次加载只读旧键 'legacyhome.planStore.v1' 做一次性迁移（见 state/planStore.ts），
//    旧键保留为源、绝不写回；'legacyhome.utilityRecords.v1'（水电）等其余旧键一律不读不写。

export const PLAN_SCHEMA = 'home.layout/1';
export const ACCEPTED_SCHEMAS: readonly string[] = ['home.layout/1', 'legacyhome.layout/1'];
export const STORE_PREFIX = 'home3d';
