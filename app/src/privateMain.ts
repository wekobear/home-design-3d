import { startApp } from './appBoot';
import { createHomeView } from './scene/homeView';
import './styles/home.css';
import { createArchivePanel } from './ui/archivePanel';
import type { ArchiveData } from './types/furniture';

window.addEventListener('DOMContentLoaded', () =>
  startApp({
    load: async () => {
      const res = await fetch('data/archive.json');
      if (!res.ok) throw new Error(`data/archive.json -> HTTP ${res.status}`);
      return res.json() as Promise<ArchiveData>;
    },
    create: createArchivePanel
  }, createHomeView)
);
