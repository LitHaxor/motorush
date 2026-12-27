// Input: keyboard, gamepad and on-screen touch controls, merged into one
// RacerInput each frame.

import { clamp } from '../sim/mathx';
import type { RacerInput } from '../sim/types';

export type AttackSide = -1 | 0 | 1;

export interface TouchState {
  steer: number;
  throttle: number;
  brake: number;
  nitrous: boolean;
}

const HANDS_OFF: Readonly<TouchState> = { steer: 0, throttle: 0, brake: 0, nitrous: false };

const KEYMAP = {
  throttle: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown', 'Space'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  attackLeft: ['KeyQ', 'Comma', 'KeyZ'],
  attackRight: ['KeyE', 'Period', 'KeyC'],
  attackAuto: ['KeyF', 'KeyJ'],
  // N as well as Shift: Windows takes five taps of Shift as a request for
  // Sticky Keys and puts a dialog over the race, and nothing here can stop it.
  nitrous: ['ShiftLeft', 'ShiftRight', 'KeyN'],
} as const;

export class InputManager {
  private readonly held = new Set<string>();
  /** Attack directions queued this frame; 0 means "pick a side for me". */
  private pendingAttacks: AttackSide[] = [];
  private touch: TouchState = { ...HANDS_OFF };
  private gamepadIndex: number | null = null;
  private prevGamepadButtons: boolean[] = [];
  private disposed = false;

  onPause: (() => void) | null = null;
  onMute: (() => void) | null = null;
  onLine: (() => void) | null = null;
  onAnyKey: (() => void) | null = null;

  /**
   * True while the player is typing into a field.
   *
   * The game binds single letters - P pauses, M mutes - and swallows them
   * with preventDefault, so without this check a rider name could not contain
   * a P and a room code could not be typed at all.
   */
  private static isTyping(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }

  /**
   * Let go of a Shift whose release we were never told about.
   *
   * It is the one key here the system watches too, and it can keep the keyup to
   * itself: with both held, Windows only reports the second one to come up. But
   * every other key says whether Shift is down, so the next one puts it right.
   */
  private checkShift(e: KeyboardEvent): void {
    if (e.shiftKey !== false) return;
    this.held.delete('ShiftLeft');
    this.held.delete('ShiftRight');
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    this.checkShift(e);
    // Let the browser keep its own shortcuts (reload, devtools, ...).
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Typing beats driving: leave the keystroke to the field.
    if (InputManager.isTyping(e.target)) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      this.onPause?.();
      return;
    }
    if (e.code === 'KeyM') {
      this.onMute?.();
      return;
    }
    if (e.code === 'KeyL') {
      if (!e.repeat) this.onLine?.();
      return;
    }
    if (!e.repeat) {
      if (KEYMAP.attackLeft.includes(e.code as never)) this.pendingAttacks.push(-1);
      else if (KEYMAP.attackRight.includes(e.code as never)) this.pendingAttacks.push(1);
      else if (KEYMAP.attackAuto.includes(e.code as never)) this.pendingAttacks.push(0);
      this.capAttacks();
      this.onAnyKey?.();
    }
    // Arrows and space scroll the page otherwise.
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    this.held.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.checkShift(e);
    this.held.delete(e.code);
  };

  /** Nothing is held while a field has focus, so the bike does not run on. */
  private readonly onFocusIn = (e: FocusEvent): void => {
    if (InputManager.isTyping(e.target)) {
      this.held.clear();
      this.touch = { ...HANDS_OFF };
    }
  };

  private readonly onBlur = (): void => {
    this.held.clear();
    this.touch = { ...HANDS_OFF };
  };

  private readonly onGamepadConnected = (e: GamepadEvent): void => {
    this.gamepadIndex = e.gamepad.index;
  };

  private readonly onGamepadDisconnected = (e: GamepadEvent): void => {
    if (this.gamepadIndex === e.gamepad.index) this.gamepadIndex = null;
  };

  constructor(target: Window = window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('focusin', this.onFocusIn as EventListener);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
    target.addEventListener('gamepadconnected', this.onGamepadConnected as EventListener);
    target.addEventListener('gamepaddisconnected', this.onGamepadDisconnected as EventListener);
  }

  private anyHeld(codes: readonly string[]): boolean {
    for (const c of codes) if (this.held.has(c)) return true;
    return false;
  }

  setTouch(state: Partial<TouchState>): void {
    this.touch = { ...this.touch, ...state };
  }

  queueAttack(side: AttackSide): void {
    this.pendingAttacks.push(side);
    this.capAttacks();
  }

  /**
   * Presses are only drained while a race is running.
   *
   * Nothing drains them in the menus, in a lobby, or while a connection panel
   * is up - so without a cap, a bored thumb on the punch button would build a
   * queue that all went off at once the moment the race resumed.
   */
  private capAttacks(): void {
    const MAX = 4;
    if (this.pendingAttacks.length > MAX) {
      this.pendingAttacks.splice(0, this.pendingAttacks.length - MAX);
    }
  }

  /** Drain queued attacks. Call once per frame. */
  consumeAttacks(): AttackSide[] {
    if (!this.pendingAttacks.length) return [];
    const out = this.pendingAttacks;
    this.pendingAttacks = [];
    return out;
  }

  private pollGamepad(input: RacerInput): void {
    if (this.gamepadIndex == null || !navigator.getGamepads) return;
    const pad = navigator.getGamepads()[this.gamepadIndex];
    if (!pad) return;

    const stick = pad.axes[0] ?? 0;
    if (Math.abs(stick) > 0.12) input.steer += stick;

    const rt = pad.buttons[7]?.value ?? 0;
    const lt = pad.buttons[6]?.value ?? 0;
    if (rt > 0.05) input.throttle = Math.max(input.throttle, rt);
    if (lt > 0.05) input.brake = Math.max(input.brake, lt);
    if (pad.buttons[0]?.pressed) input.throttle = 1;

    // Y: the thumb has it free, and lighting it opens the throttle by itself.
    if (pad.buttons[3]?.pressed) input.nitrous = true;

    // Shoulder buttons punch; edge-detect so holding does not spam swings.
    const edges: [number, AttackSide][] = [[4, -1], [5, 1], [2, -1], [1, 1]];
    for (const [index, side] of edges) {
      const pressed = pad.buttons[index]?.pressed ?? false;
      if (pressed && !this.prevGamepadButtons[index]) {
        this.pendingAttacks.push(side);
        this.capAttacks();
      }
      this.prevGamepadButtons[index] = pressed;
    }
  }

  /** Build this frame's input. */
  sample(): RacerInput {
    const input: RacerInput = {
      throttle: 0,
      brake: 0,
      steer: 0,
      attackLeft: false,
      attackRight: false,
      nitrous: this.touch.nitrous || this.anyHeld(KEYMAP.nitrous),
    };

    if (this.anyHeld(KEYMAP.throttle)) input.throttle = 1;
    if (this.anyHeld(KEYMAP.brake)) input.brake = 1;
    if (this.anyHeld(KEYMAP.left)) input.steer -= 1;
    if (this.anyHeld(KEYMAP.right)) input.steer += 1;

    input.throttle = Math.max(input.throttle, this.touch.throttle);
    input.brake = Math.max(input.brake, this.touch.brake);
    input.steer += this.touch.steer;

    this.pollGamepad(input);

    input.steer = clamp(input.steer, -1, 1);
    input.throttle = clamp(input.throttle, 0, 1);
    input.brake = clamp(input.brake, 0, 1);
    return input;
  }

  dispose(target: Window = window): void {
    if (this.disposed) return;
    this.disposed = true;
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('focusin', this.onFocusIn as EventListener);
    target.removeEventListener('keyup', this.onKeyUp);
    target.removeEventListener('blur', this.onBlur);
    target.removeEventListener('gamepadconnected', this.onGamepadConnected as EventListener);
    target.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected as EventListener);
  }
}
