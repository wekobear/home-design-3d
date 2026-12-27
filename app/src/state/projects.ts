import { STORE_PREFIX } from '@profile';
import { readProject, type DesignProject } from '../data/designProject';

const prefix = STORE_PREFIX + '.project.';
export const projectId = (search: string) => {
  const id = new URLSearchParams(search).get('project');
  return id && /^[a-z0-9-]{8,50}$/.test(id) ? id : null;
};
export function loadProject(id: string) {
  const raw = localStorage.getItem(prefix + id);
  if (!raw) throw new Error('当前浏览器找不到该项目，请导入项目文件');
  return readProject(JSON.parse(raw));
}
export function projects() {
  const list: { id: string; name: string }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      try {
        list.push({ id, name: loadProject(id).name });
      } catch {
        /* Preserve unreadable records. */
      }
    }
  } catch {
    /* Storage disabled. The built-in home remains usable. */
  }
  return list.sort((a, b) => b.id.localeCompare(a.id));
}

export function createProject(input: DesignProject) {
  const project = readProject(input);
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  try {
    localStorage.setItem(prefix + id, JSON.stringify(project));
  } catch {
    throw new Error('无法保存新项目，请检查浏览器存储空间和权限');
  }
  return id;
}
