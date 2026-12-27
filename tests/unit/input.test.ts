import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { InputManager } from '../../src/input/input';

/** A stand-in for window that records what got bound. */
function fakeWindow() {
  const listeners = new Map<string, EventListener[]>();
  return {
    addEventListener(type: string, fn: EventListener) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    fire(type: string, event: unknown) {
      for (const fn of listeners.get(type) ?? []) fn(event as Event);
    },
  };
}

const key = (code: string, target: unknown = null) => ({
  code,
  target,
  repeat: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  preventDefault() { (this as { prevented?: boolean }).prevented = true; },
});

const textField = { tagName: 'INPUT', isContentEditable: false };

let win: ReturnType<typeof fakeWindow>;
let input: InputManager;

beforeEach(() => {
  win = fakeWindow();
  input = new InputManager(win as unknown as Window);
});
afterEach(() => input.dispose(win as unknown as Window));

describe('driving keys', () => {
  it('reads the throttle', () => {
    win.fire('keydown', key('KeyW'));
    expect(input.sample().throttle).toBe(1);
  });

  it('releases it again', () => {
    win.fire('keydown', key('KeyW'));
    win.fire('keyup', { code: 'KeyW' });
    expect(input.sample().throttle).toBe(0);
  });
});

describe('the racing line key', () => {
  it('is L, once for each press, and not while typing', () => {
    let presses = 0;
    input.onLine = () => { presses++; };
    win.fire('keydown', key('KeyL'));
    win.fire('keydown', { ...key('KeyL'), repeat: true });
    win.fire('keydown', key('KeyL', textField));
    expect(presses).toBe(1);
  });
});

describe('holding the nitrous', () => {
  const shift = (code: string, shiftKey: boolean) => ({ ...key(code), shiftKey });

  it('burns for as long as either Shift, or N, is down', () => {
    for (const code of ['ShiftLeft', 'ShiftRight', 'KeyN']) {
      win.fire('keydown', shift(code, code !== 'KeyN'));
      expect(input.sample().nitrous).toBe(true);
      win.fire('keyup', shift(code, false));
      expect(input.sample().nitrous).toBe(false);
    }
  });

  it('is not a punch, which is what left Shift used to be', () => {
    win.fire('keydown', shift('ShiftLeft', true));
    expect(input.consumeAttacks()).toEqual([]);
  });

  it('leaves the other keys alone while Shift is held', () => {
    win.fire('keydown', shift('ShiftLeft', true));
    win.fire('keydown', shift('KeyW', true));
    win.fire('keydown', shift('KeyD', true));
    expect(input.sample()).toMatchObject({ throttle: 1, steer: 1, nitrous: true });
  });

  it('lets go when the window does', () => {
    win.fire('keydown', shift('ShiftLeft', true));
    win.fire('blur', {});
    expect(input.sample().nitrous).toBe(false);
  });

  it('lets go of a Shift whose release never arrived', () => {
    // Windows, with both held: one keyup between the two of them.
    win.fire('keydown', shift('ShiftLeft', true));
    win.fire('keydown', shift('ShiftRight', true));
    win.fire('keyup', shift('ShiftRight', false));
    expect(input.sample().nitrous).toBe(false);

    // Or the system kept it, and the first we hear is another key without it.
    win.fire('keydown', shift('ShiftLeft', true));
    win.fire('keydown', shift('KeyW', false));
    expect(input.sample()).toMatchObject({ throttle: 1, nitrous: false });
  });

  it('works from a thumb, and lets go with everything else', () => {
    input.setTouch({ nitrous: true });
    expect(input.sample().nitrous).toBe(true);
    win.fire('blur', {});
    expect(input.sample().nitrous).toBe(false);
  });

  it('works from Y on a gamepad', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    vi.stubGlobal('navigator', { getGamepads: () => [{ axes: [0, 0], buttons }] });
    win.fire('gamepadconnected', { gamepad: { index: 0 } });
    expect(input.sample().nitrous).toBe(false);
    buttons[3].pressed = true;
    expect(input.sample()).toMatchObject({ nitrous: true, throttle: 0 });
    expect(input.consumeAttacks()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe('typing into a field beats driving', () => {
  it('leaves P to the field instead of pausing', () => {
    // P pauses the game and is swallowed with preventDefault, which meant a
    // room code could not be typed and a rider name could not contain a P.
    let paused = false;
    input.onPause = () => { paused = true; };

    const e = key('KeyP', textField);
    win.fire('keydown', e);

    expect(paused).toBe(false);
    expect((e as { prevented?: boolean }).prevented).toBeUndefined();
  });

  it('still pauses when the field does not have focus', () => {
    let paused = false;
    input.onPause = () => { paused = true; };
    win.fire('keydown', key('KeyP'));
    expect(paused).toBe(true);
  });

  it('leaves M to the field instead of muting', () => {
    let muted = false;
    input.onMute = () => { muted = true; };
    win.fire('keydown', key('KeyM', textField));
    expect(muted).toBe(false);
  });

  it('does not drive the bike while typing', () => {
    // Otherwise typing your name would hold the throttle down.
    win.fire('keydown', key('KeyW', textField));
    expect(input.sample().throttle).toBe(0);
  });

  it('lets a space through to the field', () => {
    const e = key('Space', textField);
    win.fire('keydown', e);
    expect((e as { prevented?: boolean }).prevented).toBeUndefined();
  });

  it('drops anything held when a field takes focus', () => {
    // Otherwise the bike runs on at full throttle while you type.
    win.fire('keydown', key('KeyW'));
    expect(input.sample().throttle).toBe(1);
    win.fire('focusin', { target: textField });
    expect(input.sample().throttle).toBe(0);
  });
});

describe('punches waiting to be thrown', () => {
  it('does not bank an unlimited flurry while nothing is draining them', () => {
    // Attacks are only drained by a running race. A thumb on the punch button
    // in a lobby, or behind a reconnect panel, used to build a queue that all
    // went off at once when the race came back.
    const input = new InputManager(fakeWindow() as unknown as Window);
    for (let i = 0; i < 50; i++) input.queueAttack(1);
    expect(input.consumeAttacks().length).toBeLessThanOrEqual(4);
  });

  it('still keeps the most recent presses rather than the oldest', () => {
    const input = new InputManager(fakeWindow() as unknown as Window);
    for (let i = 0; i < 10; i++) input.queueAttack(-1);
    input.queueAttack(1);
    expect(input.consumeAttacks().at(-1)).toBe(1);
  });
});
