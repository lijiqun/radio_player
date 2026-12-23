export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

let activeBackdrop: HTMLElement | null = null;
let activeHost: HTMLElement | null = null;
let activeResolve: ((ok: boolean) => void) | null = null;
let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;

function cleanup(result: boolean): void {
  const resolve = activeResolve;
  activeResolve = null;
  if (activeKeyHandler) {
    window.removeEventListener('keydown', activeKeyHandler, true);
    activeKeyHandler = null;
  }
  if (activeBackdrop) {
    activeBackdrop.remove();
    activeBackdrop = null;
  }
  if (activeHost) {
    activeHost.classList.remove('rp-confirm-open');
    activeHost = null;
  }
  resolve?.(result);
}

export function dismissConfirm(): void {
  if (activeResolve || activeBackdrop) {
    cleanup(false);
  }
}

export function showConfirm(options: ConfirmOptions | string): Promise<boolean> {
  dismissConfirm();

  const opts: ConfirmOptions =
    typeof options === 'string' ? { message: options } : options;
  const title = opts.title ?? '确认操作';
  const confirmText = opts.confirmText ?? '确定';
  const cancelText = opts.cancelText ?? '取消';
  const danger = opts.danger !== false;

  const host =
    document.querySelector<HTMLElement>('.rp-popup-slot > .rp-card') ||
    document.querySelector<HTMLElement>('.rp-dock') ||
    document.body;

  const backdrop = document.createElement('div');
  backdrop.className = 'rp-confirm-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');

  const box = document.createElement('div');
  box.className = 'rp-confirm-box';

  const titleEl = document.createElement('div');
  titleEl.className = 'rp-confirm-title';
  titleEl.textContent = title;

  const msgEl = document.createElement('div');
  msgEl.className = 'rp-confirm-msg';
  msgEl.textContent = opts.message;

  const actionsEl = document.createElement('div');
  actionsEl.className = 'rp-confirm-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'rp-confirm-btn rp-confirm-cancel';
  cancelBtn.textContent = cancelText;

  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'rp-confirm-btn rp-confirm-ok' + (danger ? ' rp-danger' : '');
  okBtn.textContent = confirmText;

  actionsEl.appendChild(cancelBtn);
  actionsEl.appendChild(okBtn);
  box.appendChild(titleEl);
  box.appendChild(msgEl);
  box.appendChild(actionsEl);
  backdrop.appendChild(box);

  cancelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cleanup(false);
  });
  okBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    cleanup(true);
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      e.stopPropagation();
      cleanup(false);
    }
  });

  return new Promise<boolean>((resolve) => {
    activeResolve = resolve;
    activeBackdrop = backdrop;
    activeHost = host;
    if (host !== document.body) {
      host.classList.add('rp-confirm-open');
    }
    host.appendChild(backdrop);

    activeKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(true);
      }
    };
    window.addEventListener('keydown', activeKeyHandler, true);
    window.setTimeout(() => okBtn.focus(), 0);
  });
}
