/**
 * The UI substrate of the billiards view: one shared notion of who is
 * dragging in the 3D scene, a HUD layer for things that live on the screen,
 * and the press-and-drag gesture with fine adjustment the shot deck uses.
 */
export { DragSurface, useDragScope, type DragScope } from './drag';
export { fineDragClass, FINE_DRAG, useFineDrag } from './fine-drag';
export { HudLayer, HudPanel } from './hud';
