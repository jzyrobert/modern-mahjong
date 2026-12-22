/**
 * Single async chunk boundary for all WebGL / Three.js views.
 *
 * Routing every dynamic 3D import (`entry.web.tsx` + `Menu3DBackdrop.tsx`)
 * through this single module ensures Metro keeps `three` and the entire
 * WebGL scene graph inside one on-demand chunk instead of hoisting `three`
 * into `__common-*.js` (which `index.html` loads eagerly on `/`).
 */
export { HeroSceneView } from './menu/MenuSceneView';
export { ReplayShelf3D } from './menu/ReplayShelf3D';
export { ReplayTable3D } from './replay/ReplayTable3D';
export { SettingsPreview3D } from './settings/SettingsPreview3D';
export { Table3DShell } from './table/Table3DShell';
export { LobbyGlass } from './table/hud/LobbyGlass';
export { Tutorial3D } from './tutorial/Tutorial3D';
