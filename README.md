# SkyGrab

Explore the Milky Way and Andromeda in an interactive 3D star atlas. Search real astronomical catalogues, fly to stars and planetary systems, and trigger simulated stellar events. Use a mouse and keyboard or turn on optional webcam hand tracking to navigate by gesture.

[Open SkyGrab](https://skygrab.pages.dev/) · [What’s new](CHANGELOG.md)

The changelog is also available under **Controls** in the atlas.

## Name and address history

| | Current | Previous |
| --- | --- | --- |
| App name | SkyGrab | Genesis Star Atlas, displayed as Genesis in the app |
| GitHub repository | `jarekom/skygrab` | `jarekom/galaxy-in-your-hands` |
| Public website | `https://skygrab.pages.dev/` | `https://galaxy-in-your-hands.pages.dev/` |

The previous website has its own redirect-only Pages project. Deploy app updates to the `skygrab` project.

## Run locally

Use Node.js 22 or newer and a browser with WebGL 2. Chrome and Edge are recommended.

```sh
npm ci
npm start
```

On Windows, **Start SkyGrab.cmd** also installs dependencies on first launch and opens the atlas. Press **/** to search, **H** for controls or **C** to enable the camera. Camera access requires localhost or HTTPS. MediaPipe processes camera frames on your device and may send performance and usage metrics to Google. [MediaPipe Tasks privacy notice](public/licenses/mediapipe-NOTICE.txt)

Run `npm run preview` to build the current checkout and serve the production preview. Run `npm run dev` for live updates while editing.

## Deploy

SkyGrab runs in the browser. Vite builds the site into `dist/`, including the catalogues, textures and camera model. Serve that directory at the root of a site over HTTPS.

| Cloudflare Pages setting | Value |
| --- | --- |
| Framework preset | None |
| Root directory | Repository root |
| Build command | `npm run build` |
| Build output directory | `dist` |

Connect the GitHub repository and select its default branch as the production branch. Cloudflare Workers Static Assets can also serve the same build. [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/) · [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)

### Enable the feedback form

Deploy with Pages Functions support. For Direct Upload projects, use the Pages CLI deployment flow from the repository root after building `dist/`. The feedback form calls `/api/feedback`. The other routes serve static assets. [Pages Functions](https://developers.cloudflare.com/pages/functions/get-started/) · [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)

Configure the following in the Pages environment that will accept feedback. Give a preview its own database, Turnstile widget and GitHub installation on a test repository before enabling submissions there.

| Setting | Value |
| --- | --- |
| `AI` | Workers AI binding. Inference uses the `galaxy-feedback` gateway in the same account. |
| `FEEDBACK_DB` | D1 binding. Apply [feedback/schema.sql](feedback/schema.sql) before enabling feedback. |
| `TURNSTILE_SITE_KEY` | Public key for a managed Turnstile widget registered to the Pages hostname. |
| `TURNSTILE_SECRET_KEY` | Turnstile secret stored as a Pages secret. |
| `FEEDBACK_RECEIPT_SECRET` | Random signing secret of at least 32 bytes stored as a Pages secret. |
| `GITHUB_APP_ID`, `GITHUB_INSTALLATION_ID` | IDs for the GitHub App and its installation on the target repository. |
| `GITHUB_APP_PRIVATE_KEY` | GitHub App PEM key stored as a Pages secret. |
| `FEEDBACK_GITHUB_REPO` | The GitHub repository receiving feedback, in `owner/repository` format. |
| `FEEDBACK_DEPLOYED_COMMIT` | Optional full SHA for the build being deployed. Set it with each deployment that uses it to check whether a fix shipped. |

Give the GitHub App **Issues: Read and write**, **Pull requests: Read-only** and **Contents: Read-only**, and install it on the target repository only. Create the labels `public-feedback`, `needs-triage`, `bug`, `feature-request` and `needs-human-review` in that repository. The form applies the last label when AI review was skipped, failed, or the submitted draft changed. [GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/setting-up-a-github-app/choosing-permissions-for-a-github-app) · [Pages bindings](https://developers.cloudflare.com/pages/functions/bindings/)

The server checks Turnstile before consuming quota. It allows up to 50 clips, 50 AI reviews, and 50 GitHub issue creation attempts per UTC day. Each recording is limited to 60 seconds. Audio and drafts bypass Gateway caching and request logging. If review is down, typed issues can still be submitted. If GitHub or verification is down, the form keeps the text available to copy.

Apply `feedback/schema.sql` to existing feedback databases before deploying the verification screen. It adds a verification table and index. A successful check opens the form with a five-minute pass for one review and the same set of drafts through submission.

## Search and fly

Open **Featured** (the gold stars beside Search) to choose one of seven systems. Use the arrows above the object name to fly to the previous or next stop. Search also accepts **featured systems**, **binary stars** and **triple stars**. Select **Visit Proxima’s planets** in the Alpha Centauri overview to explore the red dwarf separately.

These scenes illustrate observed systems at their current stage. Sizes, distances, orbital phases, gas flows and time scales are illustrative. The featured hosts stay available throughout the visit and are excluded from stellar experiments. Create star still starts a separate simulation.

Press **/** or **Ctrl+K**, or click **Search**. Results span both galaxies. Narrow the results with the galaxy filters, then click a row or use the arrow keys and Enter. Try **M31-V1**, **PSO J010.3637+41.1696**, **Sirius**, **HIP 32349**, **Solar System**, **Saturn**, or **TRAPPIST-1 e**.

Search by type with **red giants**, **white dwarfs**, **yellow stars**, **Cepheids** or **red supergiant candidates**. **Pulsars** or **neutron stars** finds six Milky Way pulsars and one X-ray pulsar in Andromeda. **Black holes** includes both galactic centres. **Forming stars** and **supernova remnants** reflect your current visit. The atlas shows up to 60 matches at a time.

Flights start at the current camera position. The camera pulls back, pans and descends onto the destination. Start another search to redirect a flight or press **Esc** to return to a galaxy overview. The button next to the logo switches galaxies. In a planetary system, click a planet, point and pinch, or choose it by name. Space returns to the star, then to the previous map view. Press **G** to visit the Sun and cycle through planetary systems.

## Exploring the star field

On a phone or tablet, tap a star or planet to visit it. Drag one finger to rotate. Spread or pinch two fingers to zoom around their midpoint, or slide them together to pan. Use **Star system** to leave a planet and **Galaxy view** to return to the map.

Zoom out with the wheel, minus button or two pinches. From a planet you pass through its system, then into the surrounding star field. Stop at any distance. Zoom back in before panning to revisit the star. Right-drag or use one pinched hand to move across the field. Select a star directly or choose one of the three **Nearby** destinations.

The field width estimates the horizontal span at the camera's target depth. Nearby distances use catalogue positions in the model, including estimated depths in Andromeda. They are approximate and only cover the bundled sample. The zoom readout uses the galaxy overview as a common reference. Aim at a star or planet and keep zooming to follow it into close-up. Use **R** to go directly to the overview.

## Repeating a zoom

Press **C** and allow camera access. Press **T** for the animated tutorial or **H** for all controls. Keep both hands well lit and inside the frame.

1. Touch thumb to index finger on each hand. Gathering the other fingers into the pinch also works. Keep the fingertips above the palm. Wait for **Zoom ready**.
2. Spread your hands to zoom in, or move them closer to zoom out. Zoom follows a locked target or the starting midpoint.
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
| Supernova | Hold one V sign steady for a second | S |
| Black hole | Make a fist, open your palm in place and close it again within 3 seconds. Move your palm away to resume steering. | B |
| Visit the next planetary system | Point and pinch a star labelled with planets | G or the planet icon |
| Reset view, controls, hide interface | | R, H, P |
| Camera, sound, fullscreen | | C, M, F |

Open the speaker for the compact music player. Use the arrows to switch tracks, drag the volume slider or press M to play or mute. Close the player with the speaker button without interrupting playback. After activation, point and dwell to switch scores. The browser synthesises Orbit’s pulsing sequencer, Drift’s plucked harmonics and First Light’s swelling strings locally.

Choose the bookmark icon in the player for **Remember my place on this device**. Saving is off by default. Click, tap or use the keyboard to opt in. The browser stores a version, the preference and catalogue IDs in local storage. Choose Resume after reloading. Generated planets resume at their catalogue host. Created stars and changes disappear on reload. Forget removes the bookmark and stops saving.


A V sign uses just the index and middle fingers. One fist stops motion, even if you keep it closed. To press a button, point until the green ring fills. Move away to cancel. The camera and sound start off. MediaPipe runs locally. The microphone is requested only when you choose to record feedback.

Point at a star or planet until the ring turns green. Pinch briefly to focus or use two pinches to zoom. Short tracking gaps and small movements preserve the target.

## What if?

Zoom into a system and use either gesture directly. After two-handed zoom, show one open palm to resume. Buttons and keyboard shortcuts ask you to confirm within five seconds. From a planet, the view pulls back to the host star before the event starts. Press Escape or navigate away to cancel a queued event. Galaxy cores, forming stars and existing remnants cannot be changed.

These are accelerated, fictional experiments, including for stars like the Sun. Open **Outcomes** to see the assumed masses, the model and each planet’s current state. Use a marker or search to revisit a system. The simulation continues while you explore elsewhere. Reload to restore the catalogue and remove created stars.

- **Black hole** starts at the original stellar mass. Choose **Double mass** to tighten the orbits. After the disk forms, select Earth and choose **Close pass**. A grazing or deep encounter can strip material, expose a core or break up a planet. This control requires a modelled orbit and usable masses and radius.
- **Supernova** sends light ahead of an expanding shell. At each planet, the shell’s arrival changes the central mass in a two-body orbit model. Orbital escape and physical damage are separate outcomes. For example, Earth can escape intact in the hypothetical solar explosion. If your planet breaks up or leaves the system, the camera returns to its host. Its outcome remains listed, and it leaves search and navigation.

The two stellar experiments use independent planetary paths from the moment of transformation and omit remnant kicks and fluid dynamics. The accretion disk, inspection light, damage bands and debris are illustrations. [Modelling assumptions and references](public/sources.txt) describe the energy scales, mass loss and tidal approximation.

## Creating stars

Press **N** or hold two V signs in the galaxy view. Star formation shows the star’s spectral type, mass, radius and temperature as the cloud collapses. Each group of five births spans five stellar families. Planets grow in the disk and become selectable one by one. **Skip time-lapse** advances to the end of the first minute. Search for **forming stars** during growth or use the star’s name afterwards.

Watch for a close-up as neighbouring worlds approach. A glancing impact can exchange material and send both bodies into new orbits. A merger can leave rings or a moon. Select a survivor to inspect the impact and its changed properties. Reduced motion suppresses the close-up, flare, moving grains and ejecta.

To replay an example, open the atlas with `?seed=5` for a glancing impact or `?seed=2` for a merger. Create the first star in Andromeda and choose **Skip time-lapse**. The encounters occur about six and eleven seconds later, respectively.

## Exploring planets

Search for **Hadar** to compare the lava flows on **b** and **d** with the rocky surface of **c** and the ocean on **e**. Each illustrated world has a repeatable seed based on its identity. The browser draws terrain, fissures, water and clouds as you visit, without saving individual surface images. The eight Solar System planets use their own maps.

Press **G** to cycle through known systems. Search for **Canopus** in the Milky Way or **PSO J010.4821+41.8828** in Andromeda to discover a simulated system. Once you visit, search by planet name, for example **Canopus b**. Reloading clears discoveries. Visiting the same catalogue star reveals the same planets again.

For variety, about half of catalogue stars without known systems get one to eight simulated planets. This is a design choice. Every planet shown in Andromeda is simulated. A created star starts with a seeded system. Known systems keep their catalogue membership.

Use **Star details** to change orbital speed in a catalogue system. At 1×, Earth completes a year in about 62 seconds. The star, planets and modelled moons pull on one another. Orbit guides update as their paths change. Catalogue systems resume when revisited. Created systems keep evolving while you explore. Planet details shows modelled distance, period, eccentricity and tilt alongside available physical measurements. The lower-left caption retains reported values. Body sizes, spacing and stellar motion are compressed. Spins use a separate display clock so surfaces remain visible. See the [data sources and modelling assumptions](public/sources.txt).

Use `?systems=off` to explore only catalogue systems or `?effects=low` to reduce surface detail, dust and debris. The two settings work independently.

## Design and science notes

- [Apple Vision Pro gestures](https://support.apple.com/en-my/guide/apple-vision-pro/tan1e2a29e00/27/visionos/27) use a held two-handed pinch for zoom. [Ultraleap’s pinch detector](https://docs.ultraleap.com/xr-and-tabletop/xr/unity/plugin/features/pinch-detector.html) uses separate engage and release thresholds. SkyGrab measures pinch separation relative to each palm. It uses a short hold, ignores tiny changes in span, and keeps zoom separate from pan and roll, following the single-operation options in [Microsoft’s manipulation handler](https://learn.microsoft.com/en-us/windows/mixed-reality/mrtk-unity/mrtk2/features/ux-building-blocks/manipulation-handler?view=mrtkunity-2022-05). The thresholds are app-specific starting values.
- The [catalogue credits and methods](public/sources.txt) cover 2,686 Cepheids and 7,543 red supergiant candidates in Andromeda. Only the sky coordinates are observed. The disk model estimates depth. Proposed extragalactic planets such as the possible companion in [PA-99-N2](https://arxiv.org/abs/0906.1050) are excluded.
- The Milky Way sample joins HYG v4.1 stars and NASA Exoplanet Archive hosts by catalogue identifiers. HYG selection includes proper names, magnitude 6.5 or brighter, neighbours within 25 parsecs and planet-host matches with usable distances. The local sample is concentrated near the Sun. A further 3,158 classical Cepheids and 14,654 RR Lyrae stars supply distant targets across the disk and inner halo. Search for **CG Cas**, **RR Lyrae** or a Gaia DR3 source ID. Hover near a Milky Way star and scroll in to follow its depth. The eight solar planets and 6,449 archive planets are searchable. Orbital spacing and sizes are compressed. The camera follows a selected planet along its orbit.
- Stellar labels combine the catalogue spectrum with a type when the classification is clear. Colours, surface textures, apparent sizes and accelerated pulsations are illustrative. The [Crab Nebula](https://science.nasa.gov/3d-resources/crab-nebula/) inspired the wind rings, filaments and axial jets.
- Black holes remain unresolved at every map zoom. Click the centre or search for **M31*** or **Sagittarius A*** to open a magnified illustration. Its generic accretion disk uses a nonrotating black hole model inspired by [NASA’s disk visualization](https://science.nasa.gov/svs/black-hole-accretion-disk-visualization/). The brightness, disk orientation and colours are illustrative. Session changes last until reload.

## Galaxy shapes

Press **R** to restore the default projection. Use **Spin** beside the zoom buttons to pause or resume galaxy rotation. Tap the speed below it to cycle through 1×, 2× and ½×. The motion slows as you zoom in and pauses while you aim or navigate. The camera follows your selected system as the galaxy turns. Stellar surfaces rotate independently. Galaxy rotation starts off if your device requests reduced motion.

- **Andromeda** opens north up, east left. The camera and star positions share a 780 kpc distance, 77° inclination and 38° position angle. The disk uses [Herschel measurements of the offset molecular cloud rings](https://arxiv.org/abs/1306.2913) and [a measured luminosity profile](https://arxiv.org/abs/1106.3564). The render simplifies the bulge to a sphere and the stellar disk to a single plane for catalogue positions.
- **The Milky Way** opens face-on with the Sun below the centre. This viewpoint is a reconstruction from inside the Galaxy. Six arm segments use [maser parallax fits](https://arxiv.org/abs/1910.03357) and the bar follows [red clump star counts](https://arxiv.org/abs/1504.01401). Beyond the fitted intervals, the arms fade along extrapolated paths. The far side is particularly uncertain.
- The star samples are incomplete. Light between the catalogued stars, dust lanes, small clusters and colours are synthesized. The map does not predict visual brightness or reproduce a particular telescope exposure.

## Refresh the bundled data

The atlas loads bundled catalogue snapshots. Run `node scripts/catalogues.mjs` with Node 22+ and curl for the original catalogues and `node scripts/variables.mjs` for the distant Milky Way sample. Recheck counts, identifiers and source credits when changing snapshots.

For an offline refresh, pass a directory to `node scripts/catalogues.mjs` containing the two VizieR tables (`cds3` and `cds4`), `hyg.csv` and the PSCompPars TAP JSON response (`exo.json`) for the columns in the script.

## Checks

Run `npm test` for synthetic hand tracks, catalogue checks and galaxy projection tests, then `npm run build`. For a physical camera check, repeat three zoom strokes with open-hand returns, release one hand mid-stroke and move it out of frame, then regrip. Confirm that the level holds through each return, that no event fires and that the next stroke starts without a jump.

## License and credits

The SkyGrab application code is covered by the [ISC license](LICENSE). The bundled data, images, fonts and hand-tracking components have their own terms. [Data and image credits](public/sources.txt) · [Third-party licenses and notices](public/licenses)
