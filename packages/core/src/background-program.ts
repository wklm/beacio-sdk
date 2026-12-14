/**
 * Background programs: frames the Safari extension writes to a characteristic, on a timer,
 * while the page is hidden. The extension runs a program in its own window, so the companion app is
 * not needed: from the hide of the last visible tab that holds the device until the page returns or
 * the program stops, for at most 5 minutes. A return pauses it, and the next hide starts again at
 * the first frame.
 *
 * A stop ends the program for good: `afterWrites`, `afterDurationMs`, the 5 minutes,
 * `onReturn: 'end'`, the page's `disconnect()` or a lost link. Safari suspends the extension about
 * 30 s after you leave, and the page's connection keeps it running about 30 s more (iPhone 15,
 * iOS 27). The end of that extra time pauses the program: it writes nothing more until you return,
 * and if the link is still up then, the next hide runs it again at the first frame, until about
 * 37 s after that leave: the return does not renew the extra time. The link drops a few seconds
 * after the pause, which ends the program, so after a longer absence declare it again once you
 * reconnect.
 *
 * A connection registration can hand a program to the companion app as well
 * (`requestBackgroundConnection({ deviceId, program })`): the companion app writes it while it
 * holds the connection and runs, best-effort, at most every 2 s. Such a program is
 * `activeWhen: 'always'` on a `uniform` or `split` timer; a keep-warm poll is a one-frame cycle.
 *
 * The native side checks the program and its target as it checks a write from the page, and
 * refuses a value out of range instead of clamping it. These types are the wire's
 * (`protocol/beacio-wire.generated.jtd`, generated from Swift); a type test locks them to it.
 */

/** A timer of the extension's window only, at `windowMs` (500 to 600000 ms). */
export interface BackgroundProgramWindowOnlyTimer {
  cadence: 'windowOnly';
  /** The extension window's interval: 500 to 600000 ms. The window is no background cadence. */
  windowMs: number;
}

/**
 * One interval for the extension's window and the companion app, 2000 to 600000 ms: a declared
 * program (`declareProgram`) runs it in the window, a connection registration's program in the
 * companion app, best-effort.
 */
export interface BackgroundProgramUniformTimer {
  cadence: 'uniform';
  everyMs: number;
}

/**
 * The extension window's interval and the companion app's: a declared program (`declareProgram`)
 * runs at `windowMs` in the window, a connection registration's program at `awayMs` in the
 * companion app.
 */
export interface BackgroundProgramSplitTimer {
  cadence: 'split';
  /** 500 to 600000 ms. */
  windowMs: number;
  /** 2000 to 600000 ms, best-effort. */
  awayMs: number;
}

/** Which clocks run the cycle, told apart by `cadence`. */
export type BackgroundProgramTimer =
  | BackgroundProgramWindowOnlyTimer
  | BackgroundProgramUniformTimer
  | BackgroundProgramSplitTimer;

/** The frames a program writes, in turn from the first, one per interval. */
export interface BackgroundProgramCycle {
  /** 1 to 8 frames of 1 to 512 bytes each. */
  frames: Array<Array<number>>;
  timer: BackgroundProgramTimer;
}

/**
 * Explicit stops; each ends the program. Both limits count within one run, from the hide that
 * started it.
 */
export interface BackgroundProgramStop {
  /** Stop after this many writes in a run: 1 to 100000. */
  afterWrites?: number;
  /** Stop when a run has lasted this long: 1 to 28800000 ms, and at most 300000 in the extension's window. */
  afterDurationMs?: number;
  /** What the page's return does: `pause` (the default; the next hide starts again) or `end`. */
  onReturn?: 'pause' | 'end';
}

/** A background program a page declares. */
export interface BackgroundProgram {
  /** The connected device, by its `BeacioDevice.id`. */
  deviceId: string;
  /** The characteristic the program writes, by the instance id the page holds. */
  characteristicId: string;
  cycle: BackgroundProgramCycle;
  /**
   * `pageHidden` (the default) or `always`. `declareProgram` refuses `always`; a connection
   * registration's program must be `always`, since the companion app does not see the page.
   */
  activeWhen?: 'pageHidden' | 'always';
  stop?: BackgroundProgramStop;
}

/** What each executor does with a declared program. A refusal rejects the call instead. */
export interface BackgroundProgramReply {
  /** The extension's window runs the program from the page's next hide. */
  window: 'armed';
  /** The companion app does not run a declared program; a connection registration hands it one. */
  away: 'unavailable';
}

/** Background programs, on `ble.backgroundSync`. */
export interface BeacioBackgroundPrograms {
  /**
   * Declare a background program for a connected device; it replaces the one declared there. A
   * stopped program stays stopped: declare it again to run it again, for example after you reconnect.
   */
  declareProgram(program: BackgroundProgram): Promise<BackgroundProgramReply>;
}
