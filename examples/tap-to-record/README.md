# Tap to record

A tap on the board starts recording, and the next tap stops it. Every stretch you record is added to one
recording, which the page plays, keeps in this browser across a reload and saves as a WAV file. After the person
approves the website's rule for the device, beacio answers that device with Safari closed and the iPhone locked.
beacio stays connected to that device and reconnects by itself.

[Open the page](https://wklm.github.io/beacio-sdk/tap-to-record/) in Safari on an iPhone with
[beacio](https://beacio.com), and follow its three steps.

**The device** is a Seeed XIAO nRF52840 Sense board with beacio's demo firmware. The board's firmware is not
published. Everything the page knows about the board's wire format is in [`device.js`](device.js): for another
device with one notify and one write characteristic, replace that one file.

## What you need

- A Seeed XIAO nRF52840 Sense board with beacio's demo firmware.
- iOS 26 or iPadOS 26, a beacio release with background rules, and a
  [website pass](https://beacio.com/docs#registered-websites) for the site. An unregistered website can try it for
  30 days from the first request for its pass.

## What keeps running

Only the page's own script pauses while Safari is in the background, as every web page's does on iOS. beacio keeps
the values it receives, the board's audio included, up to a limit per tab, and the page gets them in order, one
event each, when it runs again. The page adds that audio to the recording. When the page is shown again, it receives
the taps it missed, each with the time beacio received it, and skips them: beacio has answered them, or, without an
active rule, they are too old to act on. Without the rule, the page answers taps only while it is open.

- **Starts** when the person approves the rule, once, in beacio.
- **Each connection** begins with the set-up writes: beacio sends them again each time it starts listening.

## How the code is laid out

[`index.html`](index.html) loads four classic scripts in order. No build or library is required.

- [`device.js`](device.js) holds the board's service, its two characteristics and its messages: the bytes the page
  writes, and how it reads a notification, one cut short included.
- [`voice-decoder.js`](voice-decoder.js) turns the board's audio messages into stretches of 16-bit audio, fills in
  what the link cut or lost, joins the stretches and writes the WAV file.
- [`record.js`](record.js) is standard Web Bluetooth plus beacio's `requestBackgroundConnection` and
  `getRegistrations`, and its `beacio:overflow` event: it connects, sends the set-up writes, offers the rule with
  `requestBackgroundConnection({ deviceId, rule })`, follows the rule's state and answers a tap itself only while no
  rule is active.
- [`app.js`](app.js) draws the page: the board's state, the rule's line, the list of stretches kept in IndexedDB,
  the player and the buttons.
- [`test/`](test) holds `node:test` tests of the wire format, the decoder, how stretches are added and what
  `record.js` writes and asks beacio for, against a made-up board, and `node --check` of each script.

## Limits

- beacio keeps the values it receives up to a limit per tab. If beacio had to drop values, the characteristic
  fires a `beacio:overflow` event, and the page marks that stretch "beacio reported values it could not keep".
- One background connection per site: this page and the [LED example](../led-continuity), which share the Pages
  address, cannot both hold one for the same person at once.
- A rule needs the board to itself: this page and another website's page cannot both hold one for the same board.
  While another website's is registered, the offer rejects with `InvalidStateError`, and the page's rule line shows
  beacio's answer.
- At 16 kHz, 6 % of samples are cut on the link and filled in.
- The board's audio messages carry no sequence number: audio lost on the way is put back as silence, from the
  arrival times.
- The tests cover the bytes, the decoder and `record.js` against a made-up board. Verify radio behavior and
  background timing with the board and an iPhone.

## Test

From this folder, `node --test` runs the tests, with no packages to install (Node 22 or later).
