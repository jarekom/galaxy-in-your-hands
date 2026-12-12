# Genesis Star Atlas

Explore the Milky Way and Andromeda in an interactive 3D star atlas. Search real astronomical catalogues, fly to stars and planetary systems, and trigger simulated stellar events. Use a mouse and keyboard or turn on optional webcam hand tracking to navigate by gesture.

## Run locally

Use Node.js 22 or newer and a browser with WebGL 2. Chrome and Edge are recommended.

```sh
npm ci
npm start
```

On Windows, **Start Genesis.cmd** also installs dependencies on first launch and opens the atlas. Press **/** to search, **H** for controls or **C** to enable the camera. Camera access requires localhost or HTTPS. MediaPipe processes camera frames on your device and may send performance and usage metrics to Google. [MediaPipe Tasks privacy notice](public/licenses/mediapipe-NOTICE.txt)

## Deploy

Genesis runs in the browser. Vite builds the site into `dist/`, including the catalogues, textures and camera model. Serve that directory at the root of a site over HTTPS.

| Cloudflare Pages setting | Value |
| --- | --- |
| Framework preset | None |
| Root directory | Repository root |
| Build command | `npm run build` |
| Build output directory | `dist` |

Connect the GitHub repository and select its default branch as the production branch. Cloudflare Workers Static Assets can also serve the same build. [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)

## Search and fly

Press **/** or **Ctrl+K**, or click **Search**. Results span both galaxies. Narrow the results with the galaxy filters, then click a row or use the arrow keys and Enter. Try **M31-V1**, **PSO J010.3637+41.1696**, **Sirius**, **HIP 32349**, **Solar System**, **Saturn**, or **TRAPPIST-1 e**.

Flights start at the current camera position. The camera pulls back, pans and descends onto the destination. Start another search to redirect a flight or press **Esc** to return to a galaxy overview. The button next to the logo switches galaxies. In a planetary system, select a planet by name. Space returns to the star, then to the previous map view. Press **G** to visit the Sun and cycle through planetary systems.

## Exploring the star field

Zoom out with the wheel, minus button or two pinches. From a planet you pass through its system, then into the surrounding star field. Stop at any distance. Zoom back in before panning to revisit the star. Right-drag or use one pinched hand to move across the field. Select a star directly or choose one of the three **Nearby** destinations.

The field width estimates the horizontal span at the camera's target depth. Nearby distances use catalogue positions in the model, including estimated depths in Andromeda. They are approximate and only cover the bundled sample. Each planet, star and galaxy view has its own zoom reference. Use **R** to go directly to the overview.

## Repeating a zoom

Press **C** and allow camera access. Press **T** for the animated tutorial or **H** for all controls. Keep both hands well lit and inside the frame.

1. Touch thumb to index finger on each hand. Gathering the other fingers into the pinch also works. Keep the fingertips above the palm. Wait for **Zoom ready**.
2. Spread your hands to zoom in, or move them closer to zoom out. Zoom stays centred on the starting midpoint.
3. Release either pinch to stop. Keep both hands open while returning to the starting position. Pinch again to repeat. Open hands can move quickly without triggering a supernova.

After using two hands, show **one open palm** briefly before switching to a one-hand command. If the camera loses a hand, zoom stops and the next grip sets a fresh baseline.

## Controls

| Action | Camera | Mouse or keys |
| --- | --- | --- |
| Rotate or spin | Move one open palm slowly or sweep quickly | Drag or flick |
| Zoom | Hold two pinches and change the gap | Scroll or + / − |
| Pan | One pinch with three fingers up, then drag | Right-drag |
| Roll | Point both index fingers up and tilt like a wheel | Q / E |
| Focus | Point until the ring turns green, then pinch briefly | Click or Space |
| Explore the surrounding stars | Bring both pinches closer and repeat | Scroll out or − |
| Return to the prior view | | Space |
| Create a star | Hold two V signs in galaxy view | N |
| Supernova | Show an open palm, then hold one V sign for a second | S |
| Black hole | Show an open palm, then hold a fist for a second | B |
| Visit the next planetary system | Point and pinch a star labelled with planets | G or the planet icon |
| Reset view, controls, hide interface | | R, H, P |
| Camera, sound, fullscreen | | C, M, F |

Hold stellar poses steady for about one second. A V sign uses just the index and middle fingers. Open your hand to rearm. The camera and sound start off. MediaPipe runs locally and the app does not request a microphone.

Hover or point to see which stars can produce a supernova or a black hole. A green ring holds the chosen star through fingertip movement or a brief tracking gap. Pinch thumb to index for about 100 ms to confirm. Move your pointing hand to aim again. For either stellar event, start with one open palm and hold the event pose until the countdown completes. Gestures, buttons and keys use the focused star when eligible. Otherwise the simulation announces and opens an eligible star automatically. Opening the hand after confirmation does not cancel it. Select a marker to revisit a remnant. Zoom up to 7× to see the pulsar and its magnetic poles. Click the galaxy centre to visit M31* or Sagittarius A*.

## Design and science notes

- [Apple Vision Pro gestures](https://support.apple.com/en-my/guide/apple-vision-pro/tan1e2a29e00/27/visionos/27) use a held two-handed pinch for zoom. [Ultraleap’s pinch detector](https://docs.ultraleap.com/xr-and-tabletop/xr/unity/plugin/features/pinch-detector.html) uses separate engage and release thresholds. Genesis measures pinch separation relative to each palm. It uses a short hold, ignores tiny changes in span, and keeps zoom separate from pan and roll, following the single-operation options in [Microsoft’s manipulation handler](https://learn.microsoft.com/en-us/windows/mixed-reality/mrtk-unity/mrtk2/features/ux-building-blocks/manipulation-handler?view=mrtkunity-2022-05). The thresholds are app-specific starting values.
- The [catalogue credits and methods](public/sources.txt) cover 2,686 Cepheids and 7,543 red supergiant candidates in Andromeda. Only the sky coordinates are observed. The disk model estimates depth. Proposed extragalactic planets such as the possible companion in [PA-99-N2](https://arxiv.org/abs/0906.1050) are excluded.
- The Milky Way sample joins HYG v4.1 stars and NASA Exoplanet Archive hosts by catalogue identifiers. HYG selection includes proper names, magnitude 6.5 or brighter, neighbours within 25 parsecs and planet-host matches with usable distances. The local sample is concentrated near the Sun. A further 3,158 classical Cepheids and 14,654 RR Lyrae stars supply distant targets across the disk and inner halo. Search for **CG Cas**, **RR Lyrae** or a Gaia DR3 source ID. Hover near a Milky Way star and scroll in to follow its depth. The eight solar planets and 6,449 archive planets are searchable. Orbital spacing and sizes are compressed, and viewing a planet fixes its phase for inspection.
- Selectable stars use catalogue records unless created during the session. Unresolved background points, dust, the spacing between galaxies and stellar close-ups are procedural. Supernova and black hole controls stage fictional events using spectral type or luminosity as a selection aid. The [Crab Nebula](https://science.nasa.gov/3d-resources/crab-nebula/) inspired the wind rings, filaments and axial jets.
- Black holes remain unresolved at every map zoom. Click the centre or search for **M31*** or **Sagittarius A*** to open a magnified illustration. Its generic accretion disk uses a nonrotating black hole model inspired by [NASA’s disk visualization](https://science.nasa.gov/svs/black-hole-accretion-disk-visualization/). The brightness, disk orientation and colours are illustrative. Session changes last until reload.

## Galaxy shapes

Press **R** to restore the default projection. Both maps keep their orientation until you rotate them. The zoom readout is relative to the current view. Close-ups use their own scale.

- **Andromeda** opens north up, east left. The camera and star positions share a 780 kpc distance, 77° inclination and 38° position angle. The disk uses [Herschel measurements of the offset molecular cloud rings](https://arxiv.org/abs/1306.2913) and [a measured luminosity profile](https://arxiv.org/abs/1106.3564). The render simplifies the bulge to a sphere and the stellar disk to a single plane for catalogue positions.
- **The Milky Way** opens face-on with the Sun below the centre. This viewpoint is a reconstruction from inside the Galaxy. Six arm segments use [maser parallax fits](https://arxiv.org/abs/1910.03357) and the bar follows [red clump star counts](https://arxiv.org/abs/1504.01401). Beyond the fitted intervals, the arms fade along extrapolated paths. The far side is particularly uncertain.
- The star samples are incomplete. Light between the catalogued stars, dust lanes, small clusters and colours are synthesized. The map does not predict visual brightness or reproduce a particular telescope exposure.

## Refresh the bundled data

The atlas loads bundled catalogue snapshots. Run `node scripts/catalogues.mjs` with Node 22+ and curl for the original catalogues and `node scripts/variables.mjs` for the distant Milky Way sample. Recheck counts, identifiers and source credits when changing snapshots.

## Checks

Run `npm test` for synthetic hand tracks, catalogue checks and galaxy projection tests, then `npm run build`. For a physical camera check, repeat three zoom strokes with open-hand returns, release one hand mid-stroke and move it out of frame, then regrip. Confirm that the level holds through each return, that no event fires and that the next stroke starts without a jump.

## License and credits

The Genesis application code is covered by the [ISC license](LICENSE). The bundled data, images, fonts and hand-tracking components have their own terms. [Data and image credits](public/sources.txt) · [Third-party licenses and notices](public/licenses)
