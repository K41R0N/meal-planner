import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

export interface DragPoint {
  x: number;
  y: number;
  /** How far below the top of the lifted block it was taken hold of. */
  grabY: number;
}
export interface Drag<Item, Target> {
  item: Item;
  point: DragPoint;
  grabX: number;
  width: number;
  target: Target | null;
}

const HOLD_MS = 260;
const EDGE = 44;

/**
 * Lifts, carries and drops one block with a mouse, a finger or a pen. A mouse lifts after a few
 * pixels. A finger has to rest first, so a swipe still scrolls the calendar. Near an edge the
 * calendar scrolls along, and Escape or a drop outside puts the block back.
 */
export function useCalendarDrag<Item, Target>({
  scroller,
  resolve,
  onDrop,
}: {
  scroller: RefObject<HTMLElement | null>;
  resolve: (item: Item, point: DragPoint) => Target | null;
  onDrop: (item: Item, target: Target) => void;
}) {
  const [drag, setDrag] = useState<Drag<Item, Target> | null>(null);
  const live = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const latest = useRef({ resolve, onDrop });
  latest.current = { resolve, onDrop };

  useEffect(() => {
    // Once a block is lifted the finger moves it, not the page. This has to be in place before
    // the touch starts, or the browser has already decided to scroll.
    const hold = (event: Event) => {
      if (live.current) event.preventDefault();
    };
    document.addEventListener('touchmove', hold, { passive: false });
    return () => {
      document.removeEventListener('touchmove', hold);
      stop.current?.();
    };
  }, []);

  const begin =
    (item: Item, options: { now?: boolean } = {}) =>
    (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || stop.current) return;
      event.stopPropagation();
      const { pointerId } = event;
      const touch = event.pointerType !== 'mouse' && !options.now;
      const box = event.currentTarget.getBoundingClientRect();
      const from = { x: event.clientX, y: event.clientY };
      const grabY = from.y - box.top;
      let at = from;
      let target: Target | null = null;
      let frame = 0;

      const update = () => {
        const point = { ...at, grabY };
        target = latest.current.resolve(item, point);
        setDrag({ item, point, grabX: from.x - box.left, width: box.width, target });
      };
      const follow = () => {
        const area = scroller.current;
        if (area) {
          const rect = area.getBoundingClientRect();
          const pull = (value: number, low: number, high: number) =>
            value < low + EDGE
              ? -Math.min(1, (low + EDGE - value) / EDGE)
              : value > high - EDGE
                ? Math.min(1, (value - high + EDGE) / EDGE)
                : 0;
          const left = pull(at.x, rect.left, Math.min(rect.right, window.innerWidth)) * 9;
          const top = pull(at.y, rect.top, Math.min(rect.bottom, window.innerHeight)) * 11;
          const inside =
            at.x > rect.left - EDGE &&
            at.x < rect.right + EDGE &&
            at.y > rect.top - EDGE &&
            at.y < rect.bottom + EDGE;
          const before = [area.scrollLeft, area.scrollTop];
          if (inside && (left || top)) area.scrollBy(left, top);
          if (before[0] !== area.scrollLeft || before[1] !== area.scrollTop) update();
        }
        frame = requestAnimationFrame(follow);
      };
      const lift = () => {
        live.current = true;
        if (touch) navigator.vibrate?.(10);
        window.getSelection()?.removeAllRanges();
        update();
        frame = requestAnimationFrame(follow);
      };
      const timer = touch ? window.setTimeout(lift, HOLD_MS) : 0;

      const end = () => {
        window.clearTimeout(timer);
        cancelAnimationFrame(frame);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', escape, true);
        window.removeEventListener('contextmenu', noMenu);
        live.current = false;
        stop.current = null;
        setDrag(null);
      };
      const move = (next: globalThis.PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        at = { x: next.clientX, y: next.clientY };
        const far = Math.hypot(at.x - from.x, at.y - from.y);
        if (live.current) update();
        else if (touch && far > 9) end();
        else if (!touch && far > 4) lift();
      };
      const up = (next: globalThis.PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        const dropped = live.current;
        const where = target;
        end();
        if (!dropped) return;
        // The click that follows a drop belongs to the drop.
        const swallow = (click: Event) => {
          click.stopPropagation();
          click.preventDefault();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 60);
        if (where !== null) latest.current.onDrop(item, where);
      };
      const cancel = (next: globalThis.PointerEvent) => {
        if (next.pointerId === pointerId) end();
      };
      const escape = (key: KeyboardEvent) => {
        if (key.key !== 'Escape' || !live.current) return;
        key.preventDefault();
        key.stopPropagation();
        end();
      };
      const noMenu = (menu: Event) => menu.preventDefault();
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', escape, true);
      if (touch) window.addEventListener('contextmenu', noMenu);
      stop.current = end;
    };

  return { drag, begin };
}
