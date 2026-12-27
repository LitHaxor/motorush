// Fetches files, and knows when to stop waiting for one.
//
// The race does not start until every file has come or been given up on, and a
// connection that hangs says nothing: no error, no end. One of those would hold
// a player on the loading screen for good, so nothing the renderer needs is ever
// asked for except through here.
//
// What is waited out is silence, and silence from everywhere. On a slow line a
// file can spend a minute in the queue with nothing wrong at all, and giving up
// on it by the clock would swap a real bike for a plain one while it was still on
// its way.

/** Seconds of silence to put up with for something the game looks poor without. */
export const PATIENT = 20;
/** The same for something with a decent stand-in. */
export const HASTY = 8;
/** However steadily it is coming, nobody waits longer than this, in seconds. */
const LONGEST = 150;
const TICK = 0.25;

/** One file being waited for: how long, and what to do about it. */
interface Wait {
  age: number;
  patience: number;
  giveUp(): void;
}
const waits = new Set<Wait>();
let silence = 0;
let clock: ReturnType<typeof setInterval> | null = null;
let last = 0;

function heard(): void {
  silence = 0;
}

function tick(): void {
  const now = performance.now();
  // A page that has been busy has not been listening, so a long gap between two
  // ticks says nothing about the line.
  const gap = Math.min((now - last) / 1000, TICK * 2);
  last = now;
  silence += gap;
  for (const w of waits) {
    w.age += gap;
    if (Math.min(silence, w.age) > w.patience || w.age > LONGEST) w.giveUp();
  }
}

function listen(wait: Wait): () => void {
  waits.add(wait);
  if (!clock) {
    last = performance.now();
    clock = setInterval(tick, TICK * 1000);
  }
  return () => {
    waits.delete(wait);
    if (waits.size || !clock) return;
    clearInterval(clock);
    clock = null;
  };
}

/**
 * Get a file, or fail. It always does one or the other.
 *
 * Given up on, it is cancelled too: arriving late, in the middle of a race, it
 * could only be in the way.
 */
export async function download(url: string, patience = PATIENT): Promise<Blob> {
  const stop = new AbortController();
  const done = listen({
    age: 0, patience, giveUp: () => stop.abort(new Error(`gave up waiting for ${url}`)),
  });
  try {
    const got = await fetch(url, { signal: stop.signal });
    heard();
    if (!got.ok || !got.body) throw new Error(`no ${url}: ${got.status}`);
    const parts: BlobPart[] = [];
    const reader = got.body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      heard();
      parts.push(value);
    }
    return new Blob(parts, { type: got.headers.get('content-type') ?? '' });
  } finally {
    done();
  }
}

/** Open a picture that has been downloaded, the ordinary way. */
export async function openImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('not a picture'));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}
