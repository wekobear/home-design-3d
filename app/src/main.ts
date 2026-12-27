// 公开版入口：只含公开功能（户型浏览 / 软装编辑 / 方案 / 分享），
// 不引用家庭档案（archivePanel 与私有数据不进公开 bundle）。

import { startApp } from './appBoot';
import { createHomeView } from './scene/homeView';
import './styles/home.css';

window.addEventListener('DOMContentLoaded', () => startApp(null, createHomeView));
