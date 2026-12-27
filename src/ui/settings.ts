// Things about the ride that are up to whoever is riding: whether the racing line is
// painted on the road, and whether the brakes are seen to in corners. On until somebody
// says otherwise, and remembered in this browser.

import { browserStore, type NameStore } from './ridername';

/** The name of a switch, as it is in the menu's markup: `data-line`, `data-brakes`. */
export type Switch = 'line' | 'brakes';

const KEYS: Record<Switch, string> = { line: 'motorush.racingLine', brakes: 'motorush.autoBrake' };

export function loadOn(name: Switch, store: NameStore | null = browserStore()): boolean {
  try {
    return store?.getItem(KEYS[name]) !== 'off';
  } catch {
    return true;
  }
}

export function saveOn(name: Switch, on: boolean, store: NameStore | null = browserStore()): void {
  try {
    store?.setItem(KEYS[name], on ? 'on' : 'off');
  } catch {
    /* Not being remembered is no reason not to have it. */
  }
}

/** A switch in the menu, and the key in the race if it has one, as one setting. */
export class Setting {
  private value: boolean;
  private readonly choices: HTMLButtonElement[];

  constructor(private readonly name: Switch, private readonly changed: (on: boolean) => void = () => {}) {
    this.value = loadOn(name);
    this.choices = [...document.querySelectorAll<HTMLButtonElement>(`[data-${name}]`)];
    for (const button of this.choices) {
      button.addEventListener('click', () => this.set(button.dataset[name] === 'on'));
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
    saveOn(this.name, on);
    this.show();
    this.changed(on);
  }

  private show(): void {
    for (const button of this.choices) {
      const active = (button.dataset[this.name] === 'on') === this.value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', String(active));
    }
  }
}
