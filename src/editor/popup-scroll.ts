// Scroll the popup itself so selection changes never move the worksheet.
export function revealInPopup(popup: HTMLElement, item: Element | undefined) {
  if (!item) return;
  const top = popup.getBoundingClientRect().top + popup.clientTop;
  const bottom = top + popup.clientHeight;
  const bounds = item.getBoundingClientRect();
  if (bounds.top < top) popup.scrollTop += bounds.top - top;
  else if (bounds.bottom > bottom) popup.scrollTop += bounds.bottom - bottom;
}
