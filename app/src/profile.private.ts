// 私有本地版配置：沿用历史 localStorage 前缀（业主本地方案/水电记录不丢失），
// 并继续接受旧 schema 的导入文件（legacyhome.layout/1）；新保存一律写当前 schema。

export const PLAN_SCHEMA = 'home.layout/1';
export const ACCEPTED_SCHEMAS: readonly string[] = ['home.layout/1', 'legacyhome.layout/1'];
export const STORE_PREFIX = 'legacyhome';
