import { mountSmartHomeModule } from './smarthome';
import { createCutaway, lightFloors, makePlinth, originalMap } from './scene/presentation';
import { makeFittings } from './scene/fittings';
import type { createHomeView, HomeLighting } from './scene/homeView';
import { createViewTools } from './ui/viewTools';
import * as THREE from 'three';
import modelsPack from 'virtual:models-pack';
import type { HouseData, RoomData } from './types/house';
import type { ArchiveData, LayoutPlan } from './types/furniture';
import rawHouseData from './data/house.json';
import { layoutCatalog as catalog } from './data/furnitureCatalog';
import { createGuides, fitsRoom, roomAt, wallFootprints } from './scene/furnitureStaging';
import { createMepXrayLayer } from './scene/mepXrayLayer';
import { createXrayPanel } from './ui/xrayPanel';
import { icon } from './ui/icons';
import rawDefaultPlan from './data/default-layout.json';
import { buildWalls } from './scene/walls';
import { buildFloors } from './scene/floors';
import { buildOpenings } from './scene/openings';
import { createCameraRig, frameFootprint, projectionFlight, type CameraRig, type ViewMode } from './scene/camera';
import { flyTo, type FlyHandle } from './scene/flyTo';
import { createRoomLabels } from './ui/labels';
import { createNavBar, DISPLAY_NAMES, useProjectNames } from './ui/navbar';
import { FurnitureLayer } from './scene/furniture';
import { EditorStore } from './state/editorStore';
import { planStore, setPlanProject } from './state/planStore';
import { decodeSharePayload, validatePlan, viewParams, PLAN_SCHEMA } from './data/planSchema';
import { fitMobileCanvas } from './ui/mobileViewport';
import { createSidePanel } from './ui/sidePanel';
import { createStagingPanel } from './ui/stagingPanel';
import { createPlanPanel } from './ui/planPanel';
import { button, el } from './ui/dom';
import './styles/workspace.css';
import { toast } from './ui/toast';
import { projectId, loadProject } from './state/projects';
import { boundsOf, type DesignProject } from './data/designProject';
import { createProjectPanel } from './ui/projectPanel';
import { createMeasure } from './scene/measure';
import type { Point2D } from './types/house';

export interface ArchiveFeature {
  load(): Promise<ArchiveData>;
  create(opts: { root: HTMLElement; archive: ArchiveData; rooms: RoomData[] }): { refresh(): void };
}

export function startApp(archive: ArchiveFeature | null, homeView?: typeof createHomeView): void {
  const container = document.getElementById('canvas-container');
  if (!container) return;

  let project: DesignProject | undefined;
  const requestedId = projectId(location.search);
  if (requestedId) {
    try { project = loadProject(requestedId); }
    catch (e) { toast((e as Error).message, 'error', 6000); }
  }
  const id = project ? requestedId : null;
  setPlanProject(id);
  const houseData = project?.house ?? rawHouseData as unknown as HouseData;
  const defaultPlan = project?.plan ?? rawDefaultPlan as unknown as LayoutPlan;
  const footprint = boundsOf([...houseData.walls.flatMap(w => w.points),...houseData.rooms.flatMap(r=>r.boundary)]);
  const map = project ? { span:Math.max(footprint.width,footprint.depth)+4,centerX:footprint.cx,centerZ:footprint.cz } : originalMap;
  const OVERVIEW_TARGET = new THREE.Vector3(map.centerX,0,map.centerZ);
  const height = Math.max(...houseData.walls.map(w=>w.height));
  const houseFrame = houseData.walls.flatMap(wall => wall.points.flatMap(([x, z]) =>
    [new THREE.Vector3(x, 0, z), new THREE.Vector3(x, wall.height, z)]));
  const roomFrames = new Map(houseData.rooms.map(room => [room.id, room.boundary.flatMap(([x, z]) =>
    [new THREE.Vector3(x, 0, z), new THREE.Vector3(x, height, z)])]));
  if (project) {
    useProjectNames(houseData.rooms);
    document.title = project.name + ' · 软装设计';
    const title = document.querySelector('.hud-title');
    if (title?.firstChild) title.firstChild.textContent = project.name;
    document.body.classList.add('custom-project');
    document.querySelector('#panel-entries [data-tab="archive"]')?.remove();
  }
  const mobileMedia = window.matchMedia('(max-width: 700px), (pointer: coarse)');
  const scene = new THREE.Scene();
  const surface = container.querySelector('canvas')!;
  const context = surface.getContext('webgl2', { alpha: true, antialias: true });
  if (!context) {
    document.body.classList.add('no-webgl');
    const loading = document.getElementById('loading')!;
    loading.replaceChildren(el('strong', '', '当前浏览器无法显示 3D 户型'),
      el('span', 'loading-sub', '请在 Safari 或 Chrome 中打开，并启用硬件加速。'));
    return;
  }
  const renderer = new THREE.WebGLRenderer({ canvas: surface, context, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  const fitCanvas = fitMobileCanvas(container, mobileMedia);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  const walls = buildWalls(houseData.walls, houseData.openings);
  const windows = buildOpenings(houseData.openings, houseData.walls);
  const doors = buildOpenings(houseData.openings, houseData.walls, 'door');
  if (doors.children.length) windows.add(...doors.children);
  if (project) {
    for (const obj of [...walls.children,...windows.children]) {
      if (obj.userData.outward) {
        const normal = new THREE.Vector2(Math.sin(obj.rotation.y),Math.cos(obj.rotation.y));
        if (normal.dot(new THREE.Vector2(obj.position.x-map.centerX,obj.position.z-map.centerZ))<0) normal.negate();
        obj.userData.outward=normal;
      }
    }
  }
  const cutaway = createCutaway(walls, windows);
  let fullHeight = false;
  let overview: HomeLighting = null;
  let overviewRoom: RoomData | undefined;
  const sun = new THREE.DirectionalLight(0xfff2df, 2.05);
  sun.position.set(-6, 10, 3);
  scene.add(new THREE.HemisphereLight(0xfff9ff, 0xa3b0d2, 1.7), sun, walls, windows);
  const urlParams = viewParams(location.search);
  if (id) urlParams.set('project', id);
  const query = urlParams.size ? '?' + urlParams : '';
  if (location.search !== query && location.protocol !== 'file:') {
    history.replaceState(history.state, '', location.pathname + query + location.hash);
  }
  const labelsVisible = urlParams.get('labels') === '1';
  const labelLayer = createRoomLabels(houseData.rooms, container,!project);
  scene.add(labelLayer.labelGroup);
  labelLayer.setVisible(labelsVisible);

  let rig: CameraRig = createCameraRig(urlParams.get('top') === '1' ? 'top' : 'iso', renderer.domElement, houseData.meta);
  if (urlParams.get('hideHud') === '1') {
    const hud = document.querySelector<HTMLElement>('.hud');
    if (hud) hud.style.display = 'none';
  }

  const editorStore = new EditorStore();
  const measure = createMeasure(container);
  let frame = 0, flyHandle: FlyHandle | null = null, shareMode = false, autosaveTimer = 0, userMovedCamera = false;
  const requestRender = () => { if (!frame) frame = requestAnimationFrame(animate); };
  let projection: ReturnType<typeof projectionFlight> | null = null;
  const render = () => {
    const inFlight = projection?.(performance.now());
    if (inFlight) requestRender();
    else projection = null;
    const camera = inFlight ?? rig.camera;
    cutaway(camera, rig.controls.target, fullHeight || !!overview, rig.mode === 'top' && !inFlight);
    renderer.render(scene, camera);
    guides.project(camera, surface);
    measure.project(camera, surface);
    labelLayer.render(scene, camera);
  };

  const roomById = new Map<string, RoomData>(houseData.rooms.map(r => [r.id, r]));
  const roomIds = new Set(roomById.keys());
  const solidWalls = wallFootprints(walls);
  const validate = (data: unknown) => validatePlan(data, catalog, roomIds,
    item => fitsRoom(item, roomById.get(item.roomId)!, solidWalls));
  const layer = new FurnitureLayer(catalog, name => toast(`「${name}」模型加载失败，已跳过该物件`, 'error', 6000), modelsPack);
  scene.add(layer.group);

  const stripPlanHash = () => { if (location.hash.startsWith('#plan=')) history.replaceState(null, '', location.pathname + location.search); };
  function confirmReplacement(action: string) {
    if (!shareMode) return !editorStore.dirty || window.confirm(`当前有未保存修改，${action}将丢弃这些修改。继续？`);
    // A read-only preview has its own clean editor session. Check the local
    // copy at the point of replacement, including changes made in another tab.
    const { autosave } = planStore.workingCopy(defaultPlan);
    return !autosave?.dirty || window.confirm(
      `本地方案「${autosave.name}」有未保存的草稿（${autosave.items.length} 件家具）。${action}将丢弃这份草稿。\n选择“取消”可保留草稿，退出分享后继续编辑。确定继续？`);
  }

  function loadFromPlanSource(name: string, items: unknown, originPlanId: string | null, markDirty = false): boolean {
    const res = validate({ schema: PLAN_SCHEMA, name, updatedAt: new Date().toISOString(), items });
    if (!res.ok) return false;
    editorStore.setAll(res.plan.items, { planName: res.plan.name, originPlanId, resetHistory: true, markDirty });
    return true;
  }

  function startupLocal(): void {
    const { current, autosave } = planStore.workingCopy(defaultPlan);
    if (autosave) {
      if (loadFromPlanSource(autosave.name, autosave.items, current?.id ?? null, autosave.dirty)) return;
      toast('草稿数据无效，已保留原存档', 'error');
    }
    if (current && loadFromPlanSource(current.name, current.items, current.id)) return;
    if (!loadFromPlanSource(defaultPlan.name, defaultPlan.items, null)) {
      editorStore.setAll([], { planName: '初始示意布局' });
      toast('默认布局数据异常，已载入空场景', 'error');
    }
  }

  function enterSharePreview(payload: string): boolean {
    try {
      const res = validate(decodeSharePayload(payload));
      if (!res.ok) throw new Error(res.errors.join('；'));
      shareMode = true;
      editorStore.setAll(res.plan.items, { planName: `分享·${res.plan.name}`, originPlanId: null, resetHistory: true });
      const banner = document.getElementById('share-banner');
      const text = document.getElementById('share-banner-text');
      if (banner && text) {
        text.textContent = `「${res.plan.name}」（${res.plan.items.length} 件家具）`;
        banner.classList.add('show');
      }
      // The visible share banner already announces the active layout.
      return true;
    } catch (e) {
      toast(`分享链接无效：${(e as Error).message}，已载入本地方案`, 'error', 7000);
      stripPlanHash();
      return false;
    }
  }

  if (location.hash.startsWith('#plan=')) {
    if (!enterSharePreview(location.hash.slice('#plan='.length))) startupLocal();
  } else {
    startupLocal();
  }
  layer.syncItems(editorStore.items, requestRender);

  const floors = buildFloors(houseData.rooms, renderer.capabilities.getMaxAnisotropy(), requestRender, !project);
  const shadeItems = lightFloors(floors, walls, houseData.rooms,map);
  shadeItems(editorStore.items);
  const fittings = project ? new THREE.Group() : makeFittings();
  const plinth = makePlinth(houseData.rooms, walls,map);
  const guides = createGuides(houseData.rooms, solidWalls, container);
  const xray = createMepXrayLayer([
    [walls, .26], [windows, .28], [floors, .38], [plinth, .1], [fittings, .13], [layer.group, .09],
  ], requestRender);
  scene.add(floors, plinth, fittings, guides.group, xray.group);
  const setHomeLighting = homeView?.(scene, walls, floors, windows, project ? {...map,height,rooms:houseData.rooms} : undefined);

  // 拖拽会话
  let dragSession: { itemId: string; pointerId: number; grabOffset: { x: number; z: number }; startClient: { x: number; y: number }; moved: boolean } | null = null;
  function cancelDrag(): void {
    if (!dragSession) return;
    const s = dragSession;
    dragSession = null;
    if (s.moved) editorStore.endInteraction();
    rig.controls.enabled = true;
    try { renderer.domElement.releasePointerCapture(s.pointerId); } catch { /* 忽略 */ }
  }

  let focusedRoom: RoomData | undefined;
  const modeBadge = document.getElementById('current-mode');

  const panButton = button('平移', '', () => setPan(!panActive));
  panButton.id = 'btn-pan';
  panButton.prepend(icon('pan'));
  panButton.setAttribute('aria-label', '固定角度，单指平移');
  const gestures = el('div', 'touch-gestures', undefined, [panButton]);
  container.append(gestures);
  let panActive = false;
  function setPan(active: boolean) {
    panActive = active;
    panButton.setAttribute('aria-pressed', String(active));
    if (rig.mode === 'iso') rig.controls.touches.ONE = active ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }
  function syncGestures() {
    gestures.hidden = !mobileMedia.matches || !navigator.maxTouchPoints || rig.mode !== 'iso'
      || current !== tour || sidePanel.isOpen() || shareMode;
    setPan(!gestures.hidden && panActive);
  }
  mobileMedia.addEventListener('change', syncGestures);

  function syncOverview() {
    syncGestures();
    if (!setHomeLighting) return;
    const nightView = rig.mode === 'iso' && !shareMode;
    const active = current === staging ? (rig.mode === 'top' ? 'blueprint' : 'staging')
      : !nightView ? null : current === smart ? 'smart'
      : current === tour && !sidePanel.isOpen() ? 'tour' : null;
    document.body.classList.toggle('home-overview', !!active || current === smart || current.id === 'xray');
    if (active === overview && (!active || focusedRoom === overviewRoom)) return;
    overview = active;
    overviewRoom = focusedRoom;
    // Finish an outgoing transparency fade before swapping wall materials.
    if (active && xray.group.visible) xray.setActive(false, true);
    setHomeLighting(active, fullHeight, focusedRoom);
    requestRender();
  }

  function isoDestination() {
    const preset = focusedRoom?.cameraIso;
    const target = preset ? new THREE.Vector3(...preset.target) : OVERVIEW_TARGET;
    const nightAngle = homeView && (current === staging || !shareMode) && !preset;
    const pos = preset ? new THREE.Vector3(...preset.pos)
      : nightAngle ? new THREE.Vector3(-11, 11, 8) : new THREE.Vector3(5.1, 16.1, 12.3);
    if (project && !preset) pos.copy(target).add(new THREE.Vector3(-10,11,11));
    const aspect = renderer.domElement.clientWidth / renderer.domElement.clientHeight;
    const points = (focusedRoom && roomFrames.get(focusedRoom.id)) || houseFrame;
    const fit = frameFootprint(points, pos, target, aspect);
    if (project && rig.camera instanceof THREE.PerspectiveCamera) {
      rig.controls.maxDistance=Math.max(80,fit.pos.distanceTo(fit.target)*2);
      rig.camera.far=rig.controls.maxDistance+100;
      rig.camera.updateProjectionMatrix();
    }
    // Leave space for the soft shadow beyond the outer walls.
    if (nightAngle) fit.pos.sub(fit.target).multiplyScalar(1.07).add(fit.target);
    return fit;
  }

  function frameSelection() {
    projection = null;
    const cam = rig.camera;
    if (cam instanceof THREE.OrthographicCamera) {
      const box = new THREE.Box3().setFromPoints((focusedRoom && roomFrames.get(focusedRoom.id)) || houseFrame);
      const center = box.getCenter(new THREE.Vector3());
      rig.controls.target.set(center.x, 0, center.z);
      cam.position.set(center.x, 25, center.z);
      cam.zoom = focusedRoom ? 0.90 * Math.min((cam.right - cam.left) / (box.max.x - box.min.x),
        (cam.top - cam.bottom) / (box.max.z - box.min.z)) : 1;
      cam.updateProjectionMatrix();
    } else {
      const dest = isoDestination();
      cam.position.copy(dest.pos);
      rig.controls.target.copy(dest.target);
    }
    rig.controls.update();
    requestRender();
  }

  function updateViewLabel() {
    document.body.classList.toggle('room-view', !!focusedRoom);
    if (modeBadge) modeBadge.textContent = focusedRoom ? DISPLAY_NAMES[focusedRoom.id] : rig.mode === 'top' ? '户型平面' : '全屋总览';
    updateTools(rig.mode);
    syncOverview();
  }

  const navBar = createNavBar(houseData.rooms, roomId => {
    projection = null;
    userMovedCamera = false;
    focusedRoom = roomId ? roomById.get(roomId) : undefined;
    labelLayer.setActive(roomId);
    cancelDrag();
    flyHandle?.cancel();
    updateViewLabel();
    if (rig.mode === 'top' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) frameSelection();
    else flyHandle = flyTo(rig.camera, rig.controls, isoDestination(), {
      durationMs: mobileMedia.matches ? 350 : 480, bumpHeight: 0.3,
      onFrame: requestRender, onDone: () => { flyHandle = null; }
    });
  }, !project);

  const applyMode = (mode: ViewMode) => {
    cancelDrag();
    flyHandle?.cancel();
    const previous = rig;
    if (mode !== rig.mode) {
      rig.controls.dispose();
      rig = createCameraRig(mode, renderer.domElement, houseData.meta);
    }
    userMovedCamera = false;
    navBar.setActive(focusedRoom?.id ?? null);
    labelLayer.setActive(focusedRoom?.id ?? null);
    document.body.dataset.view = mode;
    // A tap on a pipe also starts OrbitControls. Only actual camera motion
    // should suppress reframing when the inspector closes or changes height.
    let interacting = false;
    rig.controls.addEventListener('start', () => { interacting = true; });
    rig.controls.addEventListener('end', () => { interacting = false; });
    rig.controls.addEventListener('change', () => {
      if (interacting) userMovedCamera = true;
      requestRender();
    });
    updateViewLabel();
    navBar.setVisible(true);
    frameSelection();
    if (previous !== rig && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      projection = projectionFlight(previous, rig, performance.now());
  };

  const updateTools = createViewTools({
    initialLabels: labelsVisible,
    labels(visible) { labelLayer.setVisible(visible); requestRender(); },
    walls(full) {
      fullHeight = full;
      if (overview) setHomeLighting?.(overview, full, focusedRoom);
      requestRender();
    },
    fittings(visible) { fittings.visible = visible; requestRender(); },
    mode(mode) { if (mode !== rig.mode) { editorPanel.design.close(); applyMode(mode); } },
    fit() {
      flyHandle?.cancel();
      setPan(false);
      userMovedCamera = false;
      frameSelection();
    },
    zoom(factor) {
      projection = null;
      flyHandle?.cancel();
      userMovedCamera = true;
      const { camera, controls } = rig;
      if (camera instanceof THREE.OrthographicCamera) {
        camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
        camera.updateProjectionMatrix();
      } else {
        camera.position.sub(controls.target).divideScalar(factor).add(controls.target);
      }
      controls.update();
      requestRender();
    }
  });
  // 侧边面板与私有档案懒加载
  document.querySelector('#panel-entries [data-tab="edit"]')!.lastChild!.textContent = '软装搭配';
  document.querySelector('#btn-toggle-view')!.lastChild!.textContent = '2D 平面';
  const sidePanel = createSidePanel();
  sidePanel.onStateChange(fitCanvas);
  const stageRoot = el('div', 'staging-panel');
  const xrayRoot = el('div', 'xray-panel');
  const editRoot = sidePanel.contentRoot('edit')!;
  const smartHome = mountSmartHomeModule({
    scene, rooms: houseData.rooms, camera: () => rig.camera, container, requestRender,
  }, () => sidePanel.close());
  editRoot.append(stageRoot, xrayRoot, smartHome.panel);
  const xrayPanel = createXrayPanel(xrayRoot, xray);
  const projectPanel = createProjectPanel(id,project?.name??'原始住宅',houseData,editorStore,saveDraft);
  let previewing = false;
  const editorPanel = createStagingPanel({
    house:houseData, initial:defaultPlan, projectEntry:projectPanel.entry, validate, measure,
    top() { if (rig.mode !== 'top') applyMode('top'); },
    onDoors(open) { layer.previewDoors(open ? editorStore.selected : null); requestRender(); },
    preview(items) {
      previewing = !!items;
      const shown = items ?? editorStore.items;
      layer.syncItems(shown,requestRender);
      layer.select(items ? null : editorStore.selectedId);
      guides.update(items ? null : editorStore.selected);
      shadeItems(shown);
      shadowsDirty = false;
      requestRender();
    },
    root: stageRoot, store: editorStore, walls: solidWalls,
    focusRoom(id) {
      if ((focusedRoom || editorPanel.design.active==='check') && focusedRoom?.id !== id)
        document.querySelector<HTMLButtonElement>(`#room-nav [data-room="${id}"]`)?.click();
    },
  });
  const planPanel = createPlanPanel({
    root: sidePanel.contentRoot('plans')!, store: editorStore, validate, isShared: () => shareMode,
    openPanel: () => sidePanel.open('plans'), confirmReplacement,
    onAdopted: () => { if (shareMode) leaveShare(); },
    saveDraft, exportProject: project ? projectPanel.download : undefined,
  });

  if (archive && sidePanel.hasTab('archive')) {
    let archiveLoaded = false;
    sidePanel.onStateChange((open, tab) => {
      if (!open || tab !== 'archive' || archiveLoaded) return;
      archiveLoaded = true;
      archive.load()
        .then(data => archive.create({ root: sidePanel.contentRoot('archive')!, archive: data, rooms: houseData.rooms }))
        .catch(() => {
          sidePanel.contentRoot('archive')?.appendChild(el('div', 'empty-note', '档案数据加载失败，请确认以本地档案模式启动（npm run dev:private）。'));
          toast('档案数据加载失败', 'error', 6000);
        });
    });
  }

  // Workspace modes are independent of camera projection. Further modes can
  // register their own panel, activation hook and canvas tap handler here.
  interface WorkspaceMode {
    id: string;
    name: string;
    glyph: string;
    panel?: HTMLElement;
    activate?: (active: boolean) => void;
    tap?: (event: PointerEvent) => void;
  }
  const tour: WorkspaceMode = { id: 'tour', name: '漫游展示', glyph: 'home' };
  const staging: WorkspaceMode = { id: 'staging', name: '软装搭配', glyph: 'living', panel: stageRoot };
  const smart: WorkspaceMode = {
    id: 'smart', name: '全屋智能', glyph: 'smart', panel: smartHome.panel,
    activate(active) {
      // A fading X-ray still owns the floor materials. Restore them before
      // smart lighting captures those materials, even after rapid switches.
      if (active) xray.setActive(false, true);
      smartHome.activate(active);
    },
  };
  const modes: WorkspaceMode[] = [
    tour, staging,
    {
      id: 'xray', name: 'X 光', glyph: 'layers', panel: xrayRoot,
      activate(active) {
        if (!active) xrayPanel.show();
        xray.setActive(active);
      },
      tap(event) { xrayPanel.show(xray.pick(rig.camera, event, surface.getBoundingClientRect())); },
    },
    smart,
  ];
  const switches = el('nav', 'workspace-switch');
  switches.setAttribute('aria-label', '功能模式');
  document.querySelector('.hud')!.append(switches);
  let current = tour, editMode = false;
  const modeButtons = modes.map(mode => {
    const btn = button(mode.name, '', () => switchWorkspace(mode));
    btn.dataset.workspace = mode.id;
    if (mode.id === 'xray') btn.setAttribute('aria-label', 'X 光隐蔽工程');
    const glyph = icon(mode.glyph);
    if (mode === smart) {
      btn.id = 'smart-entry';
      btn.setAttribute('aria-label', '全屋智能与猫咪追踪');
      btn.setAttribute('aria-controls', smartHome.panel.id);
      glyph.querySelector('path')!.setAttribute('d', 'M8 3h8l5 5v8l-5 5H8l-5-5V8ZM8 11q4-4 8 0m-6 2.5q2-2 4 0M12 16h.01');
    }
    btn.prepend(glyph);
    switches.append(btn);
    return btn;
  });
  const smartEntry = modeButtons[modes.indexOf(smart)];
  function showWorkspace(next: WorkspaceMode) {
    const changed = current !== next;
    if (changed) current.activate?.(false);
    current = next;
    syncOverview();
    if (changed) current.activate?.(true);
    document.body.dataset.workspace = current.id;
    smartEntry.setAttribute('aria-expanded', String(current === smart));
    modes.forEach((mode, i) => {
      if (mode.panel) mode.panel.hidden = mode !== current;
      modeButtons[i].setAttribute('aria-pressed', String(mode === current));
    });
    fitCanvas();
    // Two drawers can occupy the same space, so switching between them may
    // never trigger ResizeObserver. Keep the user's own orbit intact.
    if (changed && homeView && !userMovedCamera && !focusedRoom && rig.mode === 'iso') {
      flyHandle?.cancel();
      frameSelection();
    }
  }
  function switchWorkspace(mode: WorkspaceMode) {
    if (mode === smart && shareMode) return;
    showWorkspace(mode);
    if (mode.panel) {
      sidePanel.open('edit', modeButtons[modes.indexOf(mode)]);
      editRoot.closest('.drawer-body')?.scrollTo(0, 0);
    } else sidePanel.close();
    syncEditMode();
  }
  function syncEditMode(): void {
    const next = current === staging && sidePanel.isOpen() && sidePanel.activeTab() === 'edit' && !shareMode;
    if (next === editMode) return;
    editMode = next;
    if (!editMode) { cancelDrag(); editorPanel.design.close(); editorStore.select(null); }
  }
  const syncReadOnlyPane = () => {
    editorPanel.setReadOnly(shareMode);
    smartEntry.hidden = shareMode || !!project;
    if (project) modeButtons[modes.findIndex(m=>m.id==='xray')].hidden=true;
    syncOverview();
    syncEditMode();
  };
  applyMode(rig.mode);
  sidePanel.onStateChange((open, tab) => {
    if (!open || tab === 'archive') showWorkspace(tour);
    else if (tab === 'plans' || current === tour) showWorkspace(staging);
    syncEditMode();
  });
  syncReadOnlyPane();

  function saveDraft() {
    window.clearTimeout(autosaveTimer);
    autosaveTimer = 0;
    if (shareMode || !editorStore.dirty) return false;
    try {
      planStore.autosave(editorStore.planName, [...editorStore.items], editorStore.originPlanId);
      return true;
    } catch (error) {
      toast('草稿自动保存失败：' + (error as Error).message, 'error', 7000);
      return false;
    }
  }
  // Do not let an older pending draft replace the plan just loaded on reload.
  window.addEventListener('pagehide', () => { if (autosaveTimer) saveDraft(); });
  let shadowsDirty = false;
  if (location.hash === '#design') {
    history.replaceState(null,'',location.pathname+location.search);
    switchWorkspace(staging);
  }
  editorStore.subscribe(() => {
    if (previewing) editorPanel.design.close();
    shadowsDirty = true;
    layer.syncItems(editorStore.items, requestRender);
    layer.select(editorStore.selectedId);
    editorPanel.refresh(guides.update(editorStore.selected));
    planPanel.refresh();
    requestRender();
    if (!shareMode) {
      window.clearTimeout(autosaveTimer);
      if (editorStore.dirty) autosaveTimer = window.setTimeout(saveDraft, 800);
      else saveDraft();
    }
  });

  // 分享横幅与 hash 变更
  function leaveShare() {
    sidePanel.hideShareBanner();
    shareMode = false;
    stripPlanHash();
    syncReadOnlyPane();
    planPanel.refresh();
  }
  document.getElementById('share-banner-save')?.addEventListener('click', () => {
    if (!shareMode) return;
    const base = editorStore.planName.replace(/^分享·/, '') || '来自分享的方案';
    const name = planStore.unusedName(base);
    if (!confirmReplacement(`另存为「${name}」`)) return;
    let saved;
    try { saved = planStore.upsert({ name, items: editorStore.items.map(i => ({ ...i })) }); }
    catch (error) { toast('保存失败：' + (error as Error).message, 'error'); return; }
    editorStore.markSaved(saved.id, saved.name);
    leaveShare();
    toast(`已另存为方案「${saved.name}」（${saved.items.length} 件）`);
  });

  const exitShare = () => {
    // Restore while autosave is still suspended. Exiting preview is read-only.
    startupLocal();
    leaveShare();
    toast('已回到本地方案');
  };
  document.getElementById('share-banner-close')?.addEventListener('click', exitShare);
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#plan=')) location.reload();
    else if (shareMode && !location.hash) exitShare();
  });

  // 3D 拾取与拖拽
  const raycaster = new THREE.Raycaster(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), planeHit = new THREE.Vector3(), ndc = new THREE.Vector2();
  const setRay = (cx: number, cy: number) => {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, rig.camera);
  };
  const raycastGround = (cx: number, cy: number) => { setRay(cx, cy); return raycaster.ray.intersectPlane(groundPlane, planeHit) ? { x: planeHit.x, z: planeHit.z } : null; };
  const canvas = renderer.domElement;

  // Take control before OrbitControls receives the first pointer, even mid-flight.
  const beginGesture = (event: PointerEvent | WheelEvent) => {
    if (projection) { projection = null; render(); }
    if (flyHandle) { flyHandle.cancel(); flyHandle = null; }
    if (rig.mode !== 'iso') return;
    const touch = 'pointerType' in event && event.pointerType === 'touch';
    const controls = rig.controls;
    controls.enableDamping = !touch;
    controls.zoomToCursor = touch;
    // OrbitControls normalizes rotation by canvas height. Cap sensitivity in a short viewport.
    controls.rotateSpeed = touch ? Math.min(.75, canvas.clientHeight / 600) : 1;
    controls.minDistance = touch ? 1.4 : 3;
  };
  canvas.addEventListener('pointerdown', beginGesture, { capture: true });
  canvas.addEventListener('wheel', beginGesture, { capture: true, passive: true });

  // Let OrbitControls keep drags and pinch gestures. A stationary tap selects the
  // visible room beneath the pointer (or returns to the overview on the backdrop).
  let tap: PointerEvent | undefined;
  canvas.addEventListener('pointerdown', ev => {
    tap = !editMode && !panActive && ev.isPrimary && ev.button === 0 ? ev : undefined;
  });
  canvas.addEventListener('pointermove', ev => {
    if (tap && Math.hypot(ev.clientX - tap.clientX, ev.clientY - tap.clientY) > 6) tap = undefined;
  });
  canvas.addEventListener('pointercancel', () => { tap = undefined; });
  canvas.addEventListener('pointerup', ev => {
    if (!tap || ev.pointerId !== tap.pointerId) return;
    tap = undefined;
    if (editMode || !rig.controls.enabled) return;
    if (current.tap) { current.tap(ev); return; }
    setRay(ev.clientX, ev.clientY);
    const tags = Array.from(container.querySelectorAll<HTMLElement>('.room-label'));
    const tag = tags.find(node => {
      const r = node.getBoundingClientRect();
      return r.width > 0 && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top &&
        ev.clientY <= r.bottom && node.style.visibility !== 'hidden';
    });
    const hit = raycaster.intersectObjects(floors.children, false)[0];
    const key = tag?.dataset.targetRoom ?? hit?.object.name.slice('Floor_'.length) ?? '__all__';
    if (key === (focusedRoom?.id ?? '__all__')) return;
    document.querySelector<HTMLButtonElement>(`#room-nav [data-room="${key}"]`)?.click();
  });

  const design = editorPanel.design;
  let stroke: { id:number; start:Point2D; x:number; y:number; moved:boolean }|null=null;
  const ground = (ev:PointerEvent):Point2D|null => {
    const pt=raycastGround(ev.clientX,ev.clientY);
    return pt ? [pt.x,pt.z] : null;
  };
  canvas.addEventListener('pointerdown', ev => {
    if (!editMode || dragSession || ev.button !== 0) return;
    if (design.active) {
      if (!ev.isPrimary) { stroke=null;return; }
      if (design.active==='draw' || design.active==='measure') {
        const start=ground(ev);
        if (!start) return;
        stroke={id:ev.pointerId,start,x:ev.clientX,y:ev.clientY,moved:false};
        if (design.active==='draw') {
          ev.stopImmediatePropagation();
          canvas.setPointerCapture(ev.pointerId);
        }
      }
      return;
    }
    setRay(ev.clientX, ev.clientY);
    const hit = raycaster.intersectObjects(layer.pickTargets, true)[0];
    const itemId = hit ? layer.itemIdOf(hit.object) : null;
    const item = itemId ? editorStore.items.find(i => i.id === itemId) : undefined;
    const grab = item ? raycastGround(ev.clientX, ev.clientY) : null;
    if (!item || !grab) return;
    // Win the pointer before OrbitControls consumes the same touch or mouse down.
    ev.stopImmediatePropagation();
    flyHandle?.cancel();
    editorStore.select(item.id);
    dragSession = { itemId: item.id, pointerId: ev.pointerId, grabOffset: { x: item.x - grab.x, z: item.z - grab.z }, startClient: { x: ev.clientX, y: ev.clientY }, moved: false };
    rig.controls.enabled = false;
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* 忽略 */ }
  }, { capture: true });

  canvas.addEventListener('pointermove', ev => {
    if (stroke && stroke.id===ev.pointerId && Math.hypot(ev.clientX-stroke.x,ev.clientY-stroke.y)>5) {
      stroke.moved=true;
      if (design.active==='draw') {
        const end=ground(ev);
        if (end) design.stroke(stroke.start,end,true);
      }
    }
    if (!dragSession || ev.pointerId !== dragSession.pointerId) return;
    if (!dragSession.moved) {
      if (Math.hypot(ev.clientX - dragSession.startClient.x, ev.clientY - dragSession.startClient.y) < 3) return;
      dragSession.moved = true;
      editorStore.beginInteraction();
    }
    const grab = raycastGround(ev.clientX, ev.clientY);
    if (!grab) return;
    const x = Math.round((grab.x + dragSession.grabOffset.x) * 100) / 100;
    const z = Math.round((grab.z + dragSession.grabOffset.z) * 100) / 100;
    const room = roomAt(houseData.rooms, x, z);
    const item = editorStore.selected;
    if (room && item && item.id === dragSession.itemId && fitsRoom({ ...item, x, z }, room, solidWalls)) {
      editorStore.update(item.id, { x, z, roomId: room.id });
    }
  });

  for (const evt of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(evt, ev => {
      if (dragSession && ev.pointerId === dragSession.pointerId) cancelDrag();
      if (!stroke || ev.pointerId!==stroke.id) return;
      const {start,moved}=stroke;
      stroke=null;
      if (evt!=='pointerup' || !editMode) return;
      if (design.active==='draw') {
        const end=ground(ev);
        if (end) design.stroke(start,end,moved);
      } else if (design.active==='measure' && !moved) {
        measure.pick(ev,rig.camera,surface,[floors,walls,windows,layer.group,fittings],rig.mode==='top');
        requestRender();
      }
    });

  }
  window.addEventListener('blur', cancelDrag);

  window.addEventListener('keydown', ev => {
    if (design.active || document.querySelector('dialog[open]')) return;
    if (ev.target instanceof HTMLElement && ev.target.closest('input, textarea, select')) return;
    const mod = ev.metaKey || ev.ctrlKey;
    if (shareMode && (mod || ev.key === 'Delete' || ev.key === 'Backspace')) { ev.preventDefault(); return; }
    if (current === smart) {
      if (ev.key === 'Escape') sidePanel.close();
      return;
    }
    if (current.tap) return;
    if (mod && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? editorStore.redo() : editorStore.undo(); }
    else if (mod && ev.key.toLowerCase() === 'y') { ev.preventDefault(); editorStore.redo(); }
    else if ((ev.key === 'Delete' || ev.key === 'Backspace') && editMode && editorStore.selectedId) { ev.preventDefault(); editorStore.remove(editorStore.selectedId); }
    else if (ev.key === 'Escape') { dragSession ? cancelDrag() : editorStore.select(null); }
  });

  for (const chip of document.querySelectorAll<HTMLButtonElement>('#room-nav .nav-chip')) {
    chip.addEventListener('click', () => {
      editorPanel.setCurrentRoom(focusedRoom?.id ?? null);
      if (current.tap) xrayPanel.show();
    });
  }

  let previousAspect = renderer.domElement.clientWidth / renderer.domElement.clientHeight;
  new ResizeObserver(([entry]) => {
    const { width: w, height: h } = entry.contentRect;
    if (w < 1 || h < 1) return;
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (Math.round(w) === surface.clientWidth && Math.round(h) === surface.clientHeight &&
        renderer.getPixelRatio() === ratio) return;
    const aspect = w / h;
    if (mobileMedia.matches && userMovedCamera && rig.camera instanceof THREE.PerspectiveCamera && previousAspect !== aspect) {
      // Preserve the visitor's orbit, pan and relative zoom after a rotation or toolbar resize.
      const { position } = rig.camera, { target } = rig.controls;
      const points = (focusedRoom && roomFrames.get(focusedRoom.id)) || houseFrame;
      const fitDistance = (ratio: number) => {
        const fit = frameFootprint(points, position, target, ratio);
        return fit.pos.distanceTo(fit.target);
      };
      const scale = fitDistance(aspect) / fitDistance(previousAspect);
      position.sub(target).multiplyScalar(scale).add(target);
      rig.controls.update();
    }
    previousAspect = aspect;
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    if (renderer.domElement.clientWidth !== w || renderer.domElement.clientHeight !== h) renderer.setSize(w, h);
    rig.updateAspect(w, h);
    labelLayer.resize(w, h);
    if (!userMovedCamera) {
      flyHandle?.cancel();
      frameSelection();
    }
    requestRender();
  }).observe(container);

  // Present the first complete frame now. Orbit damping emits changes until it settles.
  cancelAnimationFrame(frame);
  frame = 0;
  render();
  document.getElementById('loading')?.remove();
  function animate() {
    frame = 0;
    if (shadowsDirty) {
      shadowsDirty = false;
      shadeItems(editorStore.items);
    }
    rig.controls.update();
    render();
  }
}
