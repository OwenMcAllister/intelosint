import { useEffect, useLayoutEffect, useRef, useState } from "react";

const clamp = (zoom: number) => Math.max(0.5, Math.min(5, zoom));
export function useMapViewport(table: boolean, count: number) {
  const viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [width, setWidth] = useState(900);
  function center() {
    const el = viewport.current;
    if (el)
      el.scrollTo(
        (el.scrollWidth - el.clientWidth) / 2,
        (el.scrollHeight - el.clientHeight) / 2,
      );
  }
  useLayoutEffect(() => {
    center();
  }, [table, width, count]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      setScale((v) => clamp(v * Math.exp(-event.deltaY * 0.004)));
    };
    let span = 0;
    const pinch = (event: TouchEvent) => {
      if (event.touches.length !== 2) {
        span = 0;
        return;
      }
      event.preventDefault();
      const [a, b] = event.touches,
        current = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (span && current) {
        const factor = current / span;
        setScale((v) => clamp(v * factor));
      }
      span = current;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    for (const type of [
      "touchstart",
      "touchmove",
      "touchend",
      "touchcancel",
    ] as const)
      el.addEventListener(type, pinch, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
      for (const type of [
        "touchstart",
        "touchmove",
        "touchend",
        "touchcancel",
      ] as const)
        el.removeEventListener(type, pinch);
    };
  }, [table, count]);
  return {
    viewport,
    width,
    scale,
    zoom: (factor: number) => setScale((v) => clamp(v * factor)),
    fitMap: () => {
      setScale(1);
      requestAnimationFrame(center);
    },
  };
}
