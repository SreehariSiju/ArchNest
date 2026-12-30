<p align="center">
  <img src="docs/img/logo.png" width="112" alt="ArchNest logo">
</p>

<h1 align="center">ArchNest</h1>

<p align="center">
  <b>A resin slicer built for dental labs.</b><br>
  Pack dental arches tightly on the build plate, add supports, hollow them, and slice straight to a print file for Phrozen and other ChiTu-based LCD printers.
</p>

<p align="center">
  <a href="https://github.com/SreehariSiju/ArchNest/releases/latest"><img alt="Download" src="https://img.shields.io/github/v/release/SreehariSiju/ArchNest?label=download&color=1c2d5a"></a>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-1c2d5a">
  <img alt="Linux" src="https://img.shields.io/badge/Linux-x64-1c2d5a">
  <img alt="License" src="https://img.shields.io/badge/license-all%20rights%20reserved-lightgrey">
</p>

<p align="center">
  <img src="docs/img/arrange.png" alt="Twelve dental arches auto-arranged on a Phrozen Sonic Mighty Revo build plate">
</p>

## At a glance

ArchNest takes your dental STL files and turns them into a ready-to-print plate in a few clicks.

> ✅ **Tested in daily lab use on the Phrozen Sonic Mighty Revo 14K and 16K:** slicing, sending over WiFi and real prints.

| | |
| --- | --- |
| **Arrange** | Nests arches into each other's curves to fit more per plate. |
| **Repair** | Fixes broken models as they load, and offers to cut a base that isn't flat. |
| **Support** | Dental support presets, tree supports and rafts, auto or by hand. |
| **Hollow** | Hollows models to save resin, and adds vent holes at the base, away from the teeth. |
| **Slice** | Writes the `.ctb` print file itself, in seconds, on your graphics card. Prints come out the right way round. |
| **Check** | Models that touch, hang over the edge or sit on a damaged LCD spot turn red. Floating parts are found after slicing. |
| **Send** | Uploads to the printer over WiFi (25 MB in about 25 s) and can start the print. |
| **Calibrate** | Exposure test to dial in a new resin, or an accuracy test (five 10 mm cubes) to check the printer prints true to size. |
| **Work your way** | Several plates in tabs, undo/redo, copy/paste, light and dark mode. |

New in this version: see [What's new](#whats-new) or the full [CHANGELOG](CHANGELOG.md).

## Everything automatic

Drop in your STL files and ArchNest does the routine work for you. Each step can be checked or changed by hand.

| When | ArchNest automatically… |
| --- | --- |
| **You import** | **repairs** each model (broken triangles, wrong-way faces, holes, inside-out parts) · **lays it flat** on its largest flat face · **finds hollow models** and keeps them hollow · **checks the base**: if it isn't flat, suggests the exact **cut height** and cuts on your OK · **arranges** the plate |
| **You click Arrange** | **nests** the arches into each other's curves, avoiding LCD dead zones · *Squeeze more* tries layouts for 15 s to fit extra arches |
| **You add supports** | places **supports** under every overhang and floating island, with dental presets, tree supports and rafts |
| **You hollow** | hollows with the wall you set and **offers vent holes**, placed at the base, far apart and **clear of the teeth** |
| **You arrange or move** | **checks collisions** all the time: models that touch, hang over the edge or sit on a dead zone turn red |
| **You slice** | slices on the graphics card in seconds · **checks every layer** for parts that would print in mid-air · works out print time, resin, weight and cost |
| **You send** | **finds printers** on your network · converts to the printer's format · uploads and can **start the print** |

## Feedback

ArchNest is built in a dental lab and grows from real use. Tell us how it works for you:

- In the app, click **Feedback** (top left) and pick *Share your experience*, *Report a problem* or *Suggest a feature*.
- Or open an [issue on GitHub](https://github.com/SreehariSiju/ArchNest/issues/new/choose).

Please don't upload patient files or names. A screenshot or a photo of the print is enough.

## Support ArchNest

ArchNest is free. If it saves you time and you'd like to support it, you can [buy me a coffee](https://buymeacoffee.com/sreeharisiju) (also the yellow cup next to *Feedback* in the app).

---

## Contents

- [At a glance](#at-a-glance)
- [Everything automatic](#everything-automatic)
- [Feedback](#feedback)
- [What's new](#whats-new)
- [Why ArchNest](#why-archnest)
- [Download and install](#download-and-install)
- [Quick start](#quick-start)
- [Features](#features)
  - [Printer and job settings](#printer-and-job-settings)
  - [Models](#models)
  - [Tool strip](#tool-strip)
  - [Repair and flat bases on import](#repair-and-flat-bases-on-import)
  - [Moving models by hand](#moving-models-by-hand)
  - [Collision checks](#collision-checks)
  - [Slicing and the layer view](#slicing-and-the-layer-view)
  - [Saving and sending to the printer](#saving-and-sending-to-the-printer)
  - [Build tabs](#build-tabs)
  - [Light and dark mode](#light-and-dark-mode)
- [Keyboard and mouse](#keyboard-and-mouse)
- [Supported printers and files](#supported-printers-and-files)
- [Tips for faster prints](#tips-for-faster-prints)
- [FAQ](#faq)
- [License](#license)

---

## What's new

**1.0.38**
- **Flat bases are no longer flagged:** *Lay flat* used to leave some models tilted by about 0.1°, so a flat base looked uneven. It now lays them exactly flat. Teeth and gums that lean out over the base are ignored; only a bottom that really hangs above the plate counts. Unevenness up to 0.3 mm is taken up on import by sinking the model that much.
- **No more cut and hole pop-ups:** a small notice at the top of the view says when a base is not flat or a hollow model has no vent holes. Its button selects those models and opens the *Cut* or *Holes* tool.
- **Pause, resume and stop a print** with the buttons under the print progress bar. Stop asks first.
- **Plate locking:** click the lock on a plate's button. Its models can't be moved, changed or removed, and new files go to another plate.
- **Print history:** every print with its STL names, printer, start time, result, duration, layers and resin, with search. It also reads the history kept by the printer.
- **Backup:** *Save backup* puts every build in one .zip, with all models as STL files under their own names. *Open backup* (or dropping the .zip on the plate) brings everything back where it was. Text on models comes back as part of the model.

**1.0.37**
- **Text wraps round the model:** text follows the surface of the model (curved front, sides, inside of the arch, round the corners) instead of standing flat in the air. Near the base or gum edge it moves up or down to stay on the model; a part that can't fit there is left out. Dragging from the gap between letters now moves the text instead of adding a second one.
- **Plate count fixed:** the model count on the plate buttons now updates every time models are added, removed, undone or moved.
- **Removing a model with ✕ in the list can be undone** with Ctrl+Z (before, Ctrl+Z undid the step before it).

**1.0.36**
- **No more false "Base is not flat":** the check now looks at one thing: is the whole arch there in the bottom layer? If so, nothing is asked or cut. A small flap or uneven bottom (up to 1.5 mm) is trimmed by itself (Ctrl+Z undoes it). Only a model with a real piece of its base missing is asked about; crowns, rings and other parts never are.
- **Raw scans become models on import:** an open scan is stood teeth up and level, the teeth are kept exactly as scanned, and a low flat base (about 3 mm under the scan) is added. The *Model* button is gone: nothing to press.
- **Finished models with hairline cracks** are no longer mistaken for raw scans.

**1.0.35**
- **Scan to model, rebuilt:** works like a model builder now. Select the scan and open *Model*: a red plane shows the trim height (automatic, or type your own). Everything below it is cut away (ragged scan edges, uneven bottom); the scan above it is kept exactly as scanned, so the teeth are untouched; the cut edge goes straight down to a flat base. No more solid blob or rough teeth.
- **Raw scans load teeth up:** an open intraoral scan is stood teeth up on import (not laid flat) and skips the *Base is not flat* question; the status line points to the *Model* tool.

**1.0.34**
- **Scan to model has its own button:** the new *Model* tool (under *Cut*) turns a raw scan into an arch model with a flat base.
- **Movable text, like PreForm:** *Add text*, click the model, then drag the text over the model to move it. While it is selected (blue box) change its text, size, depth or angle (⟲ / ⟳ 15°); *Delete text* or Del removes it. Ctrl+Z undoes each change. Text becomes part of the model when it is flipped, laid flat, filled or made into a model.
- **Squeeze more works on the whole build:** the models of all plates are packed again from the first plate on, so they fit on as few plates as possible; plates left empty are removed. Plates already sent to a printer stay as they are (also *To next plate* skips them).

**1.0.33**
- **Text on models:** the new *Text* tool puts a name or label on a model as raised letters. Type the text (empty = the model's name), set height and depth, click the spot on the model. Ctrl+Z removes it.
- **Several plates per build:** like Bambu Studio. When the models don't fit, Arrange and import put the rest on the next plate (a new one is added). *+ Plate* adds an empty plate, *To next plate* moves the selected models, click a plate to work on it, right-click its button to remove it. Each plate is sliced and sent on its own and its file is named after its own models.
- **Slice & print:** slices the plate, uploads it to the printer used before with this printer profile (or the one online with the same screen) and starts the print. One question before it starts, with *Don't ask again*. No matching printer found: the Send window opens.
- **Printed mark:** a green ✓ on the plate and a green plate border once the printer confirmed it got the file. It goes away when anything on that plate changes.
- **Scan to model:** in the Cut panel, *Make model* turns a raw scan into a printable arch model with a flat base (teeth up). A closed scan keeps every detail and gets a base under it; an open scan is rebuilt as a solid from its top surface down to the base.
- **Printers and resins:** adding a printer asks only for its name, screen resolution and build size (no preset printers), or import a ChiTuBox profile / .ctb. Resins follow the screen resolution: a 14K resin stays with the 14K printer, a new printer starts with the resins of a printer with the same screen, and an imported resin goes to the matching printer.

**1.0.32**
- **Your printers only:** a new install starts with no printers and asks for yours: pick a known printer (Phrozen Sonic Mighty Revo 14K / 16K) or *Other* and enter its size. *+ New printer* uses the same window. There are no built-in printers any more (and no *Restore built-in*): every printer in the list is yours and *Delete* removes it for good. Existing installs keep the printers they show now, with their resins, dead zones and builds.

**1.0.31**
- **Deleted printers stay deleted:** the printer list (and all settings) is now written to disk straight away and when the app closes, so a printer you delete no longer comes back after a restart.
- **Buy me a coffee:** ArchNest is free; if you'd like to support it, the yellow cup next to *Feedback* opens https://buymeacoffee.com/sreeharisiju.

**1.0.30**
- **Flat base check fixed:** only the bottom layer decides if a model sits flat. A model whose bottom touches the plate fully, or as an arc or ring across the model (an arch whose teeth lean out over the base), is left alone: no cut or fill is offered, and *Fill gaps* skips it. *Fill gaps* now only fills under surfaces that face down, so it no longer builds columns under the steep sides of the teeth.

**1.0.29**
- **Outer Boundary Offset:** new resin setting (*Accuracy* group) that moves the outside edge of every layer: a + value makes parts bigger, − smaller, to correct prints that come out too big or too small. Holes inside a layer keep their size. Set per resin profile, 0 = off.

**1.0.28**
- **Dead zone check print:** in *LCD dead*, *Make check print* makes a thin sheet (thickness you choose) where the whole screen lights up except the dead zones you marked. The printed sheet has gaps where the zones are, so you can check they sit on the real damaged spots. Save it or send it like any other file.

**1.0.27**
- **Fill gaps under the base:** for a model whose base is uneven but too short to cut, *Fill gaps* (in the "Base is not flat" question, or *Cut* > *Fill selected / Fill all*) fills the space between the plate and the underside of the model, up to the height you set, so it sits flat and keeps its full height. Ctrl+Z removes it.
- **Resin profiles per printer, like ChiTuBox:** each printer has its own resin list, and switching printer switches to that printer's resins. On first start your resins are split by name ("14K" ones go to the 14K, "16K" ones to the 16K); others are copied to every printer.

**1.0.26**
- **Slice & send:** next to *Slice* there is now a *Slice & send…* button. It slices the plate and opens *Send to printer* straight after, where you can send the file or send it and start the print. If the plate is already sliced, it opens the send window right away.

**1.0.25**
- **Updates inside the app:** ArchNest checks for a new version quietly in the background and downloads it. A small green arrow appears next to *Feedback* when it is ready; click it and choose *Restart and update*, and ArchNest updates itself and opens again, with your builds, settings, resins and dead zones kept. Nothing pops up by itself. (Portable and Linux copies: the arrow opens the download page.)

**1.0.24**
- **Simpler view cube arrows:** ▲ goes up one step and stops at the top, ▼ stops at the bottom, ◀ ▶ turn round the plate (front, right, back, left), and from the top or bottom ◀ ▶ drop to that side. Every click lands exactly on a face.

**1.0.23**
- **View cube arrows fixed:** every click lands exactly on a face, even quick clicks. From the top or bottom, the side triangles turn to that side of the plate, and pressing ▲ or ▼ again and again rolls all the way round (front, top, back, bottom).

**1.0.22**
- **View cube controls:** small triangles on each side of the cube turn the view 90° to the next face (above, below, left, right), the ⌂ home button sits at its top left, and X / Y / Z axis lines on the cube show the directions.

**1.0.21**
- **Full plate leaves out the last models by name:** import Upper 1–9 when only 8 fit and Upper 9 is the one parked beside the plate. Parked models are lined up in name order.
- **Delete** button for resin profiles in the side panel, next to *+ New resin* and *Import…*.
- Ctrl+A no longer highlights all the text in the side panels; it selects all models (inside a text box it still selects the text).

**1.0.20**
- **Resin settings named and grouped like ChiTuBox:** *Print* (layer height, exposure, transition layers, rest times) and *Lift and Retract* (distances and speeds shown as "first + second", with the first retract part worked out for you), so settings read the same as in ChiTuBox. The transition time step is shown too.

**1.0.19**
- **Sound when a print finishes:** a chime and a Windows notification when a printer you sent to reports *Finished*. Turn it on or off with the 🔔 button in the *Printers* card.
- **No accidental double send:** sending the same file to the same printer again within 30 minutes asks first.
- Summary card: the refresh button sits on the title line again, and the "estimate – slice for exact" note is gone (estimates still show ≈).
- Works the same on every computer: ArchNest no longer looks for other programs installed on the PC; everything it needs is built in.
- Clearer message when a printer refuses the connection for a short while after starting a print, instead of `ECONNREFUSED`.

**1.0.18**
- **Your printers only:** a new install starts with no printers and asks for yours. *+ New printer* adds one: enter its name, screen resolution and build size, or import a ChiTuBox profile / sliced .ctb. Resins belong to printers with the same screen resolution. *Delete* removes a printer for good.

**1.0.17**
- **Export STL gives a solid, flat base:** models are cut where ArchNest cuts them and the base is closed, so ChiTuBox, PreForm and other slicers show the same model ArchNest prints (before, the part below the plate was still in the file and showed red or as slivers on the first layer). The STL file is named after the models, like the sliced file.

**1.0.16**
- **File names from your models:** a plate of `Angel_Lower_0` … `Angel_Lower_5` is saved as `Angel L(0-5).ctb`. Several patients: `Angel L(0-2) U1, Ben U5.ctb`. Models without a patient/upper/lower/number name get a date-based name.

**1.0.15**
- **Encrypted CTB built in:** ArchNest writes the encrypted `.ctb` that Phrozen and other newer printers need by itself, on every computer. No extra program needed. Files no longer show greyed out on the printer.
- **File type** in the Send window: Auto, Encrypted CTB or Plain CTB, remembered per printer, for printers that only read plain CTB.

**1.0.14**
- Safer sending: the encrypted file is checked before it goes to the printer, so a damaged file is never sent.

**1.0.13**
- Home view button centred under the view cube.

**1.0.12**
- **Accuracy test:** *Calibrate → Calibration test… → Accuracy test* puts five 10 mm cubes on a new plate, one in each corner and one in the centre. Print them and measure with calipers to see how true to size your printer is across the whole plate.
- **Home view** button under the view cube: the whole plate at a slant from the front, in one click.
- **Check for updates** at the bottom of the left panel. ArchNest also checks once when it starts and tells you when a new version is out.
- A fresh install starts with one generic resin profile to adjust for your resin.

**1.0.10**
- **Feedback** button in the app: share your experience, report a problem or suggest a feature in a few clicks.

**1.0.9**
- Vent holes now look like real holes in the 3D view: you look into a dark opening in the model, instead of a coloured marker.

**1.0.7 – 1.0.8**
- **Vent holes for hollow models.** New *Holes* tool: auto place, click to add, click to remove.
- Auto-placed holes are small half-round arches on the very bottom edge, as far apart as possible (on an arch, the two back ends) and away from the teeth.
- **Every hollow model gets a prompt** to add holes: when you hollow in ArchNest, and when you import a model that is already hollow.
- **Hollow models import correctly.** They are detected automatically, keep their inside (repair no longer fills it in) and keep their orientation.

**1.0.6**
- **Prints come out the right way round.** Earlier versions printed every plate mirrored. If you printed with 1.0.0 – 1.0.5, check those parts, and re-mark any LCD dead zones you found from those prints.
- All pop-ups (confirm, warnings, "Start printing now?") are now part of the app, in its own light or dark theme, instead of Windows boxes.

**1.0.1 – 1.0.3**
- Repair on import and the flat-base check with a suggested cut height.
- Undo / redo (Ctrl+Z / Ctrl+Y) and copy / cut / paste of models (Ctrl+C / X / V).
- Much faster sending to the printer, with upload speed, time left and a live printer status card.
- LCD dead zone tools: spot, brush, box and eraser, saved per printer.
- Summary refresh button; changing the resin updates print time straight away.

Full history in the [CHANGELOG](CHANGELOG.md).

## Why ArchNest

General-purpose slicers treat every model the same. A dental lab prints the same kind of part all day: upper and lower arches, aligner models, and study models. Getting more of them onto each plate saves real time and resin.

ArchNest does that one job well:

- **Fits more arches per plate.** The auto-arranger rotates and nests arches into each other's curves instead of placing boxes side by side.
- **Comes with dental support presets.** Light, heavy, hollow-shell and aligner presets, with tree supports and mini rafts.
- **Hollows safely.** Hollow models get vent holes at the base, placed away from the teeth.
- **Slices itself.** It writes the `.ctb` print file directly, so you don't need a second program.
- **Shows problems before you print.** Models that touch, hang over the edge or sit on a damaged LCD spot turn red. Raft bases that sit on the plate turn green.

## Download and install

Get the latest version from the **[Releases page](https://github.com/SreehariSiju/ArchNest/releases/latest)**.

| System | File | How to install |
| --- | --- | --- |
| Windows 10 / 11 | `ArchNest-Setup-x.y.z.exe` | Run it and follow the installer. It adds a desktop and Start-menu shortcut. |
| Windows (no install) | `ArchNest-Portable-x.y.z.exe` | Run it from any folder or a USB stick. |
| Linux x64 | `ArchNest-x.y.z-linux-x86_64.AppImage` | Make it executable (`chmod +x ArchNest-*.AppImage`) and run it. |
| Linux x64 | `ArchNest-x.y.z-linux-x64.tar.gz` | Extract it and run `./archnest`. |

> **Windows SmartScreen:** the installer isn't code-signed yet, so Windows may show "Windows protected your PC". Click **More info**, then **Run anyway**.
>
> **Ubuntu 24.04 and newer:** if the AppImage closes straight away, start it with `./ArchNest-*.AppImage --no-sandbox`.

ArchNest writes encrypted `.ctb` files itself (what Phrozen and other newer printers need). Nothing else to install.

## Quick start

1. Pick your **printer** and **resin profile** on the left.
2. Drag your STL files onto the plate. You can also drop a `.zip`, or drag files straight out of WinRAR or 7-Zip.
3. Click **Arrange** in the tool strip. The arches are nested onto the plate.
4. Optional: add **Supports**, **Cut** the bases flat, or **Hollow** the models and add vent **Holes**.
5. Click **Slice**. Check the layers with the slider on the right.
6. Click **Save .ctb**, or **Send to printer…** to upload over the network.

---

## Features

### Printer and job settings

The left panel holds everything about *how* you print.

**Printer**
- Built-in profiles for the **Phrozen Sonic Mighty Revo 16K** and **14K**, plus a **Custom printer** with your own resolution and build size.
- **+ New printer** adds a printer: pick a known one (Phrozen Sonic Mighty Revo 14K / 16K) or *Other* and set its resolution and build size; it keeps them. **Delete** removes the selected printer for good. A new install starts with no printers and asks for yours.
- Importing a print file or profile from another printer adds that printer to the list automatically.
- Shows the LCD resolution, build volume and pixel size.

**Job settings (resin profiles)**
- A fresh install starts with one generic profile (*Standard resin – 0.1 mm*). Adjust it for your resin, run the exposure test, or import your ChiTuBox profile.
- Save as many resin profiles as you like, and switch between them in one click.
- **Settings…** opens the full profile:

| Group | Settings |
| --- | --- |
| Basic | Layer height, bottom layer count, transition layers, exposure time, bottom exposure time, light intensity (PWM), bottom light intensity |
| Bottom layers: lift and retract | Two-stage lift (distance and speed for each stage), two-stage retract, wait before exposure, wait after exposure, wait after lift |
| Normal layers: lift and retract | The same as for bottom layers |
| Resin | Density (for the weight estimate) and price per kg (for the cost estimate) |

- **Import…** reads your existing settings from:
  - ChiTuBox profiles: `.cfgx` (ChiTuBox 2) and `.cfg`
  - Sliced files: `.ctb` (plain and encrypted)
  - ArchNest `.json` exports
- **Export…** saves a profile as `.json` to share with another PC.

**Export STL.** Saves the whole arranged plate as one STL, in case you'd rather slice in ChiTuBox. It also tells you the X/Y offset to type in ChiTuBox if that program re-centres the plate.

<p align="center"><img src="docs/img/resin.png" width="85%" alt="Resin settings window"></p>

### Models

The right panel lists everything on the plate.

- **Add STL files…**, or drag and drop STL and ZIP files.
- **Lay flat on import:** turns each model so its largest flat face is down.
- **Auto-arrange after import:** runs Arrange as soon as files are added.
- Each model has a status dot: **green** means fine, **red** means there's a problem (see [Collision checks](#collision-checks)). Click a name to select that model, or ✕ to remove it.
- **Summary:** print time, resin volume, weight, cost, layer count, height and number of models. It shows an estimate before slicing and exact values after. Changing the resin updates it straight away; the ↻ button refreshes it by hand.

### Tool strip

The buttons at the top left of the 3D view open each tool's panel.

#### Cut (flatten base)
Cuts the bottom off models so the base is flat and the print is shorter. The parts touching the plate show **green**; cut until the whole base is green.
- **Cut height** in mm.
- **Cut selected**, **Cut all** and **Reset** (undo the cut).

#### Supports
<p align="center"><img src="docs/img/supports.png" width="85%" alt="Supports panel with tree supports and mini rafts"></p>

- **Dental presets:** *Hollow shell / tilted arch*, *Small or thin model (light)*, *Full solid arch on supports (heavy)* and *Aligner model (tilted, few marks)*.
- **Tilt front up:** tips the front teeth up by a set angle, so each layer has a smaller cross-section and peels off the screen more gently.
- **Touchpoint placement**
  - *Auto*: supports go under every downward-facing surface flatter than the overhang angle, plus any islands found in the sliced layers.
  - *Manual*: click on a model to add a support, and click a support to remove it.
- **Touchpoints:** tip size, tip length, density (spacing), overhang angle, and whether supports may stand on lower parts of the model.
- **Pillars:** *Classic* or *Tree (branching)* structure, tree merge distance, pillar diameter, bottom diameter, height above plate, and cross bracing (width and height).
- **Rafts:** *None*, *Mini rafts* or *Full raft*, with raft thickness, height above raft, and raft radius.
- **Show unsupported overhangs in red:** marks areas that still need support.
- Changing structure settings updates existing supports straight away.

#### Hollow
Saves resin on solid models.
- **Mode:** *Solid*, *Hollow, open base* (an open shell, the usual choice for dental models) or *Hollow + drain holes*.
- **Wall thickness** and **drain hole diameter**.
- **Apply hollow** sets the mode for the current build. The models are hollowed when you click Slice.

<p align="center"><img src="docs/img/hollow.png" width="85%" alt="Hollow panel"></p>

#### Holes
Vent holes for hollow models, so resin drains out and the hollow inside doesn't suck onto the plate.
- **Every hollow model gets a prompt.** When you click Apply hollow, or import a model that is already hollow, ArchNest asks whether to add vent holes. Say yes and it places them for you.
- **Auto place:** small half-round holes on the very bottom edge of each model, as far apart as possible (on an arch, the two back ends) and well away from the teeth. Corners and wall ends are skipped. Works on the selected models, or all of them.
- **Click to add:** click the side of a model to add a hole there; click a hole to remove it. With *half-round hole at the base* on, the hole goes on the base straight below the click. Turn it off for a round hole at the height you click.
- **Hole size** and **holes per model** for auto place. **Remove** deletes the holes (Ctrl+Z brings them back).
- Holes show as real openings in the model in the 3D view, and in the layer preview after slicing. They are cut only into hollow models: Hollow on, or a model that was imported hollow.
- Holes are part of the sliced file only. *Export plate STL* saves the models without them.
- An imported hollow model is found automatically. It keeps its own orientation (no lay flat, no flat-base check), and its inner cavity is not "repaired" away.

#### Arrange
- **Gap** between models and **Edge** margin around the plate, in mm.
- **Rotation step** (5° to 90°) and **Precision** (0.5 mm, or 1 mm for speed).
- **Arrange** nests every model onto the plate. Models that don't fit are parked to the right of the plate.
- **Squeeze more** keeps trying different layouts for about 15 seconds and keeps the one that fits the most arches.

#### Calibrate
Click **Calibration test…** and pick one of two tests.

**Resin exposure test.** Prints a set of small test cells in one job, each with a different exposure time, so you can find the right setting for a new resin.
- Test *normal* or *bottom* exposure, with a start time, a step and the number of cells.
- Each cell has its time printed on it, plus pillars, holes, walls and a gap comb, so you can judge detail at a glance.
- After printing, pick the best cell and **Save to resin profile**.

<p align="center"><img src="docs/img/exposure.png" width="85%" alt="Resin exposure test window"></p>

**Accuracy test.** Opens a new build tab with five 10 × 10 × 10 mm cubes: one in each corner of the plate and one in the centre. Slice, print, and measure each cube in X, Y and height with calipers. If the corner cubes measure differently from the centre one, the printer isn't printing true all the way across the plate.

#### LCD dead (dead zones)
Got a damaged spot on your LCD? Click **Mark dead zones** and pick a tool:
- **Spot**: click to drop a round spot with the radius you set. Click it again to remove it.
- **Brush**: click and drag to paint along a damaged line or streak, at the width you set.
- **Box**: click and drag to mark a rectangle.
- **Eraser**: click or drag over zones to remove them.
- **Undo** (or Ctrl+Z) takes back the last change. **Clear all** removes every zone.
- Zones are saved per printer and come back every time you pick that printer.
- **Arrange** keeps models off the zones, and any model sitting on one turns red.

### Repair and flat bases on import

- Every model is repaired as it loads: broken and duplicate triangles are removed, faces pointing the wrong way are turned, holes are filled and inside-out parts are fixed. The status line says what was repaired.
- A model that is hollow on purpose keeps its hollow inside, and ArchNest offers to add vent holes (see [Holes](#holes)).
- If a model's base doesn't rest flat on the plate, ArchNest shows how much of it touches and suggests the cut height that makes it flat. You can change the height, then **Cut** or **Leave as is**.

### Moving models by hand

- Click to select a model, **Shift+click** to select several, and drag to move them.
- The toolbar at the bottom has **Rotate ±15°**, **Flip**, **Lay flat**, **Duplicate** and **Delete**.
- **View cube** (top right): click a face to jump to that view, or click and drag it to turn the plate.
- **Ctrl+Z** undoes and **Ctrl+Y** redoes plate changes (moving, rotating, deleting, cutting, supports, arranging, importing).
- **Ctrl+C**, **Ctrl+X** and **Ctrl+V** copy, cut and paste models.

### Collision checks

ArchNest checks the plate all the time and colours models **red** when they:
- touch or overlap another model, including its raft or support feet;
- hang over the plate edge;
- sit on a dead zone.

The status bar says exactly what's wrong, for example *"in red: 2 touching another model, 1 over the plate edge"*. Click **Arrange** to fix it.

Supports and rafts that stand on the build plate show **green**, so you can tell nothing is floating.

### Slicing and the layer view

- **Slice** makes the full print file in seconds, on your graphics card.
- The **layer slider** on the right lets you step through the print. Where the slider cuts a model, the cut face shows as a **solid yellow fill**, so a solid model never looks hollow.
- A layer preview shows each layer exactly as the printer's LCD will expose it.
- After slicing, ArchNest checks every layer for **unsupported islands** (parts that would print in mid-air) and lists them.

<p align="center"><img src="docs/img/layers.png" width="85%" alt="Layer slider with the solid section fill and the LCD layer preview"></p>

### Saving and sending to the printer

- **Save .ctb** writes the print file to disk.
- **Send to printer…** uploads the file over your local network:
  - **Find printers** discovers printers on the network automatically, or use **Add by IP**.
  - Name the file, and optionally **start printing right after upload**.
  - Shows upload speed and time left. A 25 MB plate uploads in about 25 seconds over WiFi.
  - Warns you if the selected printer's resolution doesn't match the slice.
  - Sends encrypted `.ctb` to printers that need it, plain `.ctb` to older ChiTu WiFi printers. *File type* in the Send window lets you pick per printer.

### Build tabs

Work on several plates at once. **+ New build** opens a new tab with its own models, printer, resin profile, hollow setting and slice. Double-click a tab to rename it. Tabs are saved automatically and are still there next time you open ArchNest.

### Light and dark mode

Click the ☀ / ☾ button at the top of the left panel. ArchNest remembers your choice.

<p align="center"><img src="docs/img/light.png" width="85%" alt="ArchNest in light mode"></p>

---

## Keyboard and mouse

| Action | Shortcut |
| --- | --- |
| Select / add to selection | Click / Shift+click |
| Select all | Ctrl+A |
| Move | Drag a model |
| Rotate +15° / −15° | R / Shift+R |
| Flip upside down | F |
| Lay flat | L |
| Duplicate | Ctrl+D |
| Delete | Del |
| Undo / redo | Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) |
| Copy / cut / paste models | Ctrl+C / Ctrl+X / Ctrl+V |
| Orbit / pan / zoom | Left-drag empty space / right-drag / mouse wheel |
| Step through layers | ↑ / ↓ (after slicing) |
| Cancel / clear selection, end hole or support placing | Esc |
| In a pop-up: OK / cancel | Enter / Esc |

## Supported printers and files

| | |
| --- | --- |
| **Printers** | Phrozen Sonic Mighty Revo 16K and 14K built in, and tested in daily lab use on both (slicing, sending and real prints). Any ChiTu-board LCD printer through *Custom printer* or by importing one of its files. |
| **Model input** | `.stl` (binary and ASCII), `.zip` of STLs |
| **Print output** | Encrypted `.ctb` (default) and plain `.ctb` |
| **Settings import** | ChiTuBox `.cfgx` / `.cfg`, `.ctb` (plain and encrypted), ArchNest `.json` |
| **Model export** | Whole plate as one `.stl` |

## Tips for faster prints

Print time depends on the **height of the tallest model**, not on how many models are on the plate. Each layer takes the same time whether it has 1 arch or 20.

- **Fill the plate.** A full plate prints in the same time as one model.
- **Group models of similar height.** One tall model sets the time for the whole plate.
- **Cut bases lower** where you can. Every 1 mm less saves about 10 layers.
- **Print flat** on the plate when the model allows it. Supports and tilt add height.

## FAQ

**Is ArchNest free?**
Yes. The release builds are free to download and use, including for commercial lab work. See the [License](#license).

**Does it replace ChiTuBox?**
For dental plates, yes: it arranges, repairs, supports, hollows (with vent holes), slices and sends the file. You can still export the plate as STL and slice it in ChiTuBox if you'd rather.

**Is my data uploaded anywhere?**
No. Everything runs on your computer. The only network traffic is to printers on your own local network when you use *Send to printer*.

**My older prints came out mirrored.**
Versions before 1.0.6 mirrored every plate. Update to the latest version; prints now match the plate on screen.

**My printer isn't listed.**
Choose *Custom printer* and enter its resolution and build size. Or import a file sliced for that printer, and ArchNest adds it to the list.

---

## License

Copyright © 2026 Sreehari Siju. **All rights reserved.**

The source code is here so you can see how ArchNest works; it is **not open source**. You may download and use the official release builds free of charge. You may not copy, modify, redistribute or build on the code without written permission. See [LICENSE](LICENSE) for the full terms.

ArchNest is not a medical device. Always check sliced files before printing.
