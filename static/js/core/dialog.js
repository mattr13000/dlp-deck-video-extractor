// Restore focus to the opener, including when a list has rebuilt its controls.
export function openDialog(dialog, opener, replacement, fallback) {
  if (dialog.open) return;
  dialog.addEventListener("close", () => {
    const target = opener.isConnected && opener.getClientRects().length ? opener : replacement();
    (target || fallback)?.focus();
  }, { once: true });
  dialog.showModal();
}
