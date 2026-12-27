// Whether the racing line is painted on the road. On until somebody says
// otherwise, and remembered in this browser.

import { browserStore, type NameStore } from './ridername';

const KEY = 'motorush.racingLine';

export function loadLineOn(store: NameStore | null = browserStore()): boolean {
  try {
    return store?.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveLineOn(on: boolean, store: NameStore | null = browserStore()): void {
  try {
    store?.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* Not being remembered is no reason not to have it. */
  }
}

/** The switch in the menu, and the key in the race, as one setting. */
export class LineSetting {
  private value = loadLineOn();
  private readonly choices = [...document.querySelectorAll<HTMLButtonElement>('[data-line]')];

  constructor(private readonly changed: (on: boolean) => void) {
    for (const button of this.choices) {
      button.addEventListener('click', () => this.set(button.dataset.line === 'on'));
    }
    this.show();
  }

  get on(): boolean {
    return this.value;
  }

  toggle(): boolean {
    this.set(!this.value);
    return this.value;
  }

  private set(on: boolean): void {
    this.value = on;
    saveLineOn(on);
    this.show();
    this.changed(on);
  }

  private show(): void {
    for (const button of this.choices) {
      const active = (button.dataset.line === 'on') === this.value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', String(active));
    }
  }
}
