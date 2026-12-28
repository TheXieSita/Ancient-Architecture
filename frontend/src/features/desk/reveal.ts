/** Scroll the inspector, keeping the evidence and its tools next to the record. */
export function revealRecord(target: HTMLElement | null) {
  if (!target) return;
  const pane = target.closest<HTMLElement>('.survey-inspector');
  if (!pane || !matchMedia('(min-width:961px)').matches) {
    // On a phone, keep the selected area and its card together when both fit.
    const photo = document.querySelector<HTMLElement>('.survey-desk .detail-plane');
    if (photo && target.matches('.region-card-shell') && !new URLSearchParams(location.search).has('repair')) {
      const mast = document.querySelector('.mast')?.getBoundingClientRect().bottom ?? 0;
      const top = photo.getBoundingClientRect().top;
      if (target.getBoundingClientRect().top - top + 108 < innerHeight - mast) {
        window.scrollBy(0, top - mast - 8);
        return;
      }
    }
    target.scrollIntoView({block:'start'});
    return;
  }
  const area = pane.getBoundingClientRect();
  pane.scrollTop += target.getBoundingClientRect().top - area.top;
  const mast = document.querySelector('.mast')?.getBoundingClientRect().bottom ?? 0;
  if (area.top < mast || area.top > innerHeight - 120) pane.scrollIntoView({block:'start'});
}
