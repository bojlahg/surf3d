const limits = { outline: { min: 126, width: 182 }, inspector: { min: 196, width: 224 } };

export function setupSidePanels(workspace: HTMLElement) {
  for (const id of ['outline', 'inspector'] as const) {
    const panel = workspace.querySelector<HTMLDetailsElement>(`#${id}`)!;
    const divider = workspace.querySelector<HTMLElement>(`[aria-controls="${id}"]`)!;
    const other = workspace.querySelector<HTMLElement>(id === 'outline' ? '#inspector' : '#outline')!;
    const storageKey = `surfer3d.panel.${id}`;
    const direction = id === 'outline' ? 1 : -1;
    const { min, width } = limits[id];
    let preferredWidth = width;
    let drag: { id: number; x: number; width: number } | undefined;

    function setWidth(value: number) {
      preferredWidth = Math.min(460, Math.max(min, Math.round(value)));
      workspace.style.setProperty(`--${id}-width`, `${preferredWidth}px`);
      divider.setAttribute('aria-valuenow', String(preferredWidth));
    }

    function resize(value: number) {
      const available = workspace.clientWidth - other.offsetWidth - divider.offsetWidth * 2 - 200;
      setWidth(Math.min(value, available));
    }

    function save() {
      try { localStorage.setItem(storageKey, JSON.stringify({ width: preferredWidth, open: panel.open })); }
      catch { /* The current layout still works when storage is unavailable. */ }
    }

    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
      if (typeof saved?.open === 'boolean') panel.open = saved.open;
      if (typeof saved?.width === 'number' && Number.isFinite(saved.width)) preferredWidth = saved.width;
    } catch { /* Use the default layout when preferences cannot be read. */ }
    divider.setAttribute('aria-valuemin', String(min));
    divider.setAttribute('aria-valuemax', '460');
    setWidth(preferredWidth);
    panel.addEventListener('toggle', save);
    divider.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      divider.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, width: panel.offsetWidth };
    });
    divider.addEventListener('pointermove', event => {
      if (drag && drag.id === event.pointerId) resize(drag.width + (event.clientX - drag.x) * direction);
    });
    divider.addEventListener('lostpointercapture', () => { drag = undefined; save(); });
    divider.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      resize(panel.offsetWidth + (event.key === 'ArrowLeft' ? -16 : 16) * direction);
      save();
    });
  }
}
