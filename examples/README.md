# Examples

- [Control one SwitchBot curtain](curtain) with a single HTML page. Try the local simulator, verify the model and firmware, and confirm the actual position after a movement.
- [Blink an LED](led-continuity) from a Web Bluetooth page or let beacio keep it blinking with the phone locked. Close older tabs and review any previous programs in beacio. The updated demo checks `getRegistrations()` before Stop and verifies removal. [Open the live demo](https://wklm.github.io/beacio-sdk/?v=2.2.4.1).
- [Tap to record](tap-to-record) with a Seeed XIAO nRF52840 Sense board with beacio's demo firmware: a tap on the board starts recording, the next tap stops it. After the person approves the website's rule for the device, beacio answers that device with Safari closed and the iPhone locked. The firmware is not published: `device.js` is the one file to replace for another device with one notify and one write characteristic. [Open the page](https://wklm.github.io/beacio-sdk/tap-to-record/).
