let toastEl: HTMLElement | null = null;
let toastTimer: number | null = null;

export function showToast(msg: string, level: 'info' | 'success' | 'error' = 'info'): void {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'rp-toast';
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.title = msg;
  toastEl.classList.remove('rp-info', 'rp-success', 'rp-error');
  toastEl.classList.add(`rp-${level}`, 'rp-show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl?.classList.remove('rp-show');
  }, 2800);
}
