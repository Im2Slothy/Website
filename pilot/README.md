# Pilot: Breakwater

An original solo space combat game at the existing `/pilot.html` route. Patrol runs escalating AI waves. Flight Range gives you unarmed practice targets. It runs on a static web server with WebGL 2 and generates all ships, scenery, and sounds locally in the browser.

## Fly

- **W/S** forward and reverse, **A/D** strafe, **Space/Ctrl** rise and sink, and **Q/E** roll.
- Aim with the mouse or arrow keys. Right-click to capture the mouse where supported. **Z** centers the virtual stick.
- **C** toggles coupled flight assist. Decoupled mode preserves your world-space velocity through turns. **X** fires the braking thrusters in either mode. **Shift** spends boost charge. The mouse wheel adjusts the speed limit.
- **B** switches between Intercept and faster Transit. Transit takes weapons and shields offline until you switch back.
- Click or **J** fires the cannons. Use **T** to cycle targets. Aim at the lead pip for cannons. Keep the target near your sights until missile lock, then press **F**.
- **1–4** select balanced, engines, weapons, or shields. **V** changes camera. **P** pauses and opens options.
- Standard gamepads use the left stick for thrust and strafe, right stick for aim, bumpers for roll, up/down D-pad for vertical translation, and triggers for boost and cannons. The face buttons cycle target, launch missile, toggle flight assist, and change camera. Touch has on-screen sticks and controls.

## Dev and deployment

Serve the repository root over HTTP and open `/pilot.html`. The existing GitHub Pages deployment publishes Pilot without additional hosting or secrets.

```sh
npx http-server@14.1.1 . -a localhost -p 8788 -c-1
node --test pilot/test/flight.test.mjs
```

`flight.mjs` implements the 120 Hz Newtonian flight step and intercept math. `world.mjs`, `hud.mjs`, and `input.mjs` cover scenery, cockpit instrumentation, and input. The only vendored dependency is Three.js 0.160.1 under the [MIT license](vendor/THREE-LICENSE.txt).
